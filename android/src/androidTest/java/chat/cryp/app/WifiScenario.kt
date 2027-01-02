package chat.cryp.app

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.graphics.Rect
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.ViewModelProvider
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** Invitations and test synchronization only. All messages go through Wi-Fi. */
internal class WifiScenario(private val runner: Instrumentation) {
    private val context = runner.targetContext
    private val folder = context.cacheDir
    private fun fixture(name: String) = File(folder, "wifi-$name")
    private var stage = "start"
    private lateinit var model: ChatModel

    private fun main(block: () -> Unit) {
        var problem: Throwable? = null
        runner.runOnMainSync { problem = runCatching(block).exceptionOrNull() }
        problem?.let { throw it }
    }

    private fun await(name: String, condition: () -> Boolean) {
        stage = name
        val deadline = SystemClock.elapsedRealtime() + 30000
        while (SystemClock.elapsedRealtime() < deadline) {
            var done = false
            main { done = condition() }
            if (done) return
            Thread.sleep(100)
        }
        error(name)
    }

    // Exercise the real Compose hit targets, without screenshots or reading user data.
    private fun bounds(label:String):Rect {
        stage="control-"+label.filter{it.isLetter()}
        fun find(node:AccessibilityNodeInfo):AccessibilityNodeInfo?{
            if(node.isVisibleToUser && (node.text?.contains(label)==true ||
                    node.contentDescription?.toString()==label))return node
            for(i in 0 until node.childCount){
                val child=node.getChild(i)?:continue
                find(child)?.let {return it}
            }
            return null
        }
        val deadline=SystemClock.elapsedRealtime() + 15000
        while(SystemClock.elapsedRealtime()<deadline){
            val root=runner.uiAutomation.rootInActiveWindow
            if(root?.packageName==context.packageName){
                val node=find(root)
                if(node!=null)return Rect().also{node.getBoundsInScreen(it)}
            }
            Thread.sleep(80)
        }
        error("Missing test control")
    }

    private fun press(label:String,mouse:Boolean=false,hold:Boolean=false) {
        val box=bounds(label)
        val start=SystemClock.uptimeMillis()
        val props=MotionEvent.PointerProperties().apply{
            id=0
            toolType=if(mouse)MotionEvent.TOOL_TYPE_MOUSE else MotionEvent.TOOL_TYPE_FINGER
        }
        val coords=MotionEvent.PointerCoords().apply{
            x=box.exactCenterX()
            y=box.exactCenterY()
            pressure=1f
        }
        fun dispatch(action:Int) {
            val event=MotionEvent.obtain(start,SystemClock.uptimeMillis(),action,1,arrayOf(props),arrayOf(coords),
                0,if(mouse && action==MotionEvent.ACTION_DOWN)MotionEvent.BUTTON_SECONDARY else 0,
                1f,1f,0,0,if(mouse)InputDevice.SOURCE_MOUSE else InputDevice.SOURCE_TOUCHSCREEN,0)
            try {check(runner.uiAutomation.injectInputEvent(event,true))} finally {event.recycle()}
        }
        dispatch(MotionEvent.ACTION_DOWN)
        Thread.sleep(if(hold)ViewConfiguration.getLongPressTimeout()+180L else 55L)
        dispatch(MotionEvent.ACTION_UP)
        Thread.sleep(320)
    }

    private fun signal(name: String, value: String = "ready") {
        val tmp = fixture("tmp")
        tmp.writeText(value)
        check(tmp.renameTo(fixture(name)))
    }

