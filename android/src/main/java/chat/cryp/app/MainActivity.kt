package chat.cryp.app

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Bundle
import android.os.PersistableBundle
import android.view.WindowManager
import android.view.View
import android.view.Window
import androidx.compose.ui.window.DialogWindowProvider
import android.view.inputmethod.EditorInfo
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.core.view.WindowCompat
import org.json.JSONObject
import java.security.SecureRandom
import kotlin.math.cos
import kotlin.math.sin

private val forest = Color(0xFF102E2A)
private val light = lightColorScheme(primary=forest, surface=Color(0xFFFCFDFB),
    background=Color(0xFFFCFDFB), surfaceVariant=Color(0xFFEDF4F0), onSurface=forest,
    onSurfaceVariant=Color(0xFF48625A), outline=Color(0xFF769088), surfaceTint=forest)
private val dark = darkColorScheme(primary=Color(0xFF8CE2C2), onPrimary=forest,
    background=Color(0xFF0A1B19), surface=Color(0xFF0A1B19), surfaceVariant=Color(0xFF1A3530),
    onSurface=Color(0xFFEEF8F2), onSurfaceVariant=Color(0xFFA4BFB6), surfaceTint=Color(0xFF8CE2C2))

private val navy = Color(0xFF0E1F2F)
private val sky = Color(0xFF87A7D0)
private val ink = Color(0xFF335E91)
private val blueLight = lightColorScheme(
    primary=ink, onPrimary=Color.White, primaryContainer=sky, onPrimaryContainer=navy,
    secondary=ink, secondaryContainer=Color(0xFFE2EDFA), onSecondaryContainer=navy,
    background=Color.White, onBackground=navy, surface=Color.White, onSurface=navy,
    surfaceContainer=Color(0xFFF5F9FF), surfaceContainerHigh=Color(0xFFF5F9FF),
    surfaceContainerHighest=Color(0xFFE2EDFA), surfaceVariant=Color(0xFFEFF4FA),
    onSurfaceVariant=Color(0xFF526880), outline=Color(0xFF6B829C),
    outlineVariant=Color(0xFFCFDAE9), surfaceTint=sky)
private val blueDark = darkColorScheme(
    primary=Color(0xFFAACBF2), onPrimary=navy, primaryContainer=sky, onPrimaryContainer=navy,
    secondary=sky, secondaryContainer=Color(0xFF233F5C), onSecondaryContainer=Color.White,
    background=navy, onBackground=Color.White, surface=navy, onSurface=Color(0xFFF4F8FF),
    surfaceContainer=Color(0xFF152C42), surfaceContainerHigh=Color(0xFF172F47),
    surfaceContainerHighest=Color(0xFF233F5C), surfaceVariant=Color(0xFF1F374F),
    onSurfaceVariant=Color(0xFFAFC3DA), outline=Color(0xFF87A1BD),
    outlineVariant=Color(0xFF35516D), surfaceTint=sky)

internal data class Palette(
    val day: ColorScheme, val night: ColorScheme, val header: Color, val waves: List<Color>,
    val outgoing: List<Color>, val preview: Color, val outgoingInk: Color = Color.White
)
private val bluePalette = Palette(blueLight,blueDark,navy,
    listOf(Color(0xFFF5FAFF),Color(0xFFABCDF5),Color(0xFF668FC4)),
    listOf(Color(0xFF426B9A),Color(0xFF294B72)),Color(0xFF335781))
private val dayBluePalette = bluePalette.copy(
    outgoing=listOf(Color(0xFFA4C3E9),sky), preview=sky, outgoingInk=navy)
internal val greenPalette = Palette(light,dark,forest,
    listOf(Color(0xFFDCFF99),Color(0xFF71EED0),Color(0xFF299D96)),
    listOf(Color(0xFF1B7A65),Color(0xFF10574A)),Color(0xFF166455))
internal val LocalPalette = staticCompositionLocalOf { bluePalette }

// Cache the decorative contours so typing and drawing never rebuild the paths.
@Composable
private fun WaveHeader() {
    val palette = LocalPalette.current
    Box(Modifier.fillMaxWidth().height(98.dp).clip(RoundedCornerShape(20.dp)).background(palette.header)) {
        Spacer(Modifier.align(Alignment.Center).fillMaxHeight().fillMaxWidth().drawWithCache {
            val scale = size.height / 188f
            val paths = (1..34).map { ring ->
                val f = ring / 34.0
                Path().apply {
                    for (step in 0..180) {
                        val t = step * Math.PI / 90
                        val r = 1 + .09*sin(3*t+3*f) + .055*cos(4*t-5*f) + .035*sin(2*t-1)
                        val x = 24*(1-f) + f*163*r*cos(t)
                        val y = f*211*r*sin(t)
                        val px = size.width*.5f + scale*(.891*x + .454*y).toFloat()
                        val py = size.height*.56f + scale*(.891*y - .454*x).toFloat()
                        if (step == 0) moveTo(px, py) else lineTo(px, py)
                    }
                }
            }
            val wave = Brush.linearGradient(palette.waves)
            val stroke = Stroke(width=scale*2.1f)
            onDrawBehind { paths.forEach { drawPath(it, wave, style=stroke) } }
        })
    }
}

