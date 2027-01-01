@file:Suppress("DEPRECATION")
package chat.cryp.app

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.hardware.Camera
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.google.zxing.*
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.*
import java.security.MessageDigest

private const val chunk=480
private fun tag(text:String)=MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).take(12).joinToString(""){"%02x".format(it)}
internal fun frames(text:String):List<String>{
    require(text.length in 1..8192)
    val id=tag(text)
    val parts=text.chunked(chunk)
    return parts.mapIndexed{i,part->"ccqr1:$id:$i:"+parts.size+":"+part}
}
internal class Collector {
    private val pieces=mutableMapOf<Int,String>()
    private var current=""
    var progress="Center the QR code in the camera."
        private set
    fun add(text:String):String?{
        val m=Regex("""ccqr1:([0-9a-f]{24}):(\d{1,2}):(\d{1,2}):([!-~]{1,480})""").matchEntire(text)?:return null
        val (id,index,total,part)=m.destructured
        val count=total.toInt()
        if(count !in 1..18 || index.toInt() !in 0 until count)return null
        if(current!=id+total){pieces.clear();current=id+total}
        pieces[index.toInt()]=part
        progress="Scanned "+pieces.size+" of "+count
        if(pieces.size!=count)return null
        val result=(0 until count).joinToString(""){pieces.getValue(it)}
        pieces.clear()
        return result.takeIf{it.length<=8192&&tag(it)==id}
    }
}
internal fun renderCode(text:String):Bitmap{
    val matrix=QRCodeWriter().encode(text,BarcodeFormat.QR_CODE,0,0)
    val n=matrix.width
    return Bitmap.createBitmap(IntArray(n*n){if(matrix[it%n,it/n])0xff000000.toInt() else -1},n,n,Bitmap.Config.ARGB_8888)
}
@Composable
internal fun PairCodes(share:String?=null,group:Boolean=false,receive:((String)->Unit)?=null){
    val host=LocalActivity.current as? MainActivity?:return
    var mode by remember(share){mutableStateOf("")}
    var status by remember {mutableStateOf("")}
    val receiver by rememberUpdatedState(receive)
    fun finish(value:String?){
        mode=""
        if(value!=null&&value.length<=8192&&value.startsWith(if(group)"group1." else "wifi1.")){
            status="Invitation received. Review before connecting."
            receiver?.invoke(value)
        }else status="Invalid or incomplete invitation. Try again."
    }
    val permission=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){allowed->
        if(allowed)mode="Scan QR" else status="Allow camera access to scan or paste the invitation."
    }
    Row{
        if(share!=null)TextButton(onClick={mode="Show QR"}){Text("Show QR")}
        if(receive!=null)TextButton(onClick={
            if(host.checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)mode="Scan QR"
            else permission.launch(Manifest.permission.CAMERA)
        }){Text("Scan QR")}
    }
    if(host.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC))Row{
        if(share!=null&&host.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION))
            TextButton(onClick={mode="Share by NFC"}){Text("Share by NFC")}
        if(receive!=null)TextButton(onClick={mode="Read NFC"}){Text("Read NFC")}
    }
    if(status.isNotEmpty())Text(status,style=MaterialTheme.typography.bodySmall)
    if(mode.isEmpty())return
    val open=mode
    LaunchedEffect(open){delay(90000);mode=""}
    DisposableEffect(open){
        var release:()->Unit={}
        if(open.endsWith("NFC")){
            try{release=startNfc(host,if(open=="Read NFC")null else share,::finish)}
            catch(_:Exception){status="Enable NFC or use QR on this phone.";mode=""}
        }
        val observer=LifecycleEventObserver{_,event->if(event==Lifecycle.Event.ON_PAUSE){release();release={};mode=""}}
        host.lifecycle.addObserver(observer)
        onDispose{host.lifecycle.removeObserver(observer);release()}
    }
    AlertDialog(onDismissRequest={mode=""},title={ProtectDialog();Text(open)},text={
        Column{
            Text("Use only with the intended person. Closes after 90 seconds.")
            when(open){
                "Show QR"->if(share!=null){
                    val parts=remember(share){frames(share)}
                    var index by remember{mutableIntStateOf(0)}
                    val image by produceState<Bitmap?>(null,index){value=withContext(Dispatchers.Default){renderCode(parts[index])}}
                    image?.let{Image(it.asImageBitmap(),"Invitation QR",Modifier.fillMaxWidth().aspectRatio(1f),filterQuality=FilterQuality.None)}
                    Text("Frame "+(index+1)+" of "+parts.size)
                    LaunchedEffect(index){delay(750);index=(index+1)%parts.size}
                }
                "Scan QR"->CameraScan(::finish)
                else->Text("Hold both unlocked phones together. Use Share by NFC on one and Read NFC on the other.")
            }
        }
    },confirmButton={TextButton(onClick={mode=""}){Text("Close")}})
}

// All frames stay in memory. One callback at a time avoids a queue of camera images.
@Composable
private fun CameraScan(accept:(String)->Unit){
    val scope=rememberCoroutineScope()
    var info by remember{mutableStateOf("Center the code in the camera.")}
    val collector=remember{Collector()}
    val camera=remember{arrayOfNulls<Camera>(1)}
    fun release(){val old=camera[0];camera[0]=null;runCatching{old?.release()}}
    DisposableEffect(Unit){onDispose{release()}}
    AndroidView(modifier=Modifier.fillMaxWidth().aspectRatio(0.75f),factory={context->
        SurfaceView(context).apply{
            holder.addCallback(object:SurfaceHolder.Callback{
                override fun surfaceDestroyed(h:SurfaceHolder){release()}
                override fun surfaceChanged(h:SurfaceHolder,f:Int,w:Int,height:Int){}
                override fun surfaceCreated(h:SurfaceHolder){
                    try{
                        val c=Camera.open()
                        camera[0]=c
                        val params=c.parameters
                        val size=params.supportedPreviewSizes.filter{it.width<=1920}.minByOrNull{kotlin.math.abs(it.width-1280)+kotlin.math.abs(it.height-960)}?:params.previewSize
                        params.setPreviewSize(size.width,size.height)
                        if(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE in params.supportedFocusModes)
                            params.focusMode=Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE
                        c.parameters=params
                        c.setDisplayOrientation(90)
                        c.setPreviewDisplay(h)
                        c.startPreview()
                        c.setOneShotPreviewCallback(object:Camera.PreviewCallback{
                            override fun onPreviewFrame(data:ByteArray?,source:Camera){
                                if(camera[0]!==source)return
                                val callback=this
                                scope.launch{
                                    val frame=withContext(Dispatchers.Default){
                                        try{
                                            val y=PlanarYUVLuminanceSource(data,size.width,size.height,0,0,size.width,size.height,false)
                                            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(y))).text
                                        }catch(_:Exception){null}
                                    }
                                    if(camera[0]!==source)return@launch
                                    val result=frame?.let{collector.add(it)}
                                    info=collector.progress
                                    if(result!=null)accept(result) else{
                                        delay(90)
                                        if(camera[0]===source)runCatching{source.setOneShotPreviewCallback(callback)}
                                    }
                                }
                            }
                        })
                    }catch(_:Exception){release();info="Camera unavailable. Try again or paste the invitation."}
                }
            })
        }
    })
    Text(info)
}