    fun run() {
        val result = runCatching {
            check(destinations("https://example.org/review https://name@example.org/ http://example.org/ https://127.0.0.1/ https://xn--test.org/").map{it.host}==listOf("example.org"))
            val site = "https://crypchat.sample.workers.dev"
            val pass = "$site " + "a".repeat(64)
            check(HostedRelay.parsePass(pass).first == site)
            check(runCatching{ HostedRelay.parsePass(pass.replace("dev ","dev.example.org ")) }.isFailure)
            check(runCatching{ HostedRelay.parsePass(pass.replace("https:","http:")) }.isFailure)
            check(runCatching{ WifiRelay.group("$site|webpki1","b".repeat(64)) }.isFailure)
            val input = fixture("invite").readText()
            stage="qrRoundTrip"
            val pieces=frames(input)
            check(pieces.size>1)
            val collector=Collector()
            var assembled:String?=null
            for(part in pieces.reversed()){
                val img=renderCode(part)
                val n=img.width
                val px=IntArray(n*n)
                img.getPixels(px,0,n,0,0,n,n)
                val luma=com.google.zxing.RGBLuminanceSource(n,n,px)
                val symbol=com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(luma))
                val read=com.google.zxing.qrcode.QRCodeReader().decode(symbol,mapOf(com.google.zxing.DecodeHintType.PURE_BARCODE to true))
                assembled=collector.add(read.text)
            }
            check(assembled==input)
            stage="nfcFrames"
            val offer=Offer(input.toByteArray(),1000)
            val select=byteArrayOf(0,0xa4.toByte(),4,0,8,0xf0.toByte(),0x43,0x72,0x79,0x70,0x43,0x43,1,0)
            check(offer.respond(select,1000).size==2)
            check(offer.respond(select,999).size==4)
            val stream=java.io.ByteArrayOutputStream()
            while(stream.size()<input.length){
                val bytes=offer.respond(byteArrayOf(0x80.toByte(),0xb0.toByte(),0,(stream.size()/200).toByte(),0),999)
                check(bytes.size>2)
                stream.write(bytes,0,bytes.size-2)
            }
            check(stream.toString("US-ASCII")==input)
            stage="pairing"
            val origin = input.split('|')[1]
            for (bad in listOf("http://127.0.0.1:8443","https://127.0.0.1:8443",
                "https://192.168.0.1:8443/path", "https://example.org:8443")) {
                check(runCatching { WifiRelay.parse(input.replace(origin, bad)) }.isFailure)
            }
            val activity = runner.startActivitySync(Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            lateinit var loginFile:String
            val handle = "wifi_" + UUID.randomUUID().toString().take(8)
            val password = "V!7a" + UUID.randomUUID()
            main {
                check(activity.window.attributes.flags and android.view.WindowManager.LayoutParams.FLAG_SECURE != 0)
                check(activity.window.decorView.filterTouchesWhenObscured)
                model = ViewModelProvider(activity as MainActivity)[ChatModel::class.java]
                val pad=IntSize(1000,440)
                model.lines.add(Line(Offset.Zero,Offset(40f,50f),40,50,true,pad))
                model.lines.add(Line(Offset(40f,50f),Offset(80f,100f),50,62,false,pad))
                model.lines.add(Line(Offset(100f,60f),Offset(180f,100f),90,108,true,pad))
                check(encodeDrawing(model.lines).toString()=="[[[0,0,0],[20,25,10],[40,50,22]],[[50,30,50],[90,50,68]]]")
                check(model.pendingKey==null)
                model.login(handle,password,false)
            }
            await("accountCreated"){!model.busy && model.pendingKey!=null && model.invitation.isEmpty()}
            bounds("Save private login key")
            main {
                check(model.lines.isEmpty())
                loginFile=checkNotNull(model.pendingKey)
                check(loginFile.startsWith("crypchat-login-1.0."))
                model.finishSetup(loginFile)
            }
            await("profile") { !model.busy && model.invitation.isNotEmpty() && model.resumed }
            val avatar=bounds("Profile settings, W")
            val screen=context.resources.displayMetrics
            check(avatar.centerX()<screen.widthPixels/3 && avatar.centerY()<screen.heightPixels/4)
            val temporaryPass = fixture("relayPass")
            val hostedPass = if (temporaryPass.exists()) {
                stage = "hostedAccess"
                val value = temporaryPass.readText()
                check(temporaryPass.delete())
                value
            } else null
            fun authorizeRelay() { hostedPass?.let { kotlinx.coroutines.runBlocking { HostedRelay.authorize(it) } } }
            authorizeRelay()
            main {
                model.deliveryLimit(3600)
                model.registrationLimit(86400)
                model.connect(input)
            }
            await("invitation") { !model.busy && model.wifi != null }
            main {
                val relay = checkNotNull(model.wifi)
                signal("reply", JSONObject().put("code",relay.reply(model.invitation))
                    .put("phone",model.fingerprint).put("web",model.peer)
                    .put("cert",relay.fingerprint).toString())
            }
            await("verify") { fixture("verified").exists() }
            main { model.archive="list"; check(model.peerName.isNotEmpty());model.startChat() }
            await("connected") { model.connected }
            await("saved") {
                model.confirmedRemovals == 1 && model.messages.singleOrNull()?.let {
                    !it.mine && it.body=="Chrome to Android" && it.receipt=="delivered"
                } == true
            }
            signal("removed")
            await("view") { fixture("view").exists() }
            main { check(model.messages.single().receipt=="delivered"); model.archive="" }
            await("seen") { model.messages.first().receipt=="seen" }
            await("return") { fixture("send").exists() }
            main { model.draft="Android to Chrome"; model.send() }
            await("delivered") { model.messages.last().let { it.mine && it.receipt=="delivered" } }
            signal("delivered")
            await("read") { model.messages.last().receipt=="seen" && model.confirmedRemovals>=3 }
            signal("readyToType")
            await("webTyping") { model.peerTyping && model.messages.size == 2 }
            signal("webTyping")
            await("webStopped") { !model.peerTyping }
            main { model.editDraft("Unsent Android draft") }
            await("phoneTyping") { fixture("phoneTyping").exists() }
            main { model.editDraft(""); check(model.messages.size == 2) }
            await("phoneStopped") { fixture("phoneStopped").exists() }
            stage="touchActions"
            press("Chrome to Android",hold=true)
            bounds("Tap to react")
            runner.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            Thread.sleep(350)
            press("Chrome to Android")
            bounds("Tap to react")
            main {check(model.messages.first().own.isEmpty())}
            bounds("Reply")
            bounds("Forward")
            press("👍")
            await("directTapReaction"){!model.busy && model.messages.first().own=="👍"}
            stage="mouseActions"
            press("Android to Chrome",mouse=true)
            bounds("Edit")
            bounds("Unsend")
            runner.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            Thread.sleep(350)
            stage="contactMenu"
            press("@wifi_web")
            bounds("End chat")
            press("View fingerprint")
            press("Fingerprints match")
            await("voluntaryVerification"){model.matched}
            val thread=model.peer
            main { model.manage(thread,"group","Friends") }
            await("grouped") { !model.busy && model.flags[thread]?.group=="Friends" }
            main {model.rename("renamed_user",password,loginFile)}
            await("rename"){!model.busy && model.handle=="renamed_user"}
            signal("renamed")
            await("nameReceived"){fixture("renameSeen").exists()}
            var backup:String?=null
            var portable:String?=null
            main {model.export(password,loginFile,true){portable=it}}
            await("portableKey"){!model.busy && portable!=null}
            var generated:String?=null
            main {model.newBackupCode(password,loginFile){generated=it}}
            await("backupCode"){!model.busy && generated?.length==71}
            val extra=checkNotNull(generated)
            main {model.export(password,loginFile,false,extra){backup=it}}
            await("export"){!model.busy && backup?.startsWith("crypchat-chats-code-1.0.")==true}
            check(!checkNotNull(backup).contains("Chrome to Android"))
            main { model.manage(thread,"pin") }
            await("pinned") { !model.busy && model.flags[thread]?.pinned==true }
            main { model.manage(thread,"block") }
            await("blocked") { !model.busy && model.flags[thread]?.blocked==true }
            main { model.lock() }
            await("locked") { model.invitation.isEmpty() && model.wifi==null }
            bounds("Open settings")
            main { model.login(handle,password,true) }
            await("keyRequired") { !model.busy && model.invitation.isEmpty() && model.notice.contains("login key") }
            val previous=LocalHistory(context,loginFile).read()
            val oldFormat=loginFile.replaceFirst("login-1.0.","login-v5.")
            main { model.login("",password,true,oldFormat) }
            await("legacyRefused"){!model.busy && model.invitation.isEmpty() && model.notice.contains("1.0")}
            check(LocalHistory(context,loginFile).read()==previous)
            main { model.login("",password,true,loginFile) }
            await("restored") { !model.busy && model.messages.size==2 && model.messages.all { it.receipt=="seen" } }
            main {
                check(model.handle=="renamed_user")
                val flags=checkNotNull(model.flags[thread])
                check(flags.pinned && flags.blocked && flags.group=="Friends" && flags.contact.isNotEmpty())
                model.archive=thread
                model.manage(thread,"unblock")
            }
            await("unblocked") { !model.busy && model.flags[thread]?.blocked==false }
            main { model.manage(thread,"clear") }
            await("cleared") { !model.busy && model.messages.isEmpty() && model.flags[thread]?.pinned==true }
            main {model.restoreChats(checkNotNull(backup),password,loginFile,extra)}
            await("merge"){!model.busy && model.messages.size==2 && model.flags[thread]?.pinned==true}
            main {model.restoreChats(checkNotNull(backup),password,loginFile,extra)}
            await("deduplicate"){!model.busy && model.messages.size==2 && model.notice.contains("up to date")}
            main {model.removeProfile("wrong",loginFile)}
            await("refuseWrongPassword"){ !model.busy && model.notice.isNotEmpty() && model.messages.size==2 }
            check(LocalHistory(context,loginFile).exists())
            main {model.removeProfile(password,loginFile)}
            await("profileDeleted"){ !model.busy && model.messages.isEmpty() && model.invitation.isEmpty() }
            check(!LocalHistory(context,loginFile).exists())
            main { model.login("",password,true,checkNotNull(portable)) }
            await("portableLogin"){!model.busy && model.handle=="renamed_user" && model.messages.isEmpty() &&
                model.invitation.isNotEmpty() && model.flags.isEmpty()}
            press("Profile settings, R")
            val display=context.getSharedPreferences("display",android.content.Context.MODE_PRIVATE)
            val originalMode=display.getBoolean("dark",false)
            press("Green")
            await("greenPalette"){display.getBoolean("green",false)}
            press("Blue")
            await("bluePalette"){!display.getBoolean("green",true)}
            check(display.getBoolean("dark",false)==originalMode)
            press("Restore chats")
            bounds("Choose chat backup")
            main {model.restoreChats(checkNotNull(backup),password,loginFile,extra)}
            await("backupRestored"){!model.busy && model.handle=="renamed_user" && model.messages.size==2 &&
                model.flags.isEmpty() && model.peer.isEmpty() && !model.matched}
            press("Back")
            press("Close")
            stage="privateGroup"
            authorizeRelay()
            val group=kotlinx.coroutines.runBlocking(kotlinx.coroutines.Dispatchers.Main) {
                model.roomChange(JSONObject().put("op","create").put("host",WifiRelay.parse(input).hostCode)
                    .put("name","Cross platform").put("password",password).put("key_file",loginFile)
                    .put("idle",86400).put("ttl",3600))
            }
            main { model.archive="list" }
            press("Groups")
            press("Cross platform")
            bounds("Waiting for another member")
            signal("group",group.getString("invite"))
            await("request"){fixture("request").exists()}
            val code=fixture("request").readText()
            if(code!="legacy"){
                check(code.matches(Regex("[a-f0-9]{16}")))
                press("Group devices")
                bounds(code)
                press("Approve")
                press("Group devices")
            }
            await("groupSent"){fixture("groupSent").exists()}
            press("Review example.org")
            bounds("Open example.org?")
            press("Cancel")
            press("Private group fixture")
            press("🔥")
            await("reactionSeen"){fixture("reactionSeen").exists()}
            press("Group details")
            press("Pin group")
            bounds("Unpin group")
            press("Close")
            stage="sleepDeadline"
            main {
                model.draft="private fixture"
                // Simulate returning after the deadline before the UI timer can run.
                model.lockPolicy(0,false)
                model.leaveScreen(0)
                model.returnToScreen()
                check(model.handle.isNotEmpty())
                model.deliveryLimit(300)
                model.registrationLimit(0)
                model.lockPolicy(30,false)
                model.leaveScreen(0)
                model.returnToScreen()
                check(model.messages.isEmpty() && model.handle.isEmpty() && model.draft.isEmpty())
                check(model.pendingKey == null && model.invitation.isEmpty() && model.wifi == null)
                model.lockPolicy(0,false)
            }
            bounds("Create your identity")
            main { activity.finish() }
        }
        listOf("tmp","invite","reply","verified","removed","view","send","delivered",
            "readyToType","webTyping","phoneTyping","phoneStopped","renamed","renameSeen","group","request","groupSent","reactionSeen").forEach { fixture(it).delete() }
        runner.finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED,
            Bundle().apply { putString("wifi",if(result.isSuccess)"passed" else "failed-$stage") })
    }
}
