package chat.cryp.app

import android.app.Application
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import org.json.JSONArray
import kotlin.math.roundToInt
import java.io.IOException

internal object Core {
    init { System.loadLibrary("crypchat_core") }
    external fun request(action: String, data: String, now: Long): String
}

internal data class Line(
    val start: Offset, val end: Offset, val startTime: Long, val endTime: Long,
    val first: Boolean, val pad: IntSize
)

// Encode pen lifts explicitly. Times are relative so no system uptime is exported.
internal fun encodeDrawing(lines: List<Line>): JSONArray {
    val origin=lines.first().startTime
    val drawing=JSONArray()
    var stroke=JSONArray()
    for ((index,line) in lines.withIndex()) {
        fun sample(point:Offset, time:Long):JSONArray {
            val x=(point.x / line.pad.width).coerceIn(0f,1f)
            val y=(point.y / line.pad.height).coerceIn(0f,1f)
            return JSONArray().put((500*x).roundToInt()).put((220*y).roundToInt()).put(time-origin)
        }
        if(index==0 || line.first){
            stroke=JSONArray().put(sample(line.start,line.startTime))
            drawing.put(stroke)
        }
        stroke.put(sample(line.end,line.endTime))
    }
    return drawing
}
internal data class ThreadFlags(val pinned:Boolean=false,val blocked:Boolean=false,val group:String="",val contact:String="")
internal data class Message(val id:String, val thread:String, val body:String, val mine:Boolean,
    val quote:String, val edited:Boolean, val forwarded:Boolean, val own:String, val other:String, val at:Long,
    val receipt:String,val contact:String) {
    constructor(entry:JSONObject):this(entry.getString("id"),entry.getString("thread"),
        entry.getString("text"),entry.getBoolean("mine"),entry.getString("quote"),
        entry.getBoolean("edited"),entry.getBoolean("forwarded"),entry.getString("own"),
        entry.getString("other"),entry.getLong("at"),entry.getString("receipt"),entry.optString("contact"))
}
private class InputError(val reason:String):Exception()

internal class ChatModel(app: Application) : AndroidViewModel(app) {
    var handle by mutableStateOf("")
    var invitation by mutableStateOf("")
    var fingerprint by mutableStateOf("")
    var peer by mutableStateOf("")
    var peerName by mutableStateOf("")
    var matched by mutableStateOf(false)
    var paired by mutableStateOf(false)
    var busy by mutableStateOf(false)
    var draft by mutableStateOf("")
    var packet by mutableStateOf("")
    var notice by mutableStateOf("")
    var archive by mutableStateOf("")
    var selection by mutableStateOf<Message?>(null)
    var action by mutableStateOf("")
    var messages by mutableStateOf(emptyList<Message>())
    var flags by mutableStateOf(emptyMap<String, ThreadFlags>())
        private set
    var retryIn by mutableStateOf<Int?>(null)
        private set
    private val retry=Channel<Unit>(Channel.CONFLATED)
    val positions=mutableMapOf<String,Pair<Int,Int>>()
    var jump by mutableStateOf("")
    private val cache=mutableMapOf<String,List<Message>>()
    fun entries(thread:String)=cache.getOrPut(thread){messages.filter{it.thread==thread}}
    fun retryNow(){if(retryIn!=null)retry.trySend(Unit)}
    fun contact(thread:String):String = if(thread==peer) peerName else
        flags[thread]?.contact?.takeIf { it.isNotBlank() } ?: entries(thread).lastOrNull()?.contact.orEmpty()
    fun title(thread:String)=contact(thread).let{if(it.isEmpty())"Private chat" else "@$it"}
    fun manage(thread:String,op:String,group:String="")=change("manage", JSONObject()
        .put("thread",thread).put("contact",contact(thread)).put("op",op).put("group",group))
    private class Setup(val destination:LocalHistory, val sealed:String,
        val identity:JSONObject, val rows:Pair<List<Message>,Map<String,ThreadFlags>>)
    private var setup:Setup?=null
    var pendingKey by mutableStateOf<String?>(null)
        private set

