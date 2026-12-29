package app.misyi.hulhup

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.security.PrivateKey

/**
 * Antrean kirim: pesan disimpan di HP (terenkripsi) lalu dikirim begitu ada internet, walau halaman chat atau
 * aplikasinya sudah ditutup. Sama dengan web/lib/outbox.ts.
 */
object Outbox {
    data class Item(val cid: String, val peer: String, val kind: String, val body: JSONObject, val o: JSONObject,
                    val created: Long, val media: String, val up: String, val failed: Boolean, val lid: Int)
    class Sent(val peer: String, val msg: Msg, val scheduled: Boolean)

    var items by mutableStateOf<List<Item>>(emptyList())
        private set
    val sent = MutableSharedFlow<Sent>(extraBufferCapacity = 64)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val loading = Mutex()
    private val sending = Mutex()
    private var user = ""
    private var seq = 0
    private var ticker: Job? = null

    private class Key(val me: String, val priv: PrivateKey, val pub: ByteArray)

    private fun prefs() = Store.app.getSharedPreferences("hulhup", Context.MODE_PRIVATE)

    /** Akun + kunci yang tersimpan di HP (tidak butuh internet). Memuat antrean akun itu bila belum. */
    private suspend fun ready(): Key? {
        val me = Store.me?.username ?: prefs().getString("outbox_user", null) ?: return null
        if (Api.token == null) return null
        val k = withContext(Dispatchers.Default) { E2e.loadLocal(me)?.let { Key(me, E2e.privOf(it.pkcs8), E2e.unb64(it.pub)) } } ?: return null
        loading.withLock {
            if (user != me) {
                val list = ArrayList<Item>()
                for (r in ChatStore.readOut(me)) {
                    val body = withContext(Dispatchers.Default) { try { JSONObject(E2e.open(r.str("env"), k.priv)) } catch (_: Exception) { null } } ?: continue // kunci sudah diganti
                    seq++
                    list.add(Item(r.str("cid"), r.str("peer"), r.str("kind"), body, r.optJSONObject("o") ?: JSONObject(), r.optLong("created"), r.str("media"), r.str("up"), r.optBoolean("failed"), -seq))
                }
                user = me; items = list
            }
        }
        return k
    }

    private suspend fun save(k: Key) {
        val snap = items
        val a = withContext(Dispatchers.Default) {
            snap.map { JSONObject().put("cid", it.cid).put("peer", it.peer).put("kind", it.kind).put("env", E2e.seal(it.body.toString(), k.pub))
                .put("o", it.o).put("created", it.created).put("media", it.media).put("up", it.up).put("failed", it.failed) }
        }
        ChatStore.writeOut(k.me, JSONArray(a))
    }

    /** Pesan antre untuk percakapan [peer], siap digambar. */
    fun pending(peer: String): List<Msg> = if (Store.me != null && user != Store.me?.username) emptyList() else items.filter { it.peer == peer }.map { msg(it) }

    private fun msg(x: Item): Msg {
        val at = x.o.optLong("at")
        return Msg(x.lid, true, x.kind, x.created, if (at > 0) at else x.created, false, 0L, x.o.optBoolean("once"), false, x.o.optLong("lock_until"), 0L,
            x.media, CBody(x.body), true, if (x.failed) "failed" else "sending", { retry(x.lid) }, null)
    }

    suspend fun add(peer: String, kind: String, meta: JSONObject, o: JSONObject, bytes: ByteArray?) {
        val k = ready() ?: throw ApiErr("no_key_me")
        prefs().edit().putString("outbox_user", k.me).apply()
        val cid = E2e.newCid()
        var body = meta; var media = ""
        if (bytes != null) { // dienkripsi sekarang juga, jadi bisa dibuka/diputar walau masih offline
            val x = withContext(Dispatchers.Default) { E2e.encryptMedia(bytes) }
            if (x.data.size > 4 * 1024 * 1024) throw ApiErr("too_big")
            media = "local:$cid"; body = JSONObject(meta.toString()).put("media", media).put("key", x.key)
            ChatStore.putMedia(k.me, media, x.data)
        }
        seq++
        items = items + Item(cid, peer, kind, body, o, System.currentTimeMillis(), media, "", false, -seq)
        save(k)
        schedule()
        flush()
    }