private fun protectWindow(window:Window) {
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    window.decorView.filterTouchesWhenObscured = true
    if (android.os.Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(true)
}

// Dialogs have a different window and touch target from the activity.
@Composable
internal fun ProtectDialog() {
    val view = LocalView.current
    DisposableEffect(view) {
        view.filterTouchesWhenObscured = true
        (view.parent as? DialogWindowProvider)?.window?.let(::protectWindow)
        onDispose { }
    }
}

// Apply to the activity and to separate Compose dialog windows.
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun PrivateInput(content: @Composable () -> Unit) {
    val view = LocalView.current
    SideEffect {
        view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            view.importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        }
    }
    InterceptPlatformTextInput(interceptor = { request, session ->
        session.startInputMethod(PlatformTextInputMethodRequest { info ->
            val connection = request.createInputConnection(info)
            info.imeOptions = info.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            info.inputType = info.inputType or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            connection
        })
    }, content = content)
}

class MainActivity : ComponentActivity() {
    private val model by viewModels<ChatModel>()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        protectWindow(window)
        if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        setContent {
            if (model.lockRequested) return@setContent
            key(model.screenGeneration) {
                PrivateInput { AppContent(model) }
            }
        }
    }

    @Composable
    private fun AppContent(model: ChatModel) {
        val prefs=remember{getSharedPreferences("display",MODE_PRIVATE)}
        var green by remember { mutableStateOf(prefs.getBoolean("green",false)) }
        val systemDark=isSystemInDarkTheme()
        var night by remember { mutableStateOf(prefs.getBoolean("dark",systemDark)) }
        val palette = when {
            green -> greenPalette
            night -> bluePalette
            else -> dayBluePalette
        }
        SideEffect {
            WindowCompat.getInsetsController(window,window.decorView).apply {
                isAppearanceLightStatusBars=!night
                isAppearanceLightNavigationBars=!night
            }
        }
        MaterialTheme(colorScheme=if(night) palette.night else palette.day) {
            CompositionLocalProvider(LocalPalette provides palette) {
                Surface(Modifier.fillMaxSize()) {
                    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal=18.dp)) {
                        SettingsButton(model,night,
                            setNight={value -> night=value; prefs.edit { putBoolean("dark",value) }},
                            setGreen={value -> green=value; prefs.edit { putBoolean("green",value) }})
                        if(model.notice.isNotEmpty()) Text(model.notice,style=MaterialTheme.typography.bodySmall,
                            color=MaterialTheme.colorScheme.primary,modifier=Modifier.padding(vertical=6.dp))
                        when {
                            model.pendingKey!=null -> FinishSetup(model)
                            model.invitation.isEmpty() -> Login(model)
                            else -> Chat(model)
                        }
                    }
                }
            }
        }
    }
    override fun onUserInteraction(){super.onUserInteraction();model.armLock()}
    override fun onResume(){super.onResume();model.resumed=true}
    override fun onPause(){model.resumed=false;model.stopTyping();super.onPause()}
    override fun onStop(){super.onStop();if(!isChangingConfigurations)model.leaveScreen()}
    override fun onStart(){super.onStart();model.returnToScreen()}
}