    fun newBackupCode(password:String,file:String,ready:(String)->Unit)=launch {
        val data=JSONObject().put("handle","").put("password",password).put("key_file",file)
        val code=transactions.withLock {
            withContext(Dispatchers.Default) { request("new_backup_code",data.toString()).getString("backup_code") }
        }
        if(!lockRequested) ready(code)
    }

    fun export(password:String,file:String,portable:Boolean,backupCode:String?=null,ready:(String)->Unit)=launch {
        val data=JSONObject().put("handle","").put("password",password).put("key_file",file)
        if(!portable && backupCode!=null)data.put("backup_code",backupCode)
        val sealed=transactions.withLock {
            withContext(Dispatchers.Default) { request(if(portable)"portable_key" else "backup",data.toString()) }
        }
        if(!lockRequested) ready(sealed.getString("file"))
    }

    fun removeProfile(password:String, file:String) = launch {
        transactions.withLock {
            val active = checkNotNull(storage)
            val data = JSONObject().put("handle",handle).put("password",password).put("key_file",file)
            val verified = withContext(Dispatchers.Default) {
                request("verify_removal",data.toString()).getBoolean("verified")
            }
            if (!verified || lockRequested) return@withLock
            lockRequested = true
            wifiJob?.cancel()
            withContext(Dispatchers.IO) { active.removeLocalRecord() }
            notice = "Local profile and chats deleted."
        }
    }

    fun restoreChats(file:String,password:String,key:String,backupCode:String?=null)=launch {
        commit("restore_chats",JSONObject().put("file",file).put("password",password).put("key_file",key).put("backup_code",backupCode))
    }

    fun rename(name:String,password:String,file:String)=launch {
        commit("rename",JSONObject().put("handle",name).put("password",password).put("key_file",file))
        if(paired && connected && flags[peer]?.blocked!=true){
            commit("post",JSONObject().put("contact",peerName)
                .put("event",JSONObject().put("op","profile").put("username",handle)))
        }
    }
    val lines = mutableStateListOf<Line>()
    private var storage: LocalHistory? = null
    private var lockJob: Job? = null
    var lockRequested by mutableStateOf(false)
        private set
    var screenGeneration by mutableIntStateOf(0)
        private set
    private var deadline = Long.MAX_VALUE
    private var background = false
    var pairingHost by mutableStateOf<WifiRelay?>(null)
        private set
    var wifi by mutableStateOf<WifiRelay?>(null)
        private set
    var connected by mutableStateOf(false)
        private set
    var networkStatus by mutableStateOf("")
        private set
    var resumed by mutableStateOf(false)
    private var visible = emptySet<String>()
    private val transactions = Mutex()
    private var committing = false
    private var wifiJob: Job? = null
    private val outbox = ArrayDeque<String>()
    private val wake = Channel<Unit>(Channel.CONFLATED)
    var peerTyping by mutableStateOf(false)
        private set
    private var expiry: Job? = null
    private var idle: Job? = null
    private var pulse: Job? = null
    private var lastPulse = 0L
    private var pendingTyping: Boolean? = null

    private fun showTyping(active: Boolean) {
        expiry?.cancel()
        peerTyping = active
        if (active) expiry = viewModelScope.launch {
            delay(4500)
            peerTyping = false
        }
    }

    fun editDraft(text: String) {
        if (text.length > 4096) return
        draft = text
        if (text.isBlank() || !resumed || !paired || !connected ||
            archive.isNotEmpty() || flags[peer]?.blocked == true) return stopTyping()
        idle?.cancel()
        idle = viewModelScope.launch { delay(2400); stopTyping() }
        if (pulse?.isActive == true) return
        pulse = viewModelScope.launch {
            val wait = if (lastPulse == 0L) 200L else lastPulse + 1600 - SystemClock.elapsedRealtime()
            delay(wait.coerceAtLeast(0))
            lastPulse = SystemClock.elapsedRealtime()
            pendingTyping = true
            wake.trySend(Unit)
        }
    }

    fun stopTyping(notify: Boolean = true) {
        pulse?.cancel()
        idle?.cancel()
        if (!notify) pendingTyping = null
        else if (lastPulse != 0L) {
            pendingTyping = false
            wake.trySend(Unit)
        }
        lastPulse = 0
    }

