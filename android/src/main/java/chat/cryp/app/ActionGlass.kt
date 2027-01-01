package chat.cryp.app

import android.os.Build
import android.view.WindowManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogWindowProvider

// Only the system compositor sees the background. Never take a screenshot of chat.
@Composable
internal fun rememberActionBlur(): Boolean {
    val view = LocalView.current
    var enabled by remember(view) { mutableStateOf(false) }
    DisposableEffect(view) {
        val window = (view.parent as? DialogWindowProvider)?.window
        if (window != null && Build.VERSION.SDK_INT >= 31) {
            val manager = window.windowManager
            val listener = java.util.function.Consumer<Boolean> { available ->
                enabled = available
                window.setDimAmount(if (available) .26f else .44f)
            }
            window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
            window.attributes = window.attributes.apply {
                blurBehindRadius = (view.resources.displayMetrics.density * 13).toInt()
            }
            manager.addCrossWindowBlurEnabledListener(listener)
            onDispose { manager.removeCrossWindowBlurEnabledListener(listener) }
        } else onDispose { }
    }
    return enabled
}

@Composable
internal fun ActionGlass(blurred:Boolean, pill:Boolean=false, content:@Composable ()->Unit) {
    val dark=MaterialTheme.colorScheme.surface.luminance()<.5f
    val shape=RoundedCornerShape(if(pill)27.dp else 19.dp)
    val green=LocalPalette.current === greenPalette
    val base=when {
        green -> if(dark) Color(0xFF102D29) else Color(0xFFF6FFFA)
        dark -> Color(0xFF10253C)
        else -> Color(0xFFF9FCFF)
    }
    val edge=when {
        !dark -> Color.White.copy(alpha=.76f)
        green -> Color(0x4ADBFFF6)
        else -> Color(0x4AD8E9FF)
    }
    val tint=if(green) {
        if(dark) Color(0x33115049) else Color(0x246AE1BD)
    } else MaterialTheme.colorScheme.primaryContainer.copy(alpha=.27f)
    val shine=Color.White.copy(alpha=if(dark).12f else .69f)
    val rim=Brush.linearGradient(listOf(edge,edge.copy(alpha=.15f),edge.copy(alpha=.37f)))
    val glaze=Brush.linearGradient(listOf(shine,Color.Transparent,tint))
    Box(Modifier.widthIn(max=if(pill)310.dp else 224.dp).fillMaxWidth()
        .clip(shape).background(base.copy(alpha=if(blurred).69f else .96f))
        .background(glaze).border(1.dp,rim,shape).padding(1.dp)) { content() }
}

@Composable
internal fun ActionLabel(label:String, hold:Boolean) {
    val danger=label.startsWith("Delete") || label=="Confirm unsend"
    val ink=if(danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    val path=remember(label){
        val outline=when(label){
            "Reply" -> "M9 4 L3 10 L9 16 M3 10 H15 Q21 10 21 16 V20"
            "Copy" -> "M6 15 H5 Q3 15 3 13 V5 Q3 3 5 3 H13 Q15 3 15 5 V6 M11 9 H19 Q21 9 21 11 V19 Q21 21 19 21 H11 Q9 21 9 19 V11 Q9 9 11 9 Z"
            "Forward" -> "M15 4 L21 10 L15 16 M21 10 H9 Q3 10 3 16 V20"
            "Edit" -> "M3 21 L4 16 L17 3 Q18 2 19 3 L21 5 Q22 6 21 7 L8 20 Z M14 6 L18 10"
            "Delete","Delete for me" -> "M3 6 H21 M9 6 V3 H15 V6 M6 6 L7 21 H17 L18 6 M10 10 V17 M14 10 V17"
            "Unsend","Confirm unsend" -> "M3 4 V11 H10 M3 11 C8 1 22 4 21 13 C21 20 12 23 7 19"
            "Cancel" -> "M6 6 L18 18 M18 6 L6 18"
            else -> "M9 5 L16 12 L9 19"
        }
        PathParser().parsePathString(outline).toPath()
    }
    Row(Modifier.fillMaxWidth().heightIn(min=44.dp).padding(horizontal=11.dp,vertical=5.dp),
        verticalAlignment=Alignment.CenterVertically){
        Text(label,Modifier.weight(1f),fontSize=15.sp,color=ink)
        if(hold&&!danger) Text("Hold",Modifier.padding(end=10.dp),style=MaterialTheme.typography.labelSmall,
            color=MaterialTheme.colorScheme.onSurfaceVariant)
        Canvas(Modifier.size(17.dp)) {
            scale(size.width/24f, pivot=Offset.Zero) {
                drawPath(path,ink,style=Stroke(1.85f,cap=StrokeCap.Round,join=StrokeJoin.Round))
            }
        }
    }
}
