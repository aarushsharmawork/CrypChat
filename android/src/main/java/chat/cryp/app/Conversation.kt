package chat.cryp.app

import androidx.compose.animation.animateContentSize

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.spring
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.geometry.Size
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import kotlinx.coroutines.delay
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import kotlin.math.sin
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionOnScreen
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import org.json.JSONObject

private val quick = listOf("❤️","😂","😮","😢","😡","👍")
private val extra = listOf("🔥","👏","🎉","😍","🙏","👀")

@Composable
internal fun Modifier.revealFrom(point: Offset): Modifier {
    var origin by remember(point) { mutableStateOf(TransformOrigin.Center) }
    val reveal = remember { Animatable(0f) }
    LaunchedEffect(Unit) { reveal.animateTo(1f, spring(dampingRatio = .8f)) }
    return onGloballyPositioned {
        if (point != Offset.Unspecified && it.size.width > 0 && it.size.height > 0) {
            val delta = point - it.positionOnScreen()
            origin = TransformOrigin(delta.x / it.size.width, delta.y / it.size.height)
        }
    }.graphicsLayer {
        transformOrigin = origin
        scaleX = reveal.value
        scaleY = reveal.value
        alpha = reveal.value
    }
}

@Composable
private fun TypingBubble() {
    val motion = rememberInfiniteTransition(label = "Typing")
    val phase by motion.animateFloat(0f, 1f,
        infiniteRepeatable(tween(1050, easing = LinearEasing)), label = "Wave")
    Row(Modifier.padding(bottom = 8.dp).semantics { contentDescription = "Contact is typing" }
        .background(MaterialTheme.colorScheme.surfaceVariant,
            RoundedCornerShape(22.dp, 22.dp, 22.dp, 6.dp))
        .padding(horizontal = 17.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        repeat(3) { index ->
            Spacer(Modifier.size(7.dp).graphicsLayer {
                val lift = kotlin.math.sin((phase - index * .125f) * 2f * Math.PI).toFloat().coerceAtLeast(0f)
                translationY = -4.dp.toPx() * lift
                alpha = .46f + .54f * lift
            }.background(MaterialTheme.colorScheme.primary, RoundedCornerShape(50)))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ActionButton(modifier:Modifier=Modifier,hold:Boolean=false,onClick:()->Unit,content:@Composable ()->Unit){
    if(!hold){
        TextButton(onClick=onClick,modifier=modifier,contentPadding=PaddingValues(0.dp)){content()}
        return
    }
    val interactions=remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    val amount=remember { Animatable(0f) }
    val duration=LocalViewConfiguration.current.longPressTimeoutMillis.toInt()
    val tint=MaterialTheme.colorScheme.primary.copy(alpha=.19f)
    LaunchedEffect(pressed){
        if(pressed)amount.animateTo(1f,tween(duration,easing=LinearEasing)) else amount.snapTo(0f)
    }
    Box(modifier.heightIn(min=48.dp).clip(RoundedCornerShape(16.dp))
        .drawWithContent {
            drawRect(tint,size=Size(size.width*amount.value,size.height))
            drawContent()
        }.semantics{ onClick(label="Confirm"){onClick();true} }
        .combinedClickable(interactionSource=interactions,indication=null,role=Role.Button,
            onLongClickLabel="Hold to confirm",onLongClick=onClick,onClick={}),
        contentAlignment=Alignment.Center){content()}
}

@Composable
internal fun WaterReaction(emoji: String) {
    if (emoji.isEmpty()) return
    val level = remember(emoji) { Animatable(0f) }
    LaunchedEffect(level) { level.animateTo(1f, tween(1120, easing = LinearEasing)) }
    Text(emoji, fontSize = 23.sp, lineHeight = 30.sp, modifier = Modifier.graphicsLayer {
        compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen
    }.drawWithContent {
        val fraction = level.value
        if (fraction < 1f) {
            val wave = Path().apply {
                moveTo(0f, size.height)
                for (i in 0..32) {
                    val x = i / 32f
                    val crest = .08f * sin(2f * Math.PI.toFloat() * (x - 3f * fraction))
                    lineTo(x * size.width, (1.12f - 1.24f * fraction + crest) * size.height)
                }
                lineTo(size.width, size.height)
                close()
            }
            drawContent()
            drawRect(Color.White.copy(alpha = .78f), blendMode = androidx.compose.ui.graphics.BlendMode.DstOut)
            clipPath(wave) { this@drawWithContent.drawContent() }
        } else drawContent()
    })
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ColumnScope.Conversation(model:ChatModel,copy:(String)->Unit,end:()->Unit,paste:()->Unit) {
    val live=model.archive.isEmpty()
    val thread=if(live)model.peer else model.archive
    val messages=remember(thread,model.messages){model.entries(thread)}
    val blocked=model.flags[thread]?.blocked==true
    val allowed=live&&!blocked
    var point by remember { mutableStateOf(Offset.Unspecified) }
    var selected by remember(thread){mutableStateOf<Message?>(null)}
    val saved=remember { model.positions[thread] }
    val state=rememberLazyListState(saved?.first?:messages.lastIndex.coerceAtLeast(0),saved?.second?:0)
    DisposableEffect(thread){onDispose{
        if (live) model.stopTyping()
        if(state.canScrollForward)model.positions[thread]=state.firstVisibleItemIndex to state.firstVisibleItemScrollOffset
        else model.positions.remove(thread)
    }}
    val haptic=LocalHapticFeedback.current
    val colors=MaterialTheme.colorScheme
    val automatic=model.wifi!=null
    val window=LocalWindowInfo.current
    if(allowed && automatic){
        DisposableEffect(model){onDispose { model.viewing(emptySet()) }}
        LaunchedEffect(model,state,window) {
            snapshotFlow {
                if(!model.resumed || !window.isWindowFocused || selected!=null) emptySet()
                else {
                    val layout=state.layoutInfo
                    layout.visibleItemsInfo.mapNotNull { item ->
                        val top=maxOf(layout.viewportStartOffset,item.offset)
                        val bottom=minOf(layout.viewportEndOffset,item.offset+item.size)
                        (item.key as? String)?.takeIf { bottom-top >= minOf(item.size,48) }
                    }.toSet()
                }
            }.collect { model.viewing(it) }
        }
    }
    val indices=remember(messages){messages.indices.associateBy{messages[it].id}}
    var highlighted by remember(thread){mutableStateOf("")}
    LaunchedEffect(thread,model.jump){
        val id=model.jump
        val index=indices[id]
        if(index!=null){
            state.scrollToItem(index)
            highlighted=id
        }
        model.jump=""
    }
    LaunchedEffect(highlighted){
        if(highlighted.isNotEmpty()){ delay(1600);highlighted="" }
    }
    var previousSize by remember{ mutableIntStateOf(messages.size) }
    LaunchedEffect(messages.size){
        val last=state.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
        if(messages.size>previousSize && last>=messages.lastIndex-1 && !state.isScrollInProgress)state.animateScrollToItem(messages.lastIndex)
        previousSize=messages.size
    }
    ContactHeader(model,thread,end)
    Text(when{
        blocked -> "Blocked on this device"
        !live -> "Saved on this device"
        automatic -> model.networkStatus
        else -> "Hold a message for actions. Copy each packet to deliver it."
    },
        style=MaterialTheme.typography.bodySmall)
    if(live)model.retryIn?.let{seconds->
        TextButton(onClick=model::retryNow){Text(if(seconds>0)"Retrying in "+seconds+"s · Retry now" else "Retry now")}
    }
    LazyColumn(state=state,modifier=Modifier.weight(1f).fillMaxWidth(),contentPadding=PaddingValues(vertical=12.dp),
        verticalArrangement=Arrangement.spacedBy(6.dp,Alignment.Bottom)){
        items(messages,key={it.id}) { message ->
            val alignment=if(message.mine) Alignment.End else Alignment.Start
            val fill=if(message.mine)Brush.linearGradient(LocalPalette.current.outgoing)
                else Brush.linearGradient(listOf(colors.surfaceVariant,colors.surfaceVariant))
            val shape=RoundedCornerShape(24.dp)
            Column(Modifier.fillMaxWidth(),horizontalAlignment=alignment){
                if(message.forwarded)Text("Forwarded",style=MaterialTheme.typography.labelSmall)
                if(message.quote.isNotEmpty()){
                    val original=indices[message.quote]?.let { messages[it] }
                    Text(original?.body?:"Original unavailable",maxLines=1,
                        color=colors.primary,style=MaterialTheme.typography.labelMedium,
                        modifier=Modifier.widthIn(max=292.dp).clickable(enabled=original!=null,
                            onClickLabel="Go to original message"){model.jump=message.quote}.padding(horizontal=12.dp,vertical=10.dp))
                }
                var location by remember { mutableStateOf(Offset.Zero) }
                Text(message.body,modifier=Modifier.widthIn(max=292.dp).clip(shape).background(fill)
                    .then(if(highlighted==message.id)Modifier.border(3.dp,colors.primary,shape)else Modifier)
                    .onGloballyPositioned {location=it.positionOnScreen()}
                    .pointerInput(message,model.busy){
                        awaitPointerEventScope {
                            while(true){
                                val event=awaitPointerEvent(PointerEventPass.Initial)
                                if(event.type==PointerEventType.Press){
                                    point=location+event.changes.first().position
                                    if(event.buttons.isSecondaryPressed && !model.busy){
                                        event.changes.forEach { it.consume() }
                                        selected=message
                                    }
                                }
                            }
                        }
                    }
                    .combinedClickable(enabled=!model.busy,onClickLabel="Message actions",onClick={selected=message},
                        onLongClickLabel="Message actions",onLongClick={
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            selected=message
                        })
                    .padding(vertical=10.dp,horizontal=16.dp),
                    color=if(message.mine) LocalPalette.current.outgoingInk else colors.onSurface)
                MessageLinks(message.body)
                if(message.edited)Text("Edited",style=MaterialTheme.typography.labelSmall)
                if(message.mine){
                    val status=when(message.receipt){
                        "seen" -> "✓✓ Seen"
                        "delivered" -> "✓✓ Delivered"
                        else -> if(automatic)"✓ Awaiting delivery" else "✓ Encrypted"
                    }
                    Text(status,color=if(message.receipt=="seen") colors.primary else colors.onSurfaceVariant,
                        style=MaterialTheme.typography.labelSmall,modifier=Modifier.padding(end=10.dp))
                } else if(allowed && !automatic){
                    TextButton(enabled=!model.busy,onClick={
                        model.post(JSONObject().put("op","receipt").put("status","seen").put("id",message.id))
                    }){Text(if(message.receipt=="seen") "Prepare receipt again" else "Prepare seen receipt")}
                }
                if(message.own.isNotEmpty()||message.other.isNotEmpty()){
                    Row(Modifier.background(colors.surfaceVariant,shape).padding(horizontal=8.dp)){
                        WaterReaction(message.own)
                        WaterReaction(message.other)
                    }
                }
            }
        }
    }
    if(blocked)TextButton(onClick={model.manage(thread,"unblock")},enabled=!model.busy){Text("Unblock")}
    if(allowed){
        if (automatic && model.connected && model.peerTyping) TypingBubble()
        if(model.action.isNotEmpty())Row(verticalAlignment=Alignment.CenterVertically){
            Text(model.action.replaceFirstChar{it.uppercase()}+" "+model.selection?.body.orEmpty(),maxLines=1,modifier=Modifier.weight(1f))
            TextButton(onClick=model::cancelAction){Text("Cancel")}
        }
        OutlinedTextField(model.draft,model::editDraft,modifier=Modifier.fillMaxWidth(),
            placeholder={Text("Message…")},enabled=!model.busy,maxLines=4,
            keyboardOptions=KeyboardOptions(autoCorrectEnabled=false),
            shape=RoundedCornerShape(26.dp),trailingIcon={
                TextButton(enabled=!model.busy && model.draft.isNotBlank() && (!automatic || model.connected),
                    onClick=model::send){Text(if(automatic)"Send" else "Encrypt")}
            })
        if(!automatic)Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){
            TextButton(onClick=paste,enabled=!model.busy){Text("Paste packet")}
            TextButton(onClick={copy(model.packet)},enabled=model.packet.isNotEmpty()&&!model.busy){Text("Copy encrypted packet")}
        }
    }
    selected?.let { selectedItem->messages.firstOrNull{it.id==selectedItem.id}?.let { item->ActionMenu(item,model,allowed,copy,point){selected=null} }}
}

@Composable
private fun ActionMenu(item:Message,model:ChatModel,live:Boolean,copy:(String)->Unit,point:Offset,close:()->Unit){
    var step by remember { mutableStateOf("") }
    var more by remember { mutableStateOf(false) }
    fun pick(label:String){
        when(label){
            "Reply","Edit" -> {
                model.action=label.lowercase()
                model.selection=item
                model.draft=if(label=="Edit")item.body else ""
            }
            "Copy" ->copy(item.body)
            "Delete","Forward","Unsend" -> {step=label;return}
            "Delete for me" ->model.change("forget",JSONObject().put("id",item.id).put("thread",item.thread))
            "Confirm unsend" ->model.post(JSONObject().put("op","unsend").put("id",item.id))
            "Current chat" ->{model.archive="";model.cancelAction();model.draft=item.body;model.action="forward"}
            "Pair a new contact" ->model.restart(item.body)
        }
        close()
    }
    Dialog(onDismissRequest=close,properties=DialogProperties(securePolicy=SecureFlagPolicy.SecureOn)){
        ProtectDialog()
        val blurred=rememberActionBlur()
        Column(Modifier.fillMaxWidth().revealFrom(point)
            .verticalScroll(rememberScrollState()),
            horizontalAlignment=if(item.mine)Alignment.End else Alignment.Start,
            verticalArrangement=Arrangement.spacedBy(8.dp)){
            if(live&&step.isEmpty()){
                ActionGlass(blurred,pill=true){
                    Column(Modifier.animateContentSize()) {
                        val rows=if(more) listOf(quick,extra) else listOf(quick+"+")
                        rows.forEach{row->
                            Row(Modifier.fillMaxWidth().padding(2.dp)){
                                row.forEach{emoji->
                                    val active=item.own==emoji
                                    val tint=MaterialTheme.colorScheme.primary
                                    val circle=RoundedCornerShape(50)
                                    ActionButton(modifier=Modifier.weight(1f).heightIn(min=44.dp)
                                        .then(if(active)Modifier.background(tint.copy(alpha=.13f),circle)
                                            .border(1.dp,tint,circle) else Modifier),
                                        onClick={
                                            if(emoji=="+")more=true else {
                                                model.post(JSONObject().put("op","react").put("id",item.id)
                                                    .put("emoji",if(item.own==emoji)"" else emoji))
                                                close()
                                            }
                                        }){Text(emoji,fontSize=21.sp)}
                                }
                            }
                        }
                    }
                }
            }
            Surface(shape=RoundedCornerShape(22.dp), color=if(item.mine) LocalPalette.current.preview else MaterialTheme.colorScheme.surfaceVariant){
                Text(item.body,Modifier.padding(horizontal=13.dp,vertical=9.dp),maxLines=4,color=if(item.mine) LocalPalette.current.outgoingInk else MaterialTheme.colorScheme.onSurfaceVariant)
            }
            ActionGlass(blurred){
                Column(Modifier.padding(3.dp)){
                    val options=when(step){
                        "Delete"->listOf("Delete for me","Cancel")
                        "Unsend"->listOf("Confirm unsend","Cancel")
                        "Forward"->buildList{
                            if(model.paired)add("Current chat")
                            add("Pair a new contact")
                            add("Cancel")
                        }
                        else->buildList {
                            if(live)add("Reply")
                            add("Copy");add("Forward")
                            if(item.mine&&live){
                                val age=System.currentTimeMillis()-item.at
                                if(age in 0L..15*60_000L)add("Edit")
                                if(age in 0L..24*60*60_000L)add("Unsend")
                            }
                            add("Delete")
                        }
                    }
                    if(step=="Forward")Text("New pairing closes the current chat. Review the text before sending.",Modifier.padding(10.dp))
                    if(step=="Unsend")Text("Request removal on the other device. Separate copies may survive.",Modifier.padding(10.dp))
                    if(step.isEmpty() && live)Text("Tap to react",style=MaterialTheme.typography.labelMedium,
                        color=MaterialTheme.colorScheme.primary,modifier=Modifier.padding(start=11.dp,top=5.dp))
                    if(step=="Delete" || step=="Unsend")Text("Hold to confirm",style=MaterialTheme.typography.labelMedium,modifier=Modifier.padding(8.dp))
                    options.forEach{label->
                        if(label=="Delete")HorizontalDivider(Modifier.padding(horizontal=11.dp,vertical=1.dp),
                            color=MaterialTheme.colorScheme.error.copy(alpha=.22f))
                        val hold=label in listOf("Reply","Edit","Delete for me","Confirm unsend")
                        ActionButton(modifier=Modifier.fillMaxWidth(),hold=hold,onClick={pick(label)}){
                            ActionLabel(label,hold)
                        }
                    }
                }
            }
        }
    }
}