    // Drain only the latest state, after real messages. Never queue a draft or retry a pulse.
    private suspend fun flushTyping(relay: WifiRelay) {
        val active = pendingTyping ?: return
        pendingTyping = null
        if (active && (!resumed || archive.isNotEmpty() ||
                SystemClock.elapsedRealtime() - lastPulse > 2000)) return
        val encrypted = transactions.withLock {
            if (flags[peer]?.blocked == true || wifi !== relay) return
            withContext(Dispatchers.Default) {
                request("typing", if (active) "start" else "stop").getString("packet")
            }
        }
        relay.send(encrypted)
    }
    var confirmedRemovals = 0
        private set

    // elapsedRealtime includes deep sleep, unlike a delayed UI callback.
    private fun expireIfDue(): Boolean {
        if (lockRequested) return true
        if (SystemClock.elapsedRealtime() < deadline) return false
        lock()
        return true
    }

    private fun scheduleLock(at: Long) {
        deadline = at
        lockJob?.cancel()
        lockJob = viewModelScope.launch {
            delay((at - SystemClock.elapsedRealtime()).coerceAtLeast(1L))
            lock()
        }
    }

    private val privacy=app.getSharedPreferences("privacy",0)
    var idleSeconds by mutableStateOf(privacy.getInt("sessionLock",0).takeIf{it in listOf(30,60,300)}?:0)
        private set
    var quickLock by mutableStateOf(privacy.getBoolean("quick",false))
        private set
    fun lockPolicy(seconds:Int,quick:Boolean){
        require(seconds in listOf(0,30,60,300))
        idleSeconds=seconds
        quickLock=quick
        privacy.edit().putInt("sessionLock",seconds).putBoolean("quick",quick).apply()
        armLock()
    }
    var relayIdle by mutableStateOf(privacy.getInt("relayIdle",0))
        private set
    fun registrationLimit(seconds:Int){
        require(seconds in listOf(0,86400,604800,1296000,2592000,7776000))
        relayIdle=seconds
        privacy.edit().putInt("relayIdle",seconds).apply()
    }
    var directTTL by mutableStateOf(privacy.getInt("directTTL",300))
        private set
    fun deliveryLimit(seconds:Int){
        require(seconds in listOf(300,3600,86400,604800,1296000,2592000))
        directTTL=seconds
        privacy.edit().putInt("directTTL",seconds).apply()
    }
    private fun manualOnly() = idleSeconds==0 && storage!=null
    fun armLock() {
        if(manualOnly()){
            lockJob?.cancel()
            deadline=Long.MAX_VALUE
            return
        }
        if (!background && !expireIfDue()) scheduleLock(SystemClock.elapsedRealtime() + (if(storage==null)300 else idleSeconds)*1000L)
    }

    fun leaveScreen(graceMs: Long = if(quickLock)10_000L else 60_000L) {
        background = true
        if (!manualOnly() && !expireIfDue()) scheduleLock(minOf(deadline, SystemClock.elapsedRealtime() + graceMs))
    }

    fun returnToScreen() {
        background = false
        if (!expireIfDue() && deadline != Long.MAX_VALUE) scheduleLock(deadline)
    }

    fun lock() {
        HostedRelay.clear()
        lockJob?.cancel()
        deadline = Long.MAX_VALUE
        if (busy || committing) { lockRequested=true; return }
        screenGeneration++
        lockRequested=false
        Core.request("reset","",System.currentTimeMillis())
        storage=null
        setup=null
        pendingKey=null
        messages=emptyList()
        flags=emptyMap()
        positions.clear()
        cache.clear()
        invitation=""
        fingerprint=""
        handle=""
        lines.clear()
        notice=""
        clearChat()
    }

    private fun clearChat() {
        stopTyping(false)
        showTyping(false)
        wifiJob?.cancel()
        wifiJob=null
        wifi=null
        pairingHost=null
        connected=false
        networkStatus=""
        retryIn=null
        jump=""
        visible=emptySet()
        outbox.clear()
        confirmedRemovals=0
        peer=""
        archive=""
        packet=""
        paired=false
        matched=false
        peerName=""
        cancelAction()
    }
    fun cancelAction() {stopTyping(); selection=null; action=""; draft=""}

