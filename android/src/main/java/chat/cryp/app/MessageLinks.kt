package chat.cryp.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import java.net.URI

private val address = Regex("""https://[a-zA-Z0-9.-]+(?:[/?#][!-~]*)?""",RegexOption.IGNORE_CASE)
private val dnsSuffix = Regex("""\.[A-Za-z]{2,63}$""")
private val whitespace = Regex("""[\s\p{Z}]+""")

internal fun destinations(body:String):List<URI> = body.splitToSequence(whitespace)
    .map { it.trimEnd('.', ',', '!', '?', ';') }
    .filter { it.length<=2048 && address.matches(it) }
    .mapNotNull { runCatching { URI(it) }.getOrNull() }
    .filter { uri ->
        val host=uri.host
        host!=null && host.length<=253 && dnsSuffix.containsMatchIn(host) &&
        host.split('.').none { it.startsWith("xn--",ignoreCase=true) } &&
        uri.rawUserInfo==null && uri.port==-1 && uri.scheme.equals("https",ignoreCase=true)
    }.distinct().take(4).toList()

@Composable
internal fun MessageLinks(text:String){
    val links=remember(text){destinations(text)}
    if(links.isEmpty())return
    var choice by remember(text){mutableStateOf<URI?>(null)}
    val context=LocalContext.current
    links.forEach { url ->
        TextButton(onClick={choice=url}){Text("Review "+url.host)}
    }
    choice?.let { url ->
        AlertDialog(onDismissRequest={choice=null},title={
            ProtectDialog()
            Text("Open "+url.host+"?")
        },text={
            Text("Opening this link can share your IP address and this address with another app or site.\n\n"+url.toASCIIString(),
                Modifier.heightIn(max=260.dp).verticalScroll(rememberScrollState()))
        },confirmButton={
            val view=LocalView.current
            TextButton(onClick={
                if(view.hasWindowFocus() && url in links){
                    choice=null
                    val intent=Intent(Intent.ACTION_VIEW,Uri.parse(url.toASCIIString()).normalizeScheme())
                        .addCategory(Intent.CATEGORY_BROWSABLE)
                    try { context.startActivity(intent) }
                    catch(_:ActivityNotFoundException){ Toast.makeText(context,"Install a browser to open this link.",Toast.LENGTH_SHORT).show() }
                    catch(_:SecurityException){ Toast.makeText(context,"Your device blocked this link.",Toast.LENGTH_SHORT).show() }
                }
            }){Text("Open site")}
        },dismissButton={TextButton(onClick={choice=null}){Text("Cancel")}})
    }
}