    private fun change(lid: Int, f: (Item) -> Item) { items = items.map { if (it.lid == lid) f(it) else it } }
    fun retry(lid: Int) { scope.launch { val k = ready() ?: return@launch; change(lid) { it.copy(failed = false) }; save(k); flush() } }
    fun drop(lid: Int) {
        scope.launch {
            val k = ready() ?: return@launch
            val x = items.firstOrNull { it.lid == lid } ?: return@launch
            items = items.filter { it.lid != lid }; save(k)
            if (x.media.isNotEmpty()) ChatStore.delMedia(k.me, x.media)
        }
    }
    fun reset() { user = ""; items = emptyList() }

    /** Gagal karena jaringan / server sibuk: tetap antre (ikon jam), dicoba lagi sendiri. */
    private fun retryable(e: Exception) = e !is ApiErr || e.code in listOf("network", "server", "rate_limited", "unauthorized")

    private suspend fun deliver(k: Key, start: Item) {
        var x = start
        var body = x.body
        var data: ByteArray? = null
        var mediaId: String? = null
        if (x.media.isNotEmpty()) {
            data = ChatStore.getMedia(k.me, x.media)
            var up = x.up
            if (up.isEmpty()) {
                val d = data ?: throw ApiErr("not_found")
                up = Api.raw("/chats/media?to=${Chat.enc(x.peer)}", d, "application/octet-stream").str("id")
                change(x.lid) { it.copy(up = up) }; x = x.copy(up = up); save(k)
            }
            mediaId = up; body = JSONObject(body.toString()).put("media", up)
        }
        val o = JSONObject(x.o.toString()); val now = System.currentTimeMillis() // waktu yang sudah lewat selama offline tidak dikirim lagi
        if (o.has("at") && o.optLong("at") <= now + 3000) o.remove("at")
        if (o.has("lock_until") && o.optLong("lock_until") <= now + 3000) o.remove("lock_until")
        val j = Chat.send(x.peer, x.kind, body, x.cid, o, mediaId, k.me)
        val id = j.int("id")
        Chat.rememberOwn(id, body)
        if (mediaId != null) {
            if (data != null) ChatStore.putMedia(k.me, mediaId, data)
            ChatStore.delMedia(k.me, x.media)
        }
        val created = j.optLong("created", now); val at = o.optLong("at")
        val vis = j.optLong("vis", if (at > 0) at else created)
        val once = o.optBoolean("once"); val lock = o.optLong("lock_until"); val expires = j.optLong("expires")
        if (at == 0L && x.kind != "react") {
            val env = withContext(Dispatchers.Default) { E2e.seal(body.toString(), k.pub) }
            ChatStore.remember(k.me, x.peer, listOf(JSONObject().put("id", id).put("mine", true).put("kind", x.kind).put("created", created).put("vis", vis)
                .put("once", once).put("expires", expires).put("lock_until", lock).put("media", mediaId ?: "").put("env", env)))
        }
        items = items.filter { it.lid != x.lid }; save(k)
        sent.emit(Sent(x.peer, Msg(id, true, x.kind, created, vis, false, 0L, once, false, lock, expires, mediaId ?: "", CBody(body), true), at > 0))
    }

    /** Kirim yang antre, berurutan. Selesai (true) bila tidak ada lagi yang menunggu internet. */
    suspend fun run(): Boolean = sending.withLock {
        val k = ready() ?: return@withLock false
        while (true) {
            val x = items.firstOrNull { !it.failed } ?: break
            try { deliver(k, x) }
            catch (e: Exception) {
                if (retryable(e)) break // urutan dijaga: yang berikutnya menunggu
                change(x.lid) { it.copy(failed = true) }; save(k)
                toast(Chat.cerr(e), true)
            }
        }
        items.none { !it.failed }
    }

    fun flush() {
        scope.launch {
            try { if (Store.online) run() } catch (_: Exception) {}
            if (ticker?.isActive != true && items.any { !it.failed }) ticker = scope.launch {
                while (items.any { !it.failed }) { delay(6000); try { run() } catch (_: Exception) {} }
            }
        }
    }

    /** Cadangan bila aplikasi ditutup sebelum terkirim: Android menjalankan ini begitu ada internet. */
    private fun schedule() {
        try {
            WorkManager.getInstance(Store.app).enqueueUniqueWork("hulhup-outbox", ExistingWorkPolicy.APPEND_OR_REPLACE,
                OneTimeWorkRequestBuilder<OutboxWorker>().setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build())
        } catch (_: Exception) {}
    }
}

class OutboxWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
    override suspend fun doWork(): Result = withContext(Dispatchers.Main) {
        try {
            Store.background(applicationContext)
            if (Outbox.run() || runAttemptCount > 20) Result.success() else Result.retry()
        } catch (_: Exception) { Result.retry() }
    }
}