    private fun request(op:String,data:String=""):JSONObject {
        val response=JSONObject(Core.request(op,data,System.currentTimeMillis()))
        if(response.has("error")) throw InputError(response.getString("error"))
        return response
    }

    suspend fun roomView(id:String="")=transactions.withLock {
        withContext(Dispatchers.Default){ request("room_view",id) }
    }

    // A disappearing dialog must not cancel a vault write between encryption and disk commit.
    suspend fun roomChange(data:JSONObject):JSONObject=transactions.withLock {
        val store=checkNotNull(storage)
        committing=true
        try {
            withContext(NonCancellable + Dispatchers.IO) {
                val result=request("room_change",data.toString())
                store.write(result.getString("blob"))
                result.remove("blob")
                result
            }
        } catch (error:InputError) {
            throw IllegalArgumentException(error.reason)
        } catch (error:CancellationException) {
            throw error
        } catch(error:Exception){
            lockRequested=true
            throw error
        } finally {
            committing=false
            if(lockRequested&&!busy)lock()
        }
    }

    private fun launch(block:suspend ()->Unit){
        if(busy || expireIfDue())return
        busy=true
        notice=""
        armLock()
        viewModelScope.launch {
            try {
                block()
            } catch (error:InputError){
                notice=error.reason
            } catch (cancelled:CancellationException){
                throw cancelled
            } catch (_:Exception){
                lockRequested=true
                notice="Could not open or save protected storage. Check free space and unlock on the original device."
            } finally {
                busy=false
                if(lockRequested){
                    val previous=notice
                    lockRequested=false
                    lock()
                    notice=previous
                }
            }
        }
    }

    private fun history(response:JSONObject):Pair<List<Message>,Map<String,ThreadFlags>>{
        val rows=response.getJSONArray("messages")
        val threads=response.getJSONObject("threads")
        val settings=threads.keys().asSequence().associateWith {
            val value=threads.getJSONObject(it)
            ThreadFlags(value.getBoolean("pinned"),value.getBoolean("blocked"),value.optString("group"),value.optString("contact"))
        }
        return List(rows.length()){Message(rows.getJSONObject(it))} to settings
    }

    private fun applyHistory(snapshot:Pair<List<Message>,Map<String,ThreadFlags>>){
        cache.clear()
        messages=snapshot.first
        flags=snapshot.second
    }

    fun login(user:String,password:String,unlock:Boolean,keyFile:String?=null){
        if(unlock && keyFile==null){notice="Choose your private login key.";return}
        if(unlock && !loginFormat.matches(checkNotNull(keyFile))){
            notice="Choose a CrypChat 1.0 login key."
            return
        }
        if(!unlock && !user.matches(Regex("[a-z][a-z0-9_]{2,23}"))){
            notice="Use 3–24 lowercase letters, numbers or underscores. Start with a letter."
            return
        }
        if(!unlock && lines.isEmpty()){notice="Draw a line or shape to continue.";return}
        val drawing=if(unlock)null else encodeDrawing(lines)
        launch {
            val creating=!unlock
            val (opened,name,file)=try {
                withContext(Dispatchers.IO){
                    val source=if(unlock)LocalHistory(getApplication(),checkNotNull(keyFile)) else null
                    val blob=source?.takeIf{it.exists()}?.read()
                    val login=JSONObject().put("handle",if(creating)user else "")
                        .put("password",password).put("key_file",keyFile).put("blob",blob)
                    if(drawing!=null)login.put("drawing",drawing)
                    request("reset")
                    val action=if(creating)"create_account" else "open_profile"
                    val result=request(action,login.toString())
                    val issued=if(creating)result.getString("file") else null
                    val location=if(issued!=null)LocalHistory(getApplication(),issued) else checkNotNull(source)
                    if(creating && location.exists())throw InputError("Account already on this device. Choose Unlock.")
                    val identity=request("create",drawing?.toString()?:"fresh session")
                    val sealed=result.getString("blob")
                    if(!creating && blob==null)location.write(sealed,true)
                    Triple(Setup(location,sealed,identity,history(result)),result.getString("username"),issued)
                }
            } catch (error: InputError) {
                // A later setup step may fail after the native vault opened.
                request("reset")
                throw error
            }
            handle=name
            lines.clear()
            if(file==null)activate(opened) else {
                setup=opened
                pendingKey=file
            }
        }
    }

