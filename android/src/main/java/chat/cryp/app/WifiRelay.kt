package chat.cryp.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.Proxy
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.Base64
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
private val addressFormat = Regex("[a-f0-9]{64}")
private val serverFormat = Regex("""https://([0-9]{1,3}(?:\.[0-9]{1,3}){3}):([1-9][0-9]{3,4})""")

// A private relay pass comes from the operator, never from a peer invitation.
internal object HostedRelay {
    private val site = Regex("""https://crypchat\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev""")
    @Volatile private var access: Pair<String,String>? = null
    fun clear() { access = null }
    fun credential(origin:String) = requireNotNull(access?.takeIf { it.first == origin }?.second)
    fun parsePass(value:String):Pair<String,String> {
        val parts = value.trim().split(' ')
        require(parts.size == 2 && site.matches(parts[0]) && addressFormat.matches(parts[1]))
        return parts[0] to parts[1]
    }
    suspend fun authorize(value:String) {
        val pass = parsePass(value)
        withContext(Dispatchers.IO) {
            val connection = URL(pass.first+"/v1/access").openConnection(Proxy.NO_PROXY) as HttpsURLConnection
            try {
                connection.apply {
                    instanceFollowRedirects = false
                    useCaches = false
                    connectTimeout = 4500
                    readTimeout = 5000
                    requestMethod = "POST"
                    setRequestProperty("Origin",pass.first)
                    setRequestProperty("X-CrypChat-Device",pass.second)
                }
                check(connection.responseCode == 204)
            } finally { connection.disconnect() }
        }
        access = pass
    }
}

