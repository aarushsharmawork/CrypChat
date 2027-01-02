package chat.cryp.app

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import kotlinx.coroutines.*
import java.util.UUID

private const val MAX_KEY_SIZE = 512

@Composable
internal fun OpenKey(label: String, model: ChatModel, accept: (String) -> Unit) {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                val file = withContext(Dispatchers.IO) {
                    require(uri.scheme == "content")
                    checkNotNull(resolver.openInputStream(uri)).use { input ->
                        val bytes = ByteArray(MAX_KEY_SIZE + 1)
                        try {
                            var count = 0
                            while (count < bytes.size) {
                                val n = input.read(bytes, count, bytes.size - count)
                                if (n <= 0) break
                                count += n
                            }
                            require(count in 61..MAX_KEY_SIZE)
                            val text = String(bytes, 0, count, Charsets.US_ASCII)
                            require(loginFormat.matches(text))
                            text
                        } finally {
                            bytes.fill(0)
                        }
                    }
                }
                model.notice = ""
                accept(file)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { model.notice = "Choose a CrypChat 1.0 login key." }
        }
    }
    TextButton(enabled = !model.busy, onClick = { open.launch(arrayOf("*/*")) }) { Text(label) }
}

@Composable
internal fun SaveDocument(model:ChatModel, label:String, extension:String, enabled:Boolean=true,
    saved:(String)->Unit, prepare:((String)->Unit)->Unit) {
    var pending by remember { mutableStateOf<String?>(null) }

    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    val destination = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/octet-stream")
    ) { uri: Uri? ->
        val file = pending
        pending = null
        if (uri == null || file == null) {
            model.notice = "File not saved. Your login is unchanged."
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    require(uri.scheme == "content")
                    checkNotNull(resolver.openOutputStream(uri,"wt")).use { it.write(file.toByteArray()) }
                }
                saved(file)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { model.notice = "Could not save the file. Your login is unchanged." }
        }
    }
    TextButton(enabled=enabled && !model.busy && pending==null,onClick={
        prepare { file ->
            val valid = when (extension) {
                "key" -> file.startsWith(LOGIN_PREFIX)
                "ccbackup" -> file.startsWith(BACKUP_PREFIX) || file.startsWith(CODED_BACKUP_PREFIX)
                else -> false
            }
            if (!valid) {
                model.notice = "Unrecognized encrypted file. Nothing was saved."
                return@prepare
            }
            pending=file
            destination.launch("crypchat-"+UUID.randomUUID().toString().take(8)+"."+extension)
        }
    }){Text(label)}
}

@Composable
internal fun OpenBackup(model:ChatModel, accept:(String)->Unit) {
    val resolver=LocalContext.current.contentResolver
    val scope=rememberCoroutineScope()
    val open=rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()){uri->
        if(uri!=null)scope.launch {
            try {
                val data=withContext(Dispatchers.IO){
                    require(uri.scheme=="content")
                    checkNotNull(resolver.openInputStream(uri)).bufferedReader(Charsets.US_ASCII).use { reader ->
                        val data=StringBuilder()
                        val block=CharArray(8192)
                        while(true) {
                            val n=reader.read(block)
                            if(n<0)break
                            require(data.length+n<=12*1024*1024)
                            data.append(block,0,n)
                        }
                        data.toString()
                    }
                }
                require(data.startsWith(BACKUP_PREFIX) || data.startsWith(CODED_BACKUP_PREFIX))
                accept(data)
                model.notice=""
            }catch(e:CancellationException){throw e}
            catch(_:Exception){model.notice="Choose a CrypChat 1.0 chat backup."}
        }
    }
    TextButton(enabled=!model.busy,onClick={open.launch(arrayOf("*/*"))}){Text("Choose chat backup")}
}

@Composable
private fun RestoreChats(model:ChatModel){
    var file by remember {mutableStateOf<String?>(null)}
    Text("Add missing messages from an encrypted backup of this account. This can bring back deleted messages. Current messages and settings stay in place.")
    var extra by remember {mutableStateOf("")}
    OpenBackup(model){file=it;extra=""}
    val needsCode=file?.startsWith(CODED_BACKUP_PREFIX)==true
    if(needsCode) OutlinedTextField(extra,{extra=it.take(96)},singleLine=true,label={Text("Separate backup code")},
        keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
        visualTransformation=PasswordVisualTransformation())
    var password by remember {mutableStateOf("")}
    var key by remember {mutableStateOf<String?>(null)}
    OutlinedTextField(password,{password=it.take(128)},singleLine=true,label={Text("Current password")},
        keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
        visualTransformation=PasswordVisualTransformation())
    OpenKey(if(key==null)"Choose private login key" else "Key selected · Change",model){key=it}
    val ready=key!=null && password.isNotEmpty() && !model.busy
    if(file!=null)Button(enabled=ready&&(!needsCode||extra.isNotBlank()),onClick={
        model.restoreChats(checkNotNull(file),password,checkNotNull(key),extra.takeIf{needsCode})
        extra=""
        file=null;password="";key=null
    }){
        Text("Import messages")
    }
}