@Composable
private fun FinishSetup(model:ChatModel) {
    var saved by remember {mutableStateOf(false)}
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical=16.dp),
        verticalArrangement=Arrangement.spacedBy(12.dp)){
        WaveHeader()
        Text("@"+model.handle,style=MaterialTheme.typography.labelLarge)
        Text("Account created",style=MaterialTheme.typography.headlineMedium,fontWeight=FontWeight.Bold)
        Text(if(saved)"Open the file you just saved to finish setup."
            else "Save your private login key. You won’t need to draw again.")
        if(saved)OpenKey("Reopen saved key",model){model.finishSetup(it)}
        SaveDocument(model,if(saved)"Save another copy" else "Save private login key","key",enabled=!model.busy,saved={saved=true}){
            save -> model.pendingKey?.let(save)
        }
        Text("Keep your key separate from your password. Chat history stays on your device.",style=MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Login(model:ChatModel){
    var user by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    var unlock by remember { mutableStateOf(false) }
    var keyFile by remember { mutableStateOf<String?>(null) }
    val colors=MaterialTheme.colorScheme
    if(model.busy){HistorySkeleton();return}
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical=16.dp),
        verticalArrangement=Arrangement.spacedBy(12.dp)) {
        WaveHeader()
        Text(if(unlock)"Welcome back" else "Create your identity",style=MaterialTheme.typography.headlineMedium,
            fontWeight=FontWeight.Bold)
        Text(if(unlock)"Choose your CrypChat 1.0 login key and enter your password." else "Draw once. Your device combines the pixels you draw, stroke timing and fresh randomness to create your login key.")
        Row(Modifier.fillMaxWidth().background(colors.surfaceVariant,RoundedCornerShape(28.dp)).padding(4.dp)) {
            listOf("Create profile","Unlock").forEachIndexed { index,label ->
                val selected=unlock==(index==1)
                TextButton(onClick={unlock=index==1;model.lines.clear();user="";password="";keyFile=null;visible=false;model.notice=""},enabled=!model.busy,
                    modifier=Modifier.weight(1f),colors=ButtonDefaults.textButtonColors(
                        containerColor=if(selected)colors.surface else Color.Transparent,
                        contentColor=if(selected)colors.primary else colors.onSurfaceVariant)){Text(label)}
            }
        }
        if(!unlock)OutlinedTextField(user,{if(it.length<=24)user=it.lowercase()},singleLine=true,
            label={Text("Your handle")},modifier=Modifier.fillMaxWidth(),enabled=!model.busy,trailingIcon={
                if(!unlock)TextButton(onClick={user="finch_"+SecureRandom().nextInt(100000)}){Text("Random")}
            })
        OutlinedTextField(password,{if(it.length<=128)password=it},singleLine=true,
            label={Text("Password")},modifier=Modifier.fillMaxWidth(),enabled=!model.busy,
            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
            visualTransformation=if(visible)VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon={TextButton(onClick={visible=!visible}){Text(if(visible)"Hide" else "Show")}})
        if(unlock){
            if(keyFile==null)OpenKey("Choose private login key",model){keyFile=it}
            else TextButton(onClick={keyFile=null}){Text("Key selected · Remove")}
        }
        if(!unlock){
            Text("Use 16–128 characters with uppercase and lowercase letters, a digit and a symbol. Never reuse a password.",style=MaterialTheme.typography.bodySmall)
            Row(verticalAlignment=Alignment.CenterVertically){
                Text("Your drawing",modifier=Modifier.weight(1f))
                TextButton(onClick={model.lines.clear()},enabled=!model.busy){Text("Clear")}
            }
            Box(Modifier.fillMaxWidth().height(150.dp).clip(RoundedCornerShape(18.dp)).background(colors.surfaceVariant),
                contentAlignment=Alignment.Center){
                if(model.lines.isEmpty())Text("Draw here",color=colors.onSurfaceVariant)
                Canvas(Modifier.fillMaxSize().pointerInput(model.busy){
                    var first=true
                    detectDragGestures(onDragStart={first=true}) { change,_ ->
                        if(!model.busy && model.lines.size<800){
                            model.lines.add(Line(change.previousPosition,change.position,
                                change.previousUptimeMillis,change.uptimeMillis,first,size))
                            first=false
                        }
                        change.consume()
                    }
                }){
                    model.lines.forEach { drawLine(colors.primary,it.start,it.end,7f,StrokeCap.Round) }
                }
            }
        }
        Button(onClick={model.login(user,password,unlock,keyFile);visible=false;password=""},enabled=!model.busy,
            modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)){
            Text(if(model.busy)"Checking…" else if(unlock)"Unlock chats" else "Create & continue")
        }
        Text("There’s no password reset. Clearing app data or uninstalling removes local history.",style=MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun ColumnScope.Chat(model: ChatModel) {
    val clipboard = LocalContext.current.getSystemService(ClipboardManager::class.java)
    fun copy(value: String) {
        val clip=ClipData.newPlainText("CrypChat", value)
        clip.description.extras=PersistableBundle().apply{putBoolean("android.content.extra.IS_SENSITIVE",true)}
        clipboard.setPrimaryClip(clip)
        model.notice = "Copied to your system clipboard."
    }
    fun paste(invite:Boolean, wifi:Boolean=false) {
        val text=clipboard.primaryClip?.takeIf{it.itemCount>0}?.getItemAt(0)?.text
        if (text.isNullOrBlank() || text.length > 32768) {
            model.notice="Copy a complete CrypChat code and paste again."
        } else if(wifi && !text.toString().trim().startsWith("wifi1.")){
            model.notice="Use Copy Wi-Fi invitation on the web app, then paste it here."
        } else if(invite)model.connect(text.toString().trim())
        else model.change("ingest", JSONObject().put("packet",text.toString().trim()).put("contact",model.peerName))
    }
    var ending by remember{mutableStateOf(false)}
    if(ending)AlertDialog(onDismissRequest={ending=false},title={ProtectDialog();Text("End this chat?")},
        text={Column{
            Text("Your history stays encrypted. You’ll need new invitations to chat again.")
            if(model.wifi!=null && model.paired){
                Text("Revoking also clears queued messages for this pair on updated hosts.")
                TextButton(enabled=!model.busy,onClick={ending=false;model.restart(revoke=true)}){Text("Revoke this pairing")}
            }
        }},
        confirmButton={TextButton(onClick={ending=false;model.restart()}){Text("End chat")}},
        dismissButton={TextButton(onClick={ending=false}){Text("Cancel")}})
    Row(verticalAlignment=Alignment.CenterVertically){
        TextButton(onClick={model.archive=if(model.archive.isEmpty())"list" else ""}){
            Text(if(model.archive.isEmpty())"Chats" else if(model.paired)"Back to chat" else "Back to pairing")
        }
        Spacer(Modifier.weight(1f))

    }
    when {
        model.archive=="list" -> ChatDirectory(model,::copy)
        model.paired||model.archive.isNotEmpty()->key(model.peer,model.archive){ Conversation(model,::copy,{ending=true}){paste(false)} }
        else->Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement=Arrangement.spacedBy(12.dp)){
            Text("Pair devices",style=MaterialTheme.typography.headlineMedium)
            if(model.action=="forward")Text("Pair a new contact to forward your message.")
            val wifi=model.wifi
            if(model.peer.isEmpty()){
                Text("Pair over Wi-Fi",style=MaterialTheme.typography.titleLarge)
                var scanned by remember(model.pairingHost){mutableStateOf("")}
                val host=model.pairingHost
                if(host!=null)Text("Show this phone’s invitation, then scan the reply. Check the host "+host.origin+" and certificate "+host.fingerprint)
                else Text("Scan a Wi-Fi invitation or add your host’s pass in Settings → Private relay before scanning a hosted invitation.")
                PairCodes(share=host?.let{it.reply(model.invitation)+"|"+it.hostCode}){scanned=it}
                if(scanned.isNotEmpty()){
                    val candidate=remember(scanned){runCatching{WifiRelay.parse(scanned)}.getOrNull()}
                    if(candidate!=null){
                        Text(candidate.origin+" · "+candidate.fingerprint)
                        Button(enabled=!model.busy,onClick={model.connect(scanned)}){Text("Review contact")}
                        if(host==null)TextButton(enabled=!model.busy,onClick={model.useHost(scanned)}){Text("Use host only for two phones")}
                    }else Text("Check the invitation and your private relay settings.")
                }
                Button(onClick={paste(true,true)},enabled=!model.busy){Text("Paste Wi-Fi invitation")}
                HorizontalDivider()
                Text("Manual pairing",style=MaterialTheme.typography.titleMedium)
                Text("Use manual pairing only if you want to transfer each packet yourself.")
            } else if(wifi!=null){
                Text("Pair over Wi-Fi",style=MaterialTheme.typography.titleLarge)
                Text("Show your reply to the other device. Check the relay address and certificate with the host before starting.")
                PairCodes(share=wifi.reply(model.invitation)+"|"+wifi.hostCode)
                Button(onClick={copy(wifi.reply(model.invitation))}){Text("Copy Wi-Fi reply")}
                Text(wifi.origin,style=MaterialTheme.typography.labelLarge)
                Text(if(wifi.hosted)"System HTTPS" else "Server certificate · SHA-256",style=MaterialTheme.typography.labelMedium)
                if(!wifi.hosted)Text(wifi.fingerprint.chunked(8).joinToString(" "),fontFamily=FontFamily.Monospace)
            } else Text("Exchange invitations through a trusted channel.")
            if(wifi==null)OutlinedButton(onClick={copy(model.invitation)}){Text("Copy my invitation")}
            if(model.peer.isEmpty()){
                Button(onClick={paste(true)},enabled=!model.busy){Text("Paste their invitation")}
            }else{
                Button(onClick=model::startChat,enabled=!model.busy){Text("Start chat")}
                TextButton(onClick={ending=true}){Text("Cancel pairing")}
            }
            Text("Lock ends this pairing. Saved chats remain encrypted on this device.",style=MaterialTheme.typography.bodySmall)
        }
    }
}
