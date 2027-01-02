package chat.cryp.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

internal val durations = mapOf(3600 to "1 hour",86400 to "24 hours",604800 to "7 days",
    1296000 to "15 days",2592000 to "30 days",7776000 to "90 days")

private fun durationLabel(s:Int) = when(s){ 0 -> "Automatic"; 300 -> "5 minutes"; else -> durations.getValue(s) }

@Composable
internal fun Limit(label:String, seconds:Int, choices:List<Int>, select:(Int)->Unit) {
    var expanded by remember { mutableStateOf(false) }
    Text(label)
    Box {
        OutlinedButton(onClick={expanded=true}){ Text(durationLabel(seconds)) }
        DropdownMenu(expanded=expanded,onDismissRequest={expanded=false}){
            choices.forEach { value ->
                DropdownMenuItem(text={Text(durationLabel(value))},onClick={select(value);expanded=false})
            }
        }
    }
}

@Composable
internal fun Groups(model:ChatModel,query:String,copy:(String)->Unit) {
    var active by remember {mutableStateOf("")}
    var rooms by remember {mutableStateOf<List<JSONObject>>(emptyList())}
    var error by remember {mutableStateOf(false)}
    LaunchedEffect(active) {
        if(active.isEmpty())try {
            val items=model.roomView().getJSONArray("list")
            rooms=List(items.length()){items.getJSONObject(it)}
        }catch(cancel:CancellationException){throw cancel}
        catch(_:Exception){error=true}
    }
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){
        TextButton(onClick={active="create"}){Text("Create group")}
        TextButton(onClick={active="join"}){Text("Join group")}
    }
    if(error)Text("Unlock again to load group chats.")
    Column(Modifier.heightIn(max=210.dp).verticalScroll(rememberScrollState())){
        rooms.filter { it.getString("name").contains(query,true) }.forEach { room ->
            TextButton(onClick={active=room.getString("id")}){
                Text((if(room.optBoolean("pinned"))"Pinned · " else "")+room.getString("name")+if(room.getBoolean("joined"))" · Private group" else " · Backup history")
            }
        }
    }
    if(active.isNotEmpty())key(active){
        Dialog(onDismissRequest={active=""},properties=DialogProperties(usePlatformDefaultWidth=false,
            securePolicy=SecureFlagPolicy.SecureOn)){
            ProtectDialog()
            PrivateInput {
                Surface(Modifier.fillMaxSize()){
                    Column(Modifier.safeDrawingPadding().imePadding().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
                        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                            Text(when(active){"create"->"Create group";"join"->"Join group";else->"Group chat"},
                                modifier=Modifier.weight(1f),style=MaterialTheme.typography.titleLarge)
                            TextButton(onClick={active=""}){Text("Close")}
                        }
                        if(active=="create"||active=="join") GroupSetup(model,active){active=it}
                        else GroupChat(model,active,copy)
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupSetup(model:ChatModel,mode:String,open:(String)->Unit){
    val creating=mode=="create"
    val scope=rememberCoroutineScope()
    var name by remember {mutableStateOf("")}
    var code by remember {mutableStateOf("")}
    var password by remember {mutableStateOf("")}
    var keyFile by remember {mutableStateOf<String?>(null)}
    var ttl by remember {mutableIntStateOf(86400)}
    var idle by remember {mutableIntStateOf(2592000)}
    var problem by remember {mutableStateOf("")}
    var busy by remember {mutableStateOf(false)}
    val host=remember(code,model.wifi){
        try{
            if(creating) model.wifi?:WifiRelay.parse(code)
            else if(code.startsWith("group1."))WifiRelay.group(code.substringAfter('|'),"0".repeat(64))
            else null
        }catch(_:Exception){null}
    }
    Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(8.dp)){
        if(!creating || model.wifi==null){
            Text(if(creating)"Paste a Wi-Fi invitation from the web app to select the host." else "Use a private invitation from the group owner.")
            PairCodes(group=!creating){code=it}
            OutlinedTextField(code,{code=it.trim().take(8192)},maxLines=3,
                label={Text(if(creating)"Wi-Fi invitation" else "Private group invitation")},keyboardOptions=KeyboardOptions(autoCorrectEnabled=false))
        }
        if(host!=null)Text("Check the relay before continuing.\n"+host.origin+"\n"+host.fingerprint)
        if(creating){
            OutlinedTextField(name,{name=it.take(40)},singleLine=true,label={Text("Group name")})
            Limit("Delete undelivered messages after",ttl,durations.keys.take(5)){ttl=it}
            Limit("Remove inactive memberships after",idle,durations.keys.drop(1)){idle=it}
            Text("Limits are fixed at creation. If the owner expires, the host clears the group. Local chats stay on each device.")
            OutlinedTextField(password,{password=it.take(128)},singleLine=true,label={Text("Current password")},
                keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
                visualTransformation=PasswordVisualTransformation())
            OpenKey(if(keyFile==null)"Choose private login key" else "Key selected · Change",model){keyFile=it}
        }
        if(problem.isNotEmpty())Text(problem)
        Button(enabled=host!=null&&!busy&&(!creating||(keyFile!=null&&name.isNotBlank()&&password.isNotEmpty())),onClick={
            busy=true
            val data=JSONObject().put("op",mode).put("host",checkNotNull(host).hostCode)
            if(creating)data.put("name",name).put("ttl",ttl).put("idle",idle).put("password",password).put("key_file",keyFile)
            else data.put("invite",code.substringBefore('|'))
            password="";keyFile=null
            scope.launch {
                try{open(model.roomChange(data).getString("id"))}
                catch(cancel:CancellationException){throw cancel}
                catch(_:Exception){problem="Check the invitation or your password and login key."}
                finally{busy=false}
            }
        }){Text(if(creating)"Create private group" else "Join private group")}
    }
}

@Composable
private fun ColumnScope.GroupChat(model:ChatModel,id:String,copy:(String)->Unit){
    var view by remember {mutableStateOf<JSONObject?>(null)}
    var status by remember {mutableStateOf("Connecting…")}
    var connected by remember {mutableStateOf(false)}
    var details by remember {mutableStateOf(false)}
    var managed by remember{mutableStateOf<Boolean?>(null)}
    var members by remember{mutableStateOf<List<Pair<String,Boolean>>>(emptyList())}
    var showMembers by remember{mutableStateOf(false)}
    var confirm by remember{mutableStateOf("")}
    var updating by remember{mutableStateOf(false)}
    var moderator by remember{mutableStateOf<WifiRelay?>(null)}
    var seconds by remember {mutableIntStateOf(0)}
    var retry by remember {mutableIntStateOf(0)}
    var draft by remember {mutableStateOf("")}
    var query by remember {mutableStateOf("")}
    var target by remember {mutableStateOf("")}
    var problem by remember {mutableStateOf("")}
    val scope=rememberCoroutineScope()
    fun post(data:JSONObject){
        scope.launch {
            try{
                view=model.roomChange(data.put("id",id))
                if(data.has("text"))draft=""
                target="";problem=""
            }catch(cancel:CancellationException){throw cancel}
            catch(_:Exception){problem="Could not save. Shorten your message or reconnect and retry."}
        }
    }
    LaunchedEffect(id,retry){
        while(isActive){
            try{
                val initial=model.roomView(id)
                view=initial
                val net=initial.optJSONObject("network")
                if(net==null){status="Backup history · Join with an invitation to send.";break}
                val relay=WifiRelay.group(net.getString("host"),net.getString("bearer"))
                val registration=relay.registerRoom(net.getJSONObject("register"))
                managed=registration.has("device")
                if(!registration.getBoolean("ready")){
                    connected=false
                    status="Awaiting owner approval · Device "+registration.getString("device").take(16)
                    delay(if(relay.hosted)6000L else 1300L)
                    continue
                }
                moderator=if(managed==true&&initial.has("invite"))relay else null
                connected=true;seconds=0
                while(isActive){
                    if(moderator!=null&&!updating)members=relay.devices()
                    val next=relay.next()
                    val ready=next.getBoolean("ready")
                    status=if(ready)"Connected · @"+net.getString("handle") else "Waiting for another member"
                    if(next.has("packet")){
                        view=model.roomChange(JSONObject().put("op","ingest").put("id",id).put("packet",next.getString("packet")))
                        relay.acknowledge(next.getString("id"))
                    }
                    val pending=view?.optJSONObject("network")?.opt("pending") as? String
                    if(ready&&pending!=null){
                        relay.send(pending)
                        view=model.roomChange(JSONObject().put("op","sent").put("id",id).put("packet",pending))
                    }
                    delay(if(next.has("packet")||ready&&pending!=null)180L else if(relay.hosted)6000L else 1100L)
                }
            }catch(cancel:CancellationException){throw cancel}
            catch(_:Exception){
                connected=false
                status="Check Wi-Fi, the host, invitation and username."
                for(n in 10 downTo 1){seconds=n;delay(1000)}
            }
        }
    }
    val archive=view?.optJSONObject("archive")
    val network=view?.optJSONObject("network")
    Text(archive?.optString("name").orEmpty(),style=MaterialTheme.typography.titleMedium)
    Text(status,style=MaterialTheme.typography.bodySmall)
    if(seconds>0)TextButton(onClick={retry++}){Text("Retry now ("+seconds+"s)")}
    if(managed==false)Text("Older host · anyone with the invitation can join. Device approval is unavailable.",style=MaterialTheme.typography.bodySmall)
    if(network!=null){
        moderator?.takeIf{connected}?.let{relay->
            val pending=members.count{!it.second}
            TextButton(onClick={showMembers=!showMembers;confirm=""}){Text("Group devices · "+pending+" pending")}
            fun update(action:String,device:String){
                updating=true
                scope.launch{
                    try{members=relay.devices(action,device);problem="";confirm=""}
                    catch(e:CancellationException){throw e}
                    catch(_:Exception){problem="Could not confirm membership. Check the device list."}
                    finally{updating=false}
                }
            }
            if(showMembers)Column(Modifier.heightIn(max=200.dp).verticalScroll(rememberScrollState())){
                Text("Compare the full device code privately. Removal clears queued copies for that device. Create a fresh group to change the secret.",style=MaterialTheme.typography.bodySmall)
                members.forEach{(device,approved)->
                    Text(device.take(16))
                    Row{
                        if(!approved)TextButton(enabled=!updating,onClick={update("approve",device)}){Text("Approve")}
                        TextButton(enabled=!updating,onClick={if(confirm==device)update("remove",device)else confirm=device}){
                            Text(if(confirm==device)"Confirm removal" else if(approved)"Remove" else "Decline")
                        }
                        if(confirm==device)TextButton(onClick={confirm=""}){Text("Cancel")}
                    }
                }
            }
        }
        TextButton(onClick={details=!details}){Text("Group details")}
        if(details)Column(Modifier.heightIn(max=258.dp).verticalScroll(rememberScrollState())){
            val pinned=view?.optBoolean("pinned")==true
            TextButton(onClick={post(JSONObject().put("op","pin").put("pinned",!pinned))}){Text(if(pinned)"Unpin group" else "Pin group")}
            val policy=network.getJSONObject("register")
            Text("Undelivered copies expire in "+durations[policy.getInt("ttl")]+". Inactive memberships expire in "+durations[policy.getInt("idle")]+". Closing the host clears its queue.")
            view?.opt("invite")?.let { invite ->
                Text("The invitation contains a shared group secret. Share privately.")
                if(connected)PairCodes(share=invite.toString(),group=true)
                TextButton(enabled=connected,onClick={copy(invite.toString())}){Text("Copy private invitation")}
            }
        }
    }
    OutlinedTextField(query,{query=it.take(80)},singleLine=true,label={Text("Search members and messages")})
    val lines=remember(archive,query){
        val all=archive?.optJSONArray("messages")
        List(all?.length()?:0){checkNotNull(all).getJSONObject(it)}
            .filter{(it.getString("author")+" "+it.getString("text")).contains(query.removePrefix("@"),true)}
    }
    val list=rememberLazyListState()
    LaunchedEffect(lines.size){if(lines.isNotEmpty()&&(list.firstVisibleItemIndex==0&&!list.canScrollBackward||!list.canScrollForward))list.scrollToItem(lines.lastIndex)}
    LazyColumn(Modifier.weight(1f).fillMaxWidth(),state=list,verticalArrangement=Arrangement.spacedBy(8.dp)){
        items(lines.size,key={lines[it].getString("id")}){i->
            val message=lines[i]
            val mid=message.getString("id")
            val reactions=message.getJSONObject("reactions")
            val own=message.getString("author")==network?.optString("handle")
            Column(Modifier.fillMaxWidth(),horizontalAlignment=if(own)Alignment.End else Alignment.Start){
                Surface(shape=MaterialTheme.shapes.large,color=if(own)MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                    modifier=Modifier.widthIn(max=300.dp).clickable(enabled=network!=null){target=if(target==mid)"" else mid}){
                    Column(Modifier.padding(12.dp)){
                        Text("@"+message.getString("author"),style=MaterialTheme.typography.labelMedium)
                        Text(message.getString("text"))
                        reactions.keys().asSequence().toList().chunked(6).forEach { names ->
                            Row { names.forEach{key(it){WaterReaction(reactions.getString(it))}} }
                        }
                    }
                }
                MessageLinks(message.getString("text"))
                if(target==mid)listOf("❤️","😂","😮","😢","😡","👍","🔥","👏","🎉","😍","🙏","👀").chunked(5).forEach { row ->
                    Row {row.forEach {emoji->ActionButton(Modifier.width(48.dp),onClick={
                        val current=reactions.optString(network?.optString("handle").orEmpty())
                        post(JSONObject().put("op","react").put("target",mid).put("emoji",if(emoji==current)"" else emoji))
                    }){Text(emoji)}}}
                }
            }
        }
    }
    if(problem.isNotEmpty())Text(problem)
    if(network!=null&&connected){
        if(!network.isNull("pending"))Text("Saved on this device · Waiting to send")
        Row(verticalAlignment=Alignment.CenterVertically){
            OutlinedTextField(draft,{draft=it.take(2048)},modifier=Modifier.weight(1f),label={Text("Group message")},maxLines=3,
                keyboardOptions=KeyboardOptions(autoCorrectEnabled=false))
            TextButton(enabled=draft.isNotBlank(),onClick={post(JSONObject().put("op","write").put("text",draft))}){Text("Send")}
        }
    }
}
