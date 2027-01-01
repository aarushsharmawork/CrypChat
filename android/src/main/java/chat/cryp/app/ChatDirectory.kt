package chat.cryp.app

import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.IntOffset
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun ColumnScope.ChatDirectory(model:ChatModel, copy:(String)->Unit) {
    var query by remember { mutableStateOf("") }
    var searching by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    var filter by remember { mutableIntStateOf(0) }
    val settings=model.flags
    val archived=model.messages
    val rows=remember(settings,archived,model.peer,filter){
        val all=linkedSetOf<String>()
        if(model.paired)all.add(model.peer)
        archived.asReversed().forEach{all.add(it.thread)}
        all.addAll(settings.keys)
        all.filter{settings[it]?.blocked != true && (filter == 0 || !settings[it]?.group.isNullOrEmpty())}
            .sortedByDescending{settings[it]?.pinned==true}
    }
    val needle=query.trim()
    val hits=remember(needle,rows,archived){mutableStateListOf<Message>()}
    var scanning by remember { mutableStateOf(false) }
    LaunchedEffect(hits,needle,rows,archived){
        scanning=needle.isNotBlank()
        if(scanning){
            val ids=rows.toHashSet()
            for(start in archived.indices.reversed() step 128){
                val chunk=withContext(Dispatchers.Default){
                    archived.subList(maxOf(0,start-127),start+1).asReversed().filter{
                        it.thread in ids && it.body.contains(needle,true)
                    }
                }
                hits.addAll(chunk)
                withFrameNanos { }
            }
        }
        scanning=false
    }
    Box(Modifier.fillMaxWidth().height(64.dp),contentAlignment=Alignment.CenterEnd) {
        if(!searching) Row(Modifier.fillMaxWidth(), verticalAlignment=Alignment.CenterVertically) {
            Text("Chats",Modifier.weight(1f),style=MaterialTheme.typography.headlineMedium)
            val tint=MaterialTheme.colorScheme.primary
            IconButton(onClick={searching=true},modifier=Modifier.semantics{contentDescription="Search"}) {
                Canvas(Modifier.size(22.dp)) {
                    drawCircle(tint,size.width*.32f,Offset(size.width*.4f,size.height*.4f),style=Stroke(2.dp.toPx()))
                    drawLine(tint,Offset(size.width*.63f,size.height*.63f),Offset(size.width*.94f,size.height*.94f),2.dp.toPx())
                }
            }
        }
        androidx.compose.animation.AnimatedVisibility(searching,enter=expandHorizontally(expandFrom=Alignment.End)+fadeIn(),
            exit=shrinkHorizontally(shrinkTowards=Alignment.End)+fadeOut()) {
            LaunchedEffect(Unit) { focus.requestFocus() }
            OutlinedTextField(query,{query=it.take(128)},placeholder={Text("Search chats and messages")},
                modifier=Modifier.fillMaxWidth().focusRequester(focus),
                shape=RoundedCornerShape(24.dp),singleLine=true,keyboardOptions=KeyboardOptions(autoCorrectEnabled=false),
                trailingIcon={TextButton(onClick={query="";searching=false}){Text("Close")}})
        }
    }
    val pill by animateFloatAsState(filter.toFloat())
    BoxWithConstraints(Modifier.fillMaxWidth().padding(vertical=8.dp)){
        val width=maxWidth/2
        Spacer(Modifier.offset { IntOffset((width*pill).roundToPx(),0) }.width(width).height(48.dp)
            .background(MaterialTheme.colorScheme.surfaceVariant,RoundedCornerShape(24.dp)))
        Row {
            listOf("All","Groups").forEachIndexed { i,label ->
                TextButton(modifier=Modifier.width(width),onClick={filter=i}){Text(label)}
            }
        }
    }
    if(filter==1) Groups(model,needle,copy)
    val matches=rows.filter{it.contains(needle,true) || model.title(it).contains(needle,true) ||
        settings[it]?.group?.contains(needle,true)==true}
    LazyColumn(Modifier.weight(1f)){
        val groups=matches.groupBy{if(filter==1)settings[it]?.group.orEmpty() else ""}
        groups.toSortedMap().forEach { (group, members) ->
            if(group.isNotEmpty())item{Text(group,style=MaterialTheme.typography.titleMedium)}
            items(members,key={it}) { id ->
                DirectoryRow(model,id,"",if(settings[id]?.pinned==true)"Pinned" else "")
            }
        }
        if(hits.isNotEmpty())item{Text("Messages",style=MaterialTheme.typography.titleMedium)}
        items(hits,key={it.thread+it.id}){ hit -> DirectoryRow(model,hit.thread,hit.id,hit.body) }
        if(scanning)item{HistorySkeleton()}
        else if(matches.isEmpty()&&hits.isEmpty())item{Text(if(filter==1 && query.isEmpty())"Choose Add to group in a contact’s menu to organize chats here." else "No matching chats on this device.")}
    }
}

