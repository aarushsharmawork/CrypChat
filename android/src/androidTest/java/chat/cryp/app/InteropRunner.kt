package chat.cryp.app

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import org.json.JSONObject
import java.io.File

/** Runs only in the separate test APK against a disposable emulator. */
class InteropRunner : Instrumentation() {
    private var wifi = false
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        wifi = arguments?.getString("wifi") == "true"
        start()
    }

    private fun call(op: String, input: String) =
        JSONObject(Core.request(op, input, System.currentTimeMillis()))

    override fun onStart() {
        if (wifi) return WifiScenario(this).run()
        val request = File(targetContext.cacheDir, "interop-in")
        val response = File(targetContext.cacheDir, "interop-out")
        val reply = File(targetContext.cacheDir, "interop-reply")
        val result = runCatching {
            val user="test_"+java.util.UUID.randomUUID().toString().take(8)
            val credentials=JSONObject().put("handle",user).put("password","X!e2"+java.util.UUID.randomUUID())
            val signup=JSONObject(credentials.toString()).put("drawing",org.json.JSONArray("[[[0,0,0],[20,20,8]]]"))
            val registered=call("create_account",signup.toString())
            val key=registered.getString("file")
            val vault=LocalHistory(targetContext,key)
            check(!registered.has("recovery"))
            credentials.put("handle","").put("key_file",key)
            vault.write(registered.getString("blob"),true)
            val self = call("create", "Android fixture")
            val contact = call("connect", request.readText())
            val packet = call("post",JSONObject().put("contact","").put("event",
                JSONObject().put("op","write").put("text","Hello from Android")).toString())
            vault.write(packet.getString("blob"))
            response.writeText(JSONObject()
                .put("invitation", self.getString("invitation"))
                .put("fingerprint", self.getString("fingerprint"))
                .put("peer", contact.getString("fingerprint"))
                .put("packet", packet.getString("packet")).toString())
            val deadline = android.os.SystemClock.elapsedRealtime() + 30000
            while (!reply.exists() && android.os.SystemClock.elapsedRealtime() < deadline) {
                Thread.sleep(100)
            }
            val exchange=JSONObject(reply.readText())
            val receipt=call("ingest",JSONObject().put("contact","").put("packet",exchange.getString("receipt")).toString())
            check(receipt.getJSONArray("messages").getJSONObject(0).getString("receipt")=="seen")
            vault.write(receipt.getString("blob"))
            val incoming = JSONObject().put("contact","").put("packet",exchange.getString("reply")).toString()
            val received=call("ingest",incoming)
            check(received.getJSONArray("messages").getJSONObject(1).getString("text")=="Hello from WebAssembly")
            vault.write(received.getString("blob"))
            check(call("ingest",incoming).has("error"))
            call("reset","")
            val stored = vault.read()
            check(stored==received.getString("blob"))
            val wrong=JSONObject(credentials.toString()).put("password","incorrect").put("blob",stored)
            check(call("open_profile",wrong.toString()).has("error"))
            val restored=call("open_profile",credentials.put("blob",stored).toString())
            check(restored.getJSONArray("messages").toString()==received.getJSONArray("messages").toString())
        }
        call("reset", "")
        listOf(request, response, reply).forEach { it.delete() }
        finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED,
            Bundle().apply { putString("exchange", if (result.isSuccess) "passed" else "failed") })
    }
}
