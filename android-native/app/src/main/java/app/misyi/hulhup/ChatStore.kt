package app.misyi.hulhup

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Riwayat chat di HP. Server hanya mencadangkan 5 pesan terakhir, jadi salinan di sini yang lengkap.
 * Yang disimpan tetap terenkripsi (envelope + ciphertext media). Sama dengan web/lib/chatstore.ts.
 */
object ChatStore {
    private var root: File? = null
    private val lock = Mutex()
    fun init(c: Context) { root = File(c.filesDir, "chat") }

    private fun safe(s: String) = s.replace(Regex("[^A-Za-z0-9_.-]"), "_").ifEmpty { "_" }.let { if (it == "." || it == "..") "_" else it }
    private fun userDir(me: String) = File(root ?: throw ApiErr("server"), safe(me))
    private fun thread(me: String, peer: String) = File(userDir(me), "t_" + safe(peer) + ".json")
    private fun media(me: String, id: String) = File(File(userDir(me), "media"), safe(id))

    private fun read(me: String, peer: String): JSONObject = try { JSONObject(thread(me, peer).readText()) } catch (_: Exception) { JSONObject() }
    /** Tulis lewat berkas sementara supaya riwayat tidak rusak kalau app ditutup di tengah jalan. */
    private fun write(f: File, b: ByteArray) {
        f.parentFile?.mkdirs()
        val t = File(f.path + ".tmp"); t.writeBytes(b)
        if (!t.renameTo(f)) { f.writeBytes(b); t.delete() }
    }
    private fun save(me: String, peer: String, o: JSONObject) = write(thread(me, peer), o.toString().toByteArray())
    private fun items(o: JSONObject): JSONObject = o.optJSONObject("items") ?: JSONObject().also { o.put("items", it) }
    private fun dropMedia(me: String, x: JSONObject?) { val m = x?.str("media") ?: ""; if (m.isNotEmpty()) media(me, m).delete() }

    private suspend fun <T> io(f: () -> T): T = withContext(Dispatchers.IO) { lock.withLock { f() } }

    /** Semua pesan tersimpan, terlama dulu. Yang sudah kedaluwarsa langsung dibuang. */
    suspend fun history(me: String, peer: String): List<JSONObject> = io {
        val o = read(me, peer); val all = items(o); val now = System.currentTimeMillis()
        val dead = all.keys().asSequence().filter { k -> val x = all.getJSONObject(k); !x.bool("gone") && x.optLong("expires") in 1L..now }.toList()
        if (dead.isNotEmpty()) { for (k in dead) { dropMedia(me, all.optJSONObject(k)); all.remove(k) }; save(me, peer, o) }
        all.keys().asSequence().map { all.getJSONObject(it) }.toList().sortedWith(compareBy<JSONObject>({ it.optLong("vis") }, { it.int("id") }))
    }

    /** Gabungkan pesan dari server; mengembalikan salinan yang kini tersimpan. */
    suspend fun remember(me: String, peer: String, list: List<JSONObject>): List<JSONObject> = io {
        if (list.isEmpty()) return@io emptyList<JSONObject>()
        val o = read(me, peer); val all = items(o)
        val out = list.map { j ->
            val k = j.int("id").toString(); val old = all.optJSONObject(k)
            val x = JSONObject(j.toString())
            if (x.optLong("vis") == 0L) x.put("vis", x.optLong("created"))
            if (old?.bool("ak") == true) x.put("ak", true)
            if (x.bool("gone")) { x.remove("env"); dropMedia(me, old) }
            else if (x.str("env").isEmpty() && !old?.str("env").isNullOrEmpty()) x.put("env", old!!.str("env"))
            all.put(k, x); x
        }
        save(me, peer, o); out
    }

    suspend fun markAcked(me: String, peer: String, ids: List<Int>) = io {
        val o = read(me, peer); val all = items(o)
        for (id in ids) all.optJSONObject(id.toString())?.put("ak", true)
        save(me, peer, o)
    }

    suspend fun since(me: String, peer: String): Long = io { read(me, peer).optLong("since") }
    suspend fun setSince(me: String, peer: String, t: Long) = io { val o = read(me, peer); o.put("since", t); save(me, peer, o) }

    suspend fun forget(me: String, peer: String, ids: List<Int>) = io {
        val o = read(me, peer); val all = items(o)
        for (id in ids) { dropMedia(me, all.optJSONObject(id.toString())); all.remove(id.toString()) }
        save(me, peer, o)
    }
    suspend fun forgetPeer(me: String, peer: String) = io {
        val all = items(read(me, peer))
        for (k in all.keys()) dropMedia(me, all.optJSONObject(k))
        thread(me, peer).delete(); Unit
    }
    suspend fun forgetAll(me: String) = io { userDir(me).deleteRecursively(); Unit }

    suspend fun readOut(me: String): List<JSONObject> = io { try { JSONArray(File(userDir(me), "outbox.json").readText()).objects() } catch (_: Exception) { emptyList() } }
    suspend fun writeOut(me: String, a: JSONArray) = io { write(File(userDir(me), "outbox.json"), a.toString().toByteArray()) }
    suspend fun delMedia(me: String, id: String) = io { media(me, id).delete(); Unit }

    suspend fun getMedia(me: String, id: String): ByteArray? = io { media(me, id).let { if (it.isFile) it.readBytes() else null } }
    suspend fun putMedia(me: String, id: String, data: ByteArray) = io { write(media(me, id), data) }
}
