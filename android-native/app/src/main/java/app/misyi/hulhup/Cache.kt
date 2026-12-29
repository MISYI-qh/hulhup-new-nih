package app.misyi.hulhup

import android.content.Context
import org.json.JSONObject
import java.io.File
import kotlinx.coroutines.launch
import java.security.MessageDigest

/** Cache GET generik: respons JSON sukses terakhir disimpan per akun; dipakai bila jaringan gagal. */
object ApiCache {
    private var dir: File? = null
    private const val MAX_TOTAL = 12L * 1024 * 1024
    private const val MAX_ONE = 600 * 1024
    private var lastInfo = 0L
    private val skip = listOf("/login", "/register", "/logout", "/auth", "/otp", "/random", "/taps", "/health", "/me/password", "/me/reminders")

    fun init(c: Context) { dir = File(c.filesDir, "gcache").apply { mkdirs() } }

    fun ok(p: String): Boolean = skip.none { p.startsWith(it) } && !p.contains("otp") && !thread.containsMatchIn(p)
    // isi chat tidak di-cache: salinan lama bisa menghapus riwayat di HP yang lebih baru
    private val thread = Regex("^/chats/[^/]+/messages")

    private fun name(p: String, token: String?): String {
        val acc = if (token == null) "anon" else token
        val h = MessageDigest.getInstance("SHA-1").digest("$acc|$p".toByteArray())
        return h.joinToString("") { "%02x".format(it) }
    }

    fun put(p: String, token: String?, j: JSONObject) {
        val d = dir ?: return
        try {
            val s = j.toString(); if (s.length > MAX_ONE) return
            synchronized(this) {
                File(d, name(p, token)).writeText(s)
                val fs = d.listFiles()?.sortedBy { it.lastModified() } ?: return
                var total = fs.sumOf { it.length() }
                for (f in fs) { if (total <= MAX_TOTAL) break; total -= f.length(); f.delete() }
            }
        } catch (_: Exception) {}
    }

    fun get(p: String, token: String?): JSONObject? {
        val d = dir ?: return null
        return try { File(d, name(p, token)).takeIf { it.exists() }?.readText()?.let { JSONObject(it) } } catch (_: Exception) { null }
    }

    fun clear() { try { dir?.listFiles()?.forEach { it.delete() } } catch (_: Exception) {} }

    fun del(p: String, token: String?) { try { dir?.let { File(it, name(p, token)).delete() } } catch (_: Exception) {} }

    /** Buang dari semua salinan post yang sudah tidak disimpan. */
    fun scrub(ids: Set<Int>) {
        synchronized(this) { dir?.listFiles()?.forEach { f -> try { f.writeText(Gate.strip(JSONObject(f.readText())) { id, _ -> id in ids }.toString()) } catch (_: Exception) { f.delete() } } }
    }

    /** Satu info offline saja (bukan toast berulang). */
    fun info() {
        val n = System.currentTimeMillis(); if (n - lastInfo < 60_000) return; lastInfo = n
        Store.scope.launch { Store.banner?.invoke(Store.t("offline_info")) }
    }
}