@Composable
private fun AccountChange(model: ChatModel, rename:Boolean,portable:Boolean,remove:Boolean){
    var name by remember {mutableStateOf(model.handle)}
    var password by remember {mutableStateOf("")}
    var key by remember {mutableStateOf<String?>(null)}
    Text(if(remove)"Delete @"+model.handle+" and all its chats from this installation. Back up first if needed. Other devices, recipients and exported files keep their copies. A portable key can still open an empty profile."
        else if(rename)"Your username is shared in invitations. Your key stays the same."
        else if(portable)"Confirm your password and login key to save another copy. Existing 1.0 copies stay valid."
        else "Export encrypted messages. On another device, sign in with your login key and password, then choose Settings → Restore chats.")
    if(rename)OutlinedTextField(name,{name=it.take(24).lowercase()},singleLine=true,label={Text("New username")})
    OutlinedTextField(password,{password=it.take(128)},singleLine=true,label={Text("Current password")},
        keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
        visualTransformation=PasswordVisualTransformation())
    OpenKey(if(key==null)"Choose private login key" else "Key selected · Change",model){key=it}
    var coded by remember { mutableStateOf(false) }
    var extra by remember(password,key,coded){mutableStateOf<String?>(null)}
    var confirmed by remember(extra){mutableStateOf(false)}
    if(!portable&&!rename&&!remove){
        Row(verticalAlignment=Alignment.CenterVertically){
            Checkbox(checked=coded,onCheckedChange={coded=it},enabled=!model.busy)
            Text("Require a separate backup code")
        }
        if(coded && extra==null) {
            Button(enabled=key!=null && password.isNotEmpty() && !model.busy,onClick={
                model.newBackupCode(password,checkNotNull(key)){extra=it}
            }){Text("Generate backup code")}
        }
        extra?.let{code->
            Text("Save this backup recovery code separately. Losing it makes this backup unreadable.")
            androidx.compose.foundation.text.selection.SelectionContainer {Text(code,fontFamily=androidx.compose.ui.text.font.FontFamily.Monospace)}
            Row(verticalAlignment=Alignment.CenterVertically){Checkbox(confirmed,{confirmed=it});Text("I saved this backup code separately")}
        }
    }
    // Keep the document launcher mounted while clearing the password during export.
    val ready=key!=null && password.isNotEmpty() && !model.busy && (!coded || (extra!=null && confirmed))
    if(remove) Button(enabled=ready, colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error),onClick={
        model.removeProfile(password,checkNotNull(key));password="";key=null
    }){Text("Delete profile and chats")}
    else if(rename) Button(enabled=ready && name!=model.handle,onClick={
        model.rename(name,password,checkNotNull(key));password=""
    }){Text("Save username")}
    else SaveDocument(model,if(portable)"Save portable login key" else "Save encrypted backup",
        if(portable)"key" else "ccbackup",ready,
        saved={coded=false;extra=null;confirmed=false;model.notice=if(portable)"Login key saved." else "Backup saved. Keep your login key separate."}){ callback->
        model.export(password,checkNotNull(key),portable,extra,callback);password=""
    }
}