    fun finishSetup(file:String)=launch {
        val opened=setup?:throw InputError("Create your profile first.")
        if(file!=pendingKey)throw InputError("Choose the key you just saved for this account.")
        withContext(Dispatchers.IO){
            opened.destination.write(opened.sealed,true)
        }
        activate(opened)
    }

    private fun activate(opened:Setup){
        setup=null
        pendingKey=null
        storage=opened.destination
        armLock()
        applyHistory(opened.rows)
        showIdentity(opened.identity)
    }

    private fun showIdentity(identity:JSONObject) {
        fingerprint=identity.getString("fingerprint")
        invitation=identity.getString("invitation")
    }

    fun restart(forward:String="",revoke:Boolean=false) = launch {
        if(revoke){
            try{checkNotNull(wifi).revoke()}
            catch(e:CancellationException){throw e}
            catch(_:Exception){throw InputError("Could not confirm revocation. Check the network and host version.")}
        }
        wifiJob?.cancelAndJoin()
        val result=withContext(Dispatchers.Default){request("renew");request("create","new pairing")}
        clearChat()
        showIdentity(result)
        if(forward.isNotEmpty()){action="forward";draft=forward}
    }

    fun useHost(code:String)=launch {
        pairingHost=try{WifiRelay.parse(code)}catch(_:Exception){throw InputError("Check the Wi-Fi invitation.")}
    }
    fun connect(code:String)=launch {
        val transport = if (code.startsWith("wifi1.")) {
            try { withContext(Dispatchers.Default) { pairingHost?.acceptPeer(code)?:WifiRelay.parse(code) } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { throw InputError("Invalid or expired Wi-Fi invitation. Copy a fresh invitation from the web preview.") }
        } else null
        val response=withContext(Dispatchers.Default){request("connect",transport?.invitation ?: code)}
        wifi=transport
        peer=response.getString("fingerprint")
        peerName=response.optString("username")
    }

    fun startChat() {
        if (paired || busy || peer.isEmpty()) return
        paired=true
        notice=""
        val relay=wifi ?: return
        networkStatus="Connecting over Wi-Fi…"
        wifiJob=viewModelScope.launch { synchronize(relay) }
    }

    // Only the network coroutine drains the outbox. Local writes and incoming
    // events share the same critical section, including the Keystore commit.
    private suspend fun commit(op:String, data:JSONObject) = transactions.withLock {
        val event=data.optJSONObject("event")
        if(op=="post" && event?.optString("op")=="receipt" &&
            (flags[peer]?.blocked==true || messages.none{it.thread==peer && it.id==event.optString("id")})) return@withLock
        committing=true
        try {
            val result=withContext(Dispatchers.IO){
                val result=request(op,data.toString())
                if (op != "ingest" || !result.has("typing"))
                    checkNotNull(storage).write(result.getString("blob"))
                result
            }
            if(op=="rename"){
                handle=result.getString("username")
                invitation=result.getString("invitation")
                return@withLock
            }
            if(result.has("peerName"))peerName=result.getString("peerName")
            if (op == "ingest" && result.has("typing")) {
                showTyping(result.getBoolean("typing"))
                return@withLock
            }
            if (result.optBoolean("endsTyping")) showTyping(false)
            applyHistory(withContext(Dispatchers.Default) { history(result) })
            if(op=="restore_chats"){
                notice=when(val count=result.getInt("added")){
                    0->"Chats are already up to date."
                    1->"Restored 1 message."
                    else->"Restored $count messages."
                }
            }
            if(op=="manage"){
                val id=data.getString("thread")
                if(data.getString("op")=="clear")positions.remove(id)
                if(id==peer && data.getString("op") in listOf("block","clear")){
                    showTyping(false)
                    stopTyping(false)
                    packet=""
                    outbox.clear()
                    cancelAction()
                }
            }
            if(op=="post"){
                val outgoing=result.getString("packet")
                if(wifi!=null){
                    outbox.addLast(outgoing)
                    wake.trySend(Unit)
                } else {
                    packet=outgoing
                    notice="Copy the encrypted packet to deliver this update."
                }
                if(data.getJSONObject("event").getString("op") in listOf("edit","write"))cancelAction()
            }
            if(op=="forget"){packet="";cancelAction()}
        } catch (error: InputError) {
            throw error
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // A failed disk write must never become a delivery acknowledgment.
            lockRequested=true
            throw IllegalStateException("History unavailable", error)
        } finally {
            committing=false
            if(lockRequested && !busy) {
                lock()
                notice="History locked. Check storage and unlock to pair again."
            }
        }
    }

    fun change(op:String, data:JSONObject)=launch {
        if (op=="post" && wifi!=null && !connected) throw InputError("Wait for your contact to connect over Wi-Fi.")
        commit(op,data)
    }

    fun viewing(ids:Set<String>) {
        visible=ids
        if(ids.isNotEmpty())wake.trySend(Unit)
    }

    private suspend fun prepareReceipt() {
        if(flags[peer]?.blocked==true)return
        val incoming=messages.firstOrNull {
            it.thread==peer && !it.mine && (it.receipt=="pending" ||
                (it.receipt=="delivered" && resumed && archive.isEmpty() && it.id in visible))
        } ?: return
        val status=if(incoming.receipt=="pending") "delivered" else "seen"
        val event=JSONObject().put("op","receipt").put("id",incoming.id).put("status",status)
        commit("post", JSONObject().put("event",event).put("contact",peerName))
    }

    private suspend fun synchronize(relay:WifiRelay) {
        var saved:String?=null
        var failures=0
        var registered=-1
        var idlePolls=0
        while(currentCoroutineContext().isActive){
            try {
                val policy=relayIdle
                if(registered!=policy){
                    connected=relay.open(policy)
                    registered=policy
                }
                // Retry a lost acknowledgment without decrypting the packet twice.
                saved?.let { id ->
                    if(relay.acknowledge(id))confirmedRemovals++
                    saved=null
                }
                if(connected){
                    prepareReceipt()
                    while(outbox.isNotEmpty()){
                        val packet=outbox.first()
                        relay.send(packet,directTTL)
                        if(outbox.firstOrNull()==packet)outbox.removeFirst()
                    }
                    flushTyping(relay)
                }
                val next=relay.next()
                connected=next.getBoolean("ready")
                networkStatus=if(connected)"Encrypted" else "Waiting for your contact…"
                failures=0
                if(next.has("packet")){
                    idlePolls=0
                    commit("ingest",JSONObject().put("packet",next.getString("packet")).put("contact",peerName))
                    saved=next.getString("id")
                } else withTimeoutOrNull(if(relay.hosted && ++idlePolls>6)4500L else 700L){wake.receive()}
            } catch (cancelled:CancellationException) {
                throw cancelled
            } catch (_:IOException) {
                stopTyping(false)
                showTyping(false)
                connected=false
                registered=-1
                failures++
                networkStatus="Wi-Fi interrupted"
                if(failures>=5) {
                    retryIn=0
                    retry.receive()
                    failures=0
                } else {
                    for(second in minOf(10,1 shl failures) downTo 1){
                        retryIn=second
                        if(withTimeoutOrNull(1000L){retry.receive()}!=null)break
                    }
                }
                retryIn=null
                networkStatus="Reconnecting…"
                delay(kotlin.random.Random.nextLong(150))
            } catch (_:Exception) {
                connected=false
                networkStatus="Delivery paused. Check storage and exchange fresh invitations."
                return
            }
        }
    }

    fun send(){
        if(draft.isBlank())return
        stopTyping(false)
        val event=JSONObject().put("text",draft)
        if(action=="edit") event.put("op","edit").put("id",selection?.id)
        else event.put("op","write").put("forwarded",action=="forward")
            .put("quote",if(action=="reply")selection?.id.orEmpty() else "")
        post(event)
    }
    fun post(event:JSONObject) = change("post",JSONObject().put("contact",peerName).put("event",event))
    override fun onCleared(){HostedRelay.clear();Core.request("reset","",System.currentTimeMillis())}
}