@Composable
private fun DirectoryRow(model:ChatModel,id:String,jump:String,detail:String){
    TextButton(modifier=Modifier.fillMaxWidth().pointerInput(id){
        awaitEachGesture {
            awaitFirstDown(requireUnconsumed=false,pass=PointerEventPass.Initial)
            model.entries(id)
        }
    },onClick={model.jump=jump; model.archive=if(id==model.peer)"" else id}){
        Column(Modifier.fillMaxWidth()){
            Text(model.title(id))
            if(detail.isNotBlank())Text(detail,maxLines=2,style=MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
internal fun HistorySkeleton(){
    val motion=rememberInfiniteTransition(label="Loading chats")
    val pulse by motion.animateFloat(.46f,1f,infiniteRepeatable(tween(650),RepeatMode.Reverse),label="Placeholder")
    Column(Modifier.fillMaxWidth().graphicsLayer { alpha=pulse }.padding(12.dp),verticalArrangement=Arrangement.spacedBy(10.dp)) {
        listOf(.64f,.9f,.5f).forEach {
            Spacer(Modifier.fillMaxWidth(it).height(38.dp).background(MaterialTheme.colorScheme.surfaceVariant,RoundedCornerShape(18.dp)))
        }
    }
}

@Composable
internal fun ContactHeader(model:ChatModel,thread:String,end:()->Unit) {
    val flags=model.flags[thread]?:ThreadFlags()
    var open by remember(thread){mutableStateOf(false)}
    var details by remember(thread){mutableStateOf(false)}
    var clear by remember(thread){mutableStateOf(false)}
    var grouping by remember(thread){mutableStateOf(false)}
    var group by remember(thread){mutableStateOf("")}
    fun manage(op:String){open=false;model.manage(thread,op)}
    var point by remember(thread) { mutableStateOf(Offset.Unspecified) }
    var location by remember { mutableStateOf(Offset.Zero) }
    TextButton(onClick={open=true}, modifier=Modifier.fillMaxWidth()
        .onGloballyPositioned { location=it.positionOnScreen() }
        .pointerInput(thread) {
            awaitEachGesture {
                point=location+awaitFirstDown(false,PointerEventPass.Initial).position
            }
        }){
            Row(verticalAlignment=Alignment.CenterVertically){
                Box(Modifier.size(40.dp).background(MaterialTheme.colorScheme.primary, RoundedCornerShape(20.dp)),contentAlignment=Alignment.Center){
                    Text(model.contact(thread).take(1).uppercase().ifEmpty{"?"},color=MaterialTheme.colorScheme.onPrimary)
                }
                Spacer(Modifier.width(12.dp))
                Text(model.title(thread),style=MaterialTheme.typography.titleLarge,modifier=Modifier.weight(1f))
            }
        }
    if (open) Dialog(onDismissRequest={open=false},
        properties=DialogProperties(securePolicy=SecureFlagPolicy.SecureOn)) {
        ProtectDialog()
        Column(Modifier.revealFrom(point).background(MaterialTheme.colorScheme.surface,
            RoundedCornerShape(24.dp)).verticalScroll(rememberScrollState()).padding(12.dp)){
            Text(model.title(thread),modifier=Modifier.padding(14.dp),style=MaterialTheme.typography.titleMedium)
            DropdownMenuItem(text={Text(if(flags.pinned)"Unpin chat" else "Pin chat")},enabled=!model.busy,
                onClick={manage(if(flags.pinned)"unpin" else "pin")})
            DropdownMenuItem(text={Text(if(flags.group.isEmpty())"Add to group" else "Change group")},
                onClick={group=flags.group;open=false;grouping=true})
            DropdownMenuItem(text={Text(if(model.matched&&thread==model.peer)"Verified this session" else "View fingerprint")},onClick={open=false;details=true})
            DropdownMenuItem(text={Text(if(flags.blocked)"Unblock" else "Block")},enabled=!model.busy,
                onClick={manage(if(flags.blocked)"unblock" else "block")})
            DropdownMenuItem(text={Text("Clear all messages",color=MaterialTheme.colorScheme.error)},
                onClick={open=false;clear=true})
            if(thread==model.peer)DropdownMenuItem(text={Text("End chat")},onClick={open=false;end()})
        }
    }
    if(grouping)AlertDialog(onDismissRequest={grouping=false},title={ProtectDialog();Text("Group on this device")},
        text={Column{
            Text("Conversations stay separate.")
            PrivateInput {
                OutlinedTextField(group,{group=it.take(40)},singleLine=true,label={Text("Group name")})
            }
            if(flags.group.isNotEmpty())TextButton(onClick={model.manage(thread,"group","");grouping=false}){Text("Remove from group")}
        }},
        confirmButton={TextButton(enabled=group.isNotBlank()&&!model.busy,
            onClick={model.manage(thread,"group",group);grouping=false}){Text("Save group")}},
        dismissButton={TextButton(onClick={grouping=false}){Text("Cancel")}})
    if(details)AlertDialog(onDismissRequest={details=false},title={ProtectDialog();Text(model.title(thread))},
        text={Column(Modifier.verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(10.dp)){
            if(thread==model.peer){
                Text("Compare both codes through a trusted channel before sharing sensitive messages.")
                Text("Your fingerprint")
                Text(model.fingerprint.chunked(8).joinToString(" "))
            }
            Text("Their fingerprint")
            Text(thread.chunked(8).joinToString(" "))
        }},
        confirmButton={if(thread==model.peer)TextButton(enabled=!model.matched,onClick={model.matched=true;details=false}){
            Text(if(model.matched)"Verified this session" else "Fingerprints match")
        }},
        dismissButton={TextButton(onClick={details=false}){Text("Close")}})
    if(clear)AlertDialog(onDismissRequest={clear=false},title={ProtectDialog();Text("Clear all messages?")},
        text={Text("This permanently clears this chat on your device. The other person keeps their copy.")},
        confirmButton={TextButton(enabled=!model.busy,onClick={clear=false;manage("clear")}){Text("Clear for me")}},
        dismissButton={TextButton(onClick={clear=false}){Text("Cancel")}})
}