/** One verified pairing. No global TLS configuration or persistent credentials. */
internal class WifiRelay private constructor(
    val origin: String,
    val invitation: String,
    private val peer: String,
    private val leaf: X509Certificate?,
    private val bearer:String = ByteArray(32).also { SecureRandom().nextBytes(it) }.hex()
) {
    val hosted get() = leaf == null
    val hostCode:String get() = origin+"|"+(leaf?.let { Base64.getUrlEncoder().withoutPadding().encodeToString(it.encoded) } ?: "webpki1")
    private val address = sha256(bearer.toByteArray())
    val fingerprint = leaf?.let { sha256(it.encoded) } ?: "System HTTPS"
    private val sockets = leaf?.let { trusted ->
        val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
            load(null, null)
            setCertificateEntry("preview", trusted)
        }
        val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        trust.init(store)
        SSLContext.getInstance("TLS").apply { init(null, trust.trustManagers, null) }.socketFactory
    }

    fun reply(code: String) = "wifi1.$address.$code"

    fun acceptPeer(value:String):WifiRelay {
        val other=parse(value)
        require(other.hostCode==hostCode && other.peer!=address)
        return WifiRelay(origin,other.invitation,other.peer,leaf,bearer)
    }

    companion object {
        fun parse(value: String): WifiRelay {
            require(value.length <= 8192)
            val parts = value.split('|', limit = 4)
            require(parts.size == 3)
            val code = parts[0].split('.', limit = 3)
            require(code.size == 3 && code[0] == "wifi1" && addressFormat.matches(code[1]))
            require(code[2].startsWith("cc1."))
            return checked(parts,code[2],code[1],null)
        }
        fun group(host:String,bearer:String):WifiRelay {
            require(host.length<=2300 && addressFormat.matches(bearer))
            val parts=("|"+host).split('|',limit=4)
            require(parts.size==3)
            return checked(parts,"","",bearer)
        }
        private fun checked(parts:List<String>,invite:String,peer:String,token:String?):WifiRelay{
            if (parts[2]=="webpki1") {
                HostedRelay.credential(parts[1])
                return if(token==null) WifiRelay(parts[1],invite,peer,null) else WifiRelay(parts[1],invite,peer,null,token)
            }
            val match = requireNotNull(serverFormat.matchEntire(parts[1]))
            val (host, port) = match.destructured
            val octets = host.split('.').map { it.toInt() }
            require(octets.all { it in 0..255 } && octets.joinToString(".") == host)
            require(octets[0] == 10 || (octets[0] == 172 && octets[1] in 16..31) ||
                (octets[0] == 192 && octets[1] == 168))
            require(port.toInt() in 1024..65535 && parts[2].length in 128..2048)
            val der = Base64.getUrlDecoder().decode(parts[2])
            val cert = CertificateFactory.getInstance("X.509")
                .generateCertificate(der.inputStream()) as X509Certificate
            require(cert.encoded.contentEquals(der) && cert.basicConstraints == -1)
            require(cert.subjectAlternativeNames?.any { it[0] == 7 && it[1] == host } == true)
            cert.checkValidity()
            cert.verify(cert.publicKey)
            return if(token==null) WifiRelay(parts[1],invite,peer,cert) else WifiRelay(parts[1],invite,peer,cert,token)
        }
    }

    suspend fun open(idle:Int=0) = exchangeBody(JSONObject().put("op","open").put("peer",peer).apply { if(idle!=0) put("idle",idle) }).getBoolean("ready")
    suspend fun next() = exchange("next")
    suspend fun send(packet: String, ttl:Int=300) {
        exchangeBody(JSONObject().put("op","send").put("packet",packet).apply { if(ttl!=300) put("ttl",ttl) })
    }
    suspend fun acknowledge(id: String): Boolean =
        exchange("ack", "id", id).optBoolean("removed", false)

    private suspend fun exchange(op: String, key: String? = null, value: String? = null) =
        exchangeBody(JSONObject().put("op",op).apply { if(key!=null) put(key,value) })

    suspend fun registerRoom(body:JSONObject):JSONObject {
        require(body.getString("op")=="room")
        return exchangeBody(body)
    }
    suspend fun revoke(){check(!exchange("disconnect").getBoolean("ready"))}
    suspend fun devices(action:String="roster",id:String?=null):List<Pair<String,Boolean>>{
        require(action in listOf("roster","approve","remove"))
        val entries=exchange(action,if(id==null)null else "id",id).getJSONArray("devices")
        require(entries.length()<=15)
        return List(entries.length()){i->
            val device=entries.getJSONObject(i)
            val digest=device.getString("id")
            require(addressFormat.matches(digest))
            digest to device.getBoolean("approved")
        }
    }

    private suspend fun exchangeBody(body:JSONObject) =
        withContext(Dispatchers.IO) {
            val op=body.getString("op")
            val data = body.toString().toByteArray()
            leaf?.checkValidity()
            val connection = URL("$origin/v1/exchange").openConnection(Proxy.NO_PROXY) as HttpsURLConnection
            try {
                connection.apply {
                    if (sockets != null) sslSocketFactory = sockets
                    else setRequestProperty("X-CrypChat-Device",HostedRelay.credential(origin))
                    instanceFollowRedirects = false
                    useCaches = false
                    connectTimeout = 4500
                    readTimeout = 5000
                    requestMethod = "POST"
                    doOutput = true
                    setFixedLengthStreamingMode(data.size)
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer $bearer")
                    setRequestProperty("Origin", origin)
                    outputStream.use { it.write(data) }
                }
                if (connection.responseCode != 200) throw IOException("Relay unavailable")
                val buffer = ByteArrayOutputStream()
                connection.inputStream.use { stream ->
                    val chunk = ByteArray(4096)
                    while (true) {
                        val count = stream.read(chunk)
                        if (count < 0) break
                        require(buffer.size() + count <= 33500)
                        buffer.write(chunk, 0, count)
                    }
                }
                val response = JSONObject(buffer.toString("UTF-8"))
                require(response.get("ready") is Boolean)
                if (response.has("packet")) {
                    require(op == "next" && addressFormat.matches(response.getString("id")))
                    require(response.getString("packet").length in 64..32768)
                }
                response
            } finally {
                connection.disconnect()
            }
        }
}
