package chat.cryp.app

import android.app.Activity
import android.app.KeyguardManager
import android.content.ComponentName
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import android.nfc.cardemulation.HostApduService
import android.nfc.tech.IsoDep
import android.os.Bundle
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicReference

// Application-specific, foreground-only, one-way share. No keys, files or generic URLs.
private val select=byteArrayOf(0,0xa4.toByte(),4,0,8,0xf0.toByte(),0x43,0x72,0x79,0x70,0x43,0x43,1,0)
private val ok=byteArrayOf(0x90.toByte(),0)
private val reject=byteArrayOf(0x69,0x85.toByte())
private const val block=200
internal class Offer(val bytes:ByteArray,val deadline:Long){
    private var next=-1
    @Synchronized fun respond(request:ByteArray,now:Long):ByteArray {
        if(now>=deadline || bytes.size !in 1..8192)return reject
        if(next == -1 && request.contentEquals(select)){
            next=0
            return byteArrayOf((bytes.size ushr 8).toByte(),bytes.size.toByte())+ok
        }
        if(next<0||next*block>=bytes.size||!request.contentEquals(readBlock(next)))return reject
        val start=next++*block
        return bytes.copyOfRange(start,minOf(bytes.size,start+block))+ok
    }
}
private fun readBlock(index:Int)=byteArrayOf(0x80.toByte(),0xb0.toByte(),0,index.toByte(),0)
private val offer=AtomicReference<Offer?>(null)
class InviteNfc:HostApduService(){
    private var active:Offer?=null
    override fun processCommandApdu(commandApdu:ByteArray,extras:Bundle?):ByteArray{
        if(getSystemService(KeyguardManager::class.java).isDeviceLocked)return reject
        val current=offer.get()?:return reject
        if(commandApdu.contentEquals(select))active=current
        if(active!==current)return reject
        return current.respond(commandApdu,SystemClock.elapsedRealtime())
    }
    override fun onDeactivated(reason:Int){active?.let{offer.compareAndSet(it,null)};active=null}
}
internal fun startNfc(activity:Activity,value:String?,receive:(String?)->Unit):()->Unit{
    val adapter=checkNotNull(NfcAdapter.getDefaultAdapter(activity))
    check(adapter.isEnabled)
    if(value!=null){
        require(value.length<=8192 && (value.startsWith("wifi1.")||value.startsWith("group1.")))
        val hce=CardEmulation.getInstance(adapter)
        check(hce.setPreferredService(activity,ComponentName(activity,InviteNfc::class.java)))
        val data=Offer(value.toByteArray(Charsets.US_ASCII),SystemClock.elapsedRealtime()+90000)
        offer.set(data)
        return {offer.compareAndSet(data,null);runCatching{hce.unsetPreferredService(activity)};Unit}
    }
    val reader=AtomicReference<IsoDep?>(null)
    val closed=java.util.concurrent.atomic.AtomicBoolean()
    adapter.enableReaderMode(activity,{tag->
        val result=runCatching {
            checkNotNull(IsoDep.get(tag)).use {card->
                check(reader.compareAndSet(null,card)&&!closed.get())
                card.connect()
                card.timeout=1500
                fun read(command:ByteArray):ByteArray {
                    check(!closed.get())
                    val response=card.transceive(command)
                    require(response.size>=2&&response.takeLast(2)==ok.toList())
                    return response.copyOf(response.size-2)
                }
                val header=read(select)
                require(header.size==2)
                val length=((header[0].toInt() and 255) shl 8)+(header[1].toInt() and 255)
                require(length in 1..8192)
                val output=ByteArrayOutputStream(length)
                while(output.size()<length){
                    val data=read(readBlock(output.size()/block))
                    require(data.size==minOf(block,length-output.size()))
                    output.write(data)
                }
                output.toString("US-ASCII")
            }
        }.getOrNull()
        activity.runOnUiThread{if(!closed.get())receive(result)}
    },NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK,null)
    return {closed.set(true);runCatching{adapter.disableReaderMode(activity)};reader.getAndSet(null)?.let{card->Thread{runCatching{card.close()}}.start()};Unit}
}