@Composable
internal fun ColumnScope.SettingsButton(
    model: ChatModel, night: Boolean, setNight: (Boolean) -> Unit, setGreen: (Boolean) -> Unit
) {
    var panel by remember(model.handle) { mutableStateOf("") }
    val initial = model.handle.firstOrNull()?.uppercaseChar().takeIf { model.invitation.isNotEmpty() }
    FilledIconButton(
        onClick = { panel = "Settings" },
        modifier = Modifier.align(Alignment.Start).semantics {
            contentDescription = if (initial == null) "Open settings" else "Profile settings, $initial"
        }
    ) {
        if (initial != null) {
            Text(initial.toString(), Modifier.clearAndSetSemantics { },
                style = MaterialTheme.typography.titleMedium, maxLines = 1)
        } else {
            val ink = LocalContentColor.current
            Canvas(Modifier.size(24.dp)) {
                drawCircle(ink, size.width * .18f, Offset(center.x, size.height * .30f))
                drawOval(ink, Offset(size.width * .15f, size.height * .55f),
                    Size(size.width * .70f, size.height * .34f))
            }
        }
    }
    if (panel.isEmpty()) return
    AlertDialog(onDismissRequest = { panel = "" },
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        title = { ProtectDialog(); Text(panel) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when(panel) {
                    "Relay timers" -> {
                            Limit("Undelivered direct messages",model.directTTL,listOf(300)+durations.keys.take(5),model::deliveryLimit)
                            Limit("Remove inactive direct registration",model.relayIdle,listOf(0)+durations.keys.drop(1),model::registrationLimit)
                            Text("Delivery clears the server copy. Relay inactivity clears pending messages and keeps local chats. Automatic keeps the route for five minutes or until pending messages expire.",style=MaterialTheme.typography.bodySmall)
                    }
                    "Private relay" -> PrivateInput {
                        var pass by remember { mutableStateOf("") }
                        var status by remember { mutableStateOf("") }
                        var pending by remember { mutableStateOf(false) }
                        val scope = rememberCoroutineScope()
                        Text("Enter the device pass from your host. Keep it separate from invitations. Locking clears it.")
                        OutlinedTextField(pass,{pass=it.take(192)},singleLine=true,label={Text("Relay pass")},
                            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
                            visualTransformation=PasswordVisualTransformation())
                        Button(enabled=!pending && pass.isNotBlank(),onClick={
                            val input=pass
                            pass=""
                            pending=true
                            scope.launch {
                                try {
                                    HostedRelay.authorize(input)
                                    status="Access granted until you lock this app."
                                } catch (e:CancellationException) { throw e }
                                catch (_:Exception) { status="Check the pass, site address and connection." }
                                finally { pending=false }
                            }
                        }) { Text(if(pending)"Checking access…" else "Check access") }
                        Text(status)
                    }
                    "Restore chats" -> PrivateInput { RestoreChats(model) }
                    "Privacy and data" -> {
                        val context = LocalContext.current
                        val notice = remember { context.assets.open("privacy.txt").bufferedReader().use { it.readText() } }
                        Text(notice)
                    }
                    "Back up chats","Change username","Portable login key","Delete local profile" -> PrivateInput {
                        AccountChange(model,panel=="Change username",panel=="Portable login key",panel=="Delete local profile")
                    }
                    "Blocked contacts" -> {
                        val blocked = model.flags.filterValues { it.blocked }
                        if (blocked.isEmpty()) Text("No blocked contacts.")
                        blocked.keys.forEach { id ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(model.title(id), modifier = Modifier.weight(1f))
                                TextButton(enabled = !model.busy, onClick = { model.manage(id,"unblock") }) { Text("Unblock") }
                            }
                        }
                    }
                    else -> {
                        val progress by animateFloatAsState(if(night) 1f else 0f, spring(dampingRatio = .56f))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Dark mode", modifier = Modifier.weight(1f))
                            Switch(checked = night, onCheckedChange = setNight,
                                modifier = Modifier.graphicsLayer {
                                    val stretch = progress * (1-progress)
                                    scaleX = 1f + stretch * .4f
                                    scaleY = 1f - stretch * .36f
                                })
                        }
                        val green = LocalPalette.current === greenPalette
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Palette", Modifier.weight(1f))
                            SingleChoiceSegmentedButtonRow {
                                listOf("Blue","Green").forEachIndexed { index, label ->
                                    SegmentedButton(selected=green==(index==1), onClick={setGreen(index==1)},
                                        shape=SegmentedButtonDefaults.itemShape(index,2), icon={}) {
                                        Text(label)
                                    }
                                }
                            }
                        }
                        Text("Auto-lock after inactivity")
                        Row { listOf(0,30,60,300).forEach{seconds->
                            TextButton(enabled=model.idleSeconds!=seconds,onClick={model.lockPolicy(seconds,model.quickLock)}){Text(when(seconds){0->"Off";30->"30 sec";60->"1 min";else->"5 min"})}
                        }}
                        Row(verticalAlignment=Alignment.CenterVertically){
                            Text("Lock after 10 seconds away",Modifier.weight(1f))
                            Switch(model.quickLock,{model.lockPolicy(model.idleSeconds,it)},enabled=model.idleSeconds!=0)
                        }
                        TextButton(onClick = { panel = "Privacy and data" }) { Text("Privacy and data") }
                        if (model.invitation.isNotEmpty()) {
                            Text("@"+model.handle)
                            for (item in listOf("Change username","Back up chats","Restore chats","Relay timers","Portable login key","Blocked contacts","Private relay")) {
                                TextButton(onClick = { panel = item; model.notice = "" }) { Text(item) }
                            }
                            TextButton(enabled = !model.busy, onClick = { panel = "Delete local profile"; model.notice = "" }) {
                                Text("Delete local profile",color=MaterialTheme.colorScheme.error)
                            }
                            TextButton(onClick = { panel = ""; model.lock() }) { Text("Lock") }
                        }
                    }
                }
                if (model.notice.isNotEmpty()) Text(model.notice)
            }
        },
        confirmButton = {
            TextButton(onClick = { panel = if (panel == "Settings") "" else "Settings" }) {
                Text(if (panel == "Settings") "Close" else "Back")
            }
        })
}
