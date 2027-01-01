package chat.cryp.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal const val LOGIN_PREFIX = "crypchat-login-1.0."
internal const val BACKUP_PREFIX = "crypchat-chats-1.0."
internal const val CODED_BACKUP_PREFIX = "crypchat-chats-code-1.0."
internal val loginFormat = Regex(Regex.escape(LOGIN_PREFIX) + """([a-f0-9]{64})\.[A-Za-z0-9_-]+""")

/** Android's second layer protects the already password-encrypted Rust snapshot. */
internal class LocalHistory(context: Context, handle: String) {
    // The core authenticates this public storage address when opening the key.
    private val name = checkNotNull(loginFormat.matchEntire(handle)).groupValues[1]
    private val slot = name.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private val file = AtomicFile(File(context.noBackupFilesDir, "$name.vault"))

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply {
            init(KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).setKeySize(256).build())
        }.generateKey()
    }

    fun exists() = file.baseFile.exists()

    // The Keystore key is shared. Remove the record for this profile only.
    fun removeLocalRecord() {
        file.delete()
        check(!exists() && listOf(".bak", ".new").none { File(file.baseFile.path + it).exists() })
    }

    fun read(): String = decrypt(file,slot,MAX_SIZE)

    private fun decrypt(file: AtomicFile, context: ByteArray, maximum: Long): String {
        require(file.baseFile.length() in 28L..maximum)
        val bytes = file.readFully()
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes, 0, IV_LENGTH))
        cipher.updateAAD(context)
        val clear = cipher.doFinal(bytes, IV_LENGTH, bytes.size - IV_LENGTH)
        return try { String(clear, Charsets.UTF_8) } finally { clear.fill(0) }
    }

    fun write(sealed: String, create: Boolean = false) = synchronized(writeLock) {
        check(create != exists())
        encrypt(file,slot,sealed,create)
    }

    private fun encrypt(file: AtomicFile, context: ByteArray, sealed: String, create: Boolean) {
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key(create))
        cipher.updateAAD(context)
        check(cipher.iv.size == IV_LENGTH)
        val clear = sealed.toByteArray()
        val encrypted = try { cipher.iv + cipher.doFinal(clear) } finally { clear.fill(0) }
        require(encrypted.size <= MAX_SIZE)
        val out = file.startWrite()
        try {
            out.write(encrypted)
            file.finishWrite(out)
        } catch (failure: Exception) {
            file.failWrite(out)
            throw failure
        }
        check(file.readFully().contentEquals(encrypted))
    }

    private companion object {
        val writeLock = Any()
        const val PROVIDER = "AndroidKeyStore"
        const val ALIAS = "chat.cryp.local.v1"
        const val TRANSFORM = "AES/GCM/NoPadding"
        const val IV_LENGTH = 12
        const val MAX_SIZE = 12L * 1024 * 1024
    }
}
