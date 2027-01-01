package app.misyi.hulhup

import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import androidx.lifecycle.repeatOnLifecycle
import org.json.JSONObject
import java.net.URLEncoder
import java.security.PrivateKey
import java.util.concurrent.ConcurrentHashMap

/** Isi pesan setelah didekripsi (docs/chat-e2e.md §1). */
class CBody(val j: JSONObject) {
    val t: String = j.optString("t")
    val text: String = j.optString("text")
    val media: String = j.optString("media")
    val key: String = j.optString("key")
    val mime: String = j.optString("mime")
    val name: String = j.optString("name")
    val secs: Int = j.optInt("secs")
    val w: Int = j.optInt("w")
    val h: Int = j.optInt("h")
    val target: Int = j.optInt("target")
    val emoji: String = j.optString("emoji")
    val reply: JSONObject? = j.optJSONObject("reply")
    val wave: List<Int> = j.optJSONArray("wave")?.let { a -> (0 until a.length()).map { a.optInt(it) } } ?: emptyList()
}

data class Msg(
    val id: Int, val mine: Boolean, val kind: String, val created: Long, val vis: Long, val gone: Boolean, val goneAt: Long,
    val once: Boolean, val opened: Boolean, val lockUntil: Long, val expires: Long, val media: String, val body: CBody?, val hasEnv: Boolean,
    /** "" = tersimpan di server, "sending" / "failed" = pesan lokal yang belum terkirim. */
    val st: String = "", val retry: (() -> Unit)? = null, val prev: Bitmap? = null)

class Peer(val username: String, val name: String, val avatar: String?, val verified: Boolean, val online: Boolean) {
    companion object {
        fun of(j: JSONObject?): Peer = if (j == null) Peer("", "", null, false, false) else Peer(j.str("username"), j.str("name", j.str("username")), j.strN("avatar"), j.bool("verified"), j.bool("online"))
    }
}

/** Status kunci akun + semua panggilan jaringan/kripto Pesan. UI ada di ChatUi.kt dan berkas Chat*.kt lain. */
object Chat {
    /** loading | none | locked | ready | error */
    var st by mutableStateOf("loading")
    var pub by mutableStateOf("")
    var ver by mutableIntStateOf(1)
    var err by mutableStateOf("")
    private var wrapped = ""
    var priv: PrivateKey? = null
    private var user = ""
    private val pubKeys = HashMap<String, Triple<ByteArray, Int, Long>>()
    private val decoded = ConcurrentHashMap<Int, Pair<String, CBody?>>()
    private val knownOwn = ConcurrentHashMap<Int, CBody>()
    private val raw = LinkedHashMap<String, ByteArray>()
    private val bmps = LinkedHashMap<String, Bitmap>()

    fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    fun cerr(e: Throwable): String {
        val c = (e as? ApiErr)?.code ?: ""
        val k = "chat_e_$c"
        return if (c.isNotEmpty() && Strings.S.containsKey(k)) Store.t(k) else Store.err(e)
    }

    /** Logout / sesi habis: hapus kunci lokal dan semua cache. */
    fun wipe() {
        user = ""; st = "loading"; pub = ""; wrapped = ""; priv = null; err = ""
        pubKeys.clear(); decoded.clear(); knownOwn.clear()
        synchronized(raw) { raw.clear() }
        synchronized(bmps) { bmps.clear() }
        Outbox.reset()
        E2e.wipeLocal()
    }

    // ── kunci akun ──
    suspend fun loadKey(force: Boolean = false) {
        val me = Store.me?.username ?: return
        if (!force && user == me && st != "loading" && st != "error") return
        user = me
        if (st != "ready") st = "loading"
        try {
            val j = Api.req("GET", "/chat/key")
            if (!j.bool("has")) { st = "none"; return }
            val p = j.str("pub"); val v = j.int("ver", 1)
            pub = p; ver = v; wrapped = j.str("wrapped")
            val l = withContext(Dispatchers.Default) { E2e.loadLocal(me) }
            if (l != null && l.pub == p && l.ver == v) {
                priv = withContext(Dispatchers.Default) { E2e.privOf(l.pkcs8) }
                st = "ready"
            } else { priv = null; st = "locked" }
        } catch (e: Exception) { err = Store.err(e); st = "error" }
    }

    private suspend fun keep(pkcs8: ByteArray, p: String, v: Int, w: String) {
        val me = Store.me?.username ?: throw ApiErr("unauthorized")
        val k = withContext(Dispatchers.Default) { E2e.saveLocal(me, p, v, pkcs8); E2e.privOf(pkcs8) }
        pubKeys.remove(me)
        priv = k; pub = p; ver = v; wrapped = w; user = me; st = "ready"
    }

    /** Buat kunci akun baru: PUT (pertama kali) atau reset (lupa kata sandi). PBKDF2 jalan di thread latar. */
    suspend fun makeKey(pass: String, reset: Boolean) {
        if (pass.length < E2e.MIN_PASS) throw ApiErr("pw_short")
        val made = withContext(Dispatchers.Default) { val a = E2e.genAccount(); Pair(a, E2e.wrap(a.pkcs8, pass)) }
        val acc = made.first; val w = made.second
        val pb = E2e.b64(acc.pub)
        val body = JSONObject().put("pub", pb).put("wrapped", w)
        try {
            val j = Api.req(if (reset) "POST" else "PUT", if (reset) "/chat/key/reset" else "/chat/key", body)
            keep(acc.pkcs8, pb, j.int("ver", 1), w)
            if (reset) Store.me?.username?.let { ChatStore.forgetAll(it) }
        } catch (e: ApiErr) {
            if (e.code == "exists") loadKey(true)
            throw e
        }
    }

    suspend fun unlock(pass: String) {
        val w = wrapped
        if (w.isEmpty() || pub.isEmpty()) { loadKey(true); throw ApiErr("pw_wrong") }
        val pk = withContext(Dispatchers.Default) { E2e.unwrap(w, pass) } ?: throw ApiErr("pw_wrong")
        val ok = withContext(Dispatchers.Default) {
            try { val pr = E2e.privOf(pk); E2e.open(E2e.seal("t", E2e.unb64(pub)), pr) == "t" } catch (_: Exception) { false }
        }
        if (!ok) throw ApiErr("key_mismatch")
        keep(pk, pub, ver, w)
    }

    suspend fun changePass(old: String, next: String) {
        if (next.length < E2e.MIN_PASS) throw ApiErr("pw_short")
        val j = Api.req("GET", "/chat/key")
        if (!j.bool("has")) throw ApiErr("no_key_me")
        val pk = withContext(Dispatchers.Default) { E2e.unwrap(j.str("wrapped"), old) } ?: throw ApiErr("pw_wrong")
        val w = withContext(Dispatchers.Default) { E2e.wrap(pk, next) }
        Api.req("POST", "/chat/key/change", JSONObject().put("wrapped", w))
        wrapped = w
    }

    // ── kunci publik & kirim ──
    suspend fun pubOf(username: String, force: Boolean = false): Pair<ByteArray, Int> {
        val c = pubKeys[username]
        if (c != null && !force && System.currentTimeMillis() - c.third < 60000) return Pair(c.first, c.second)
        val j = Api.req("GET", "/chat/keys/" + enc(username))
        val pb = E2e.unb64(j.str("pub")); val v = j.int("ver", 1)
        pubKeys[username] = Triple(pb, v, System.currentTimeMillis())
        return Pair(pb, v)
    }

    /** Kirim satu pesan: dua envelope (milikku + lawan). [o] = opsi (once, lock_until, at, ttl). */
    suspend fun send(to: String, kind: String, body: JSONObject, cid: String, o: JSONObject? = null, media: String? = null, from: String? = null): JSONObject {
        val me = from ?: Store.me?.username ?: throw ApiErr("unauthorized")
        val plain = body.toString()
        for (i in 0..1) {
            val a = pubOf(me, i > 0); val b = pubOf(to, i > 0)
            val envs = withContext(Dispatchers.Default) { JSONObject().put("me", E2e.seal(plain, a.first)).put("peer", E2e.seal(plain, b.first)) }
            val req = JSONObject().put("cid", cid).put("kind", kind).put("envs", envs).put("kv", JSONObject().put("me", a.second).put("peer", b.second))
            if (media != null) req.put("media", media)
            if (o != null) for (k in o.keys()) req.put(k, o.get(k))
            try { return Api.req("POST", "/chats/${enc(to)}/messages", req) }
            catch (e: ApiErr) { if (!(e.code == "stale_keys" && i == 0)) throw e }
        }
        throw ApiErr("server")
    }
    fun rememberOwn(id: Int, b: JSONObject) { knownOwn[id] = CBody(b) }

    // ── media terenkripsi ──
    suspend fun uploadMedia(to: String, bytes: ByteArray): Pair<String, String> {
        val e = withContext(Dispatchers.Default) { E2e.encryptMedia(bytes) }
        if (e.data.size > 4 * 1024 * 1024) throw ApiErr("too_big")
        val j = Api.raw("/chats/media?to=${enc(to)}", e.data, "application/octet-stream")
        return Pair(j.str("id"), e.key)
    }
    suspend fun mediaBytes(id: String, key: String, cache: Boolean = true): ByteArray {
        if (cache) synchronized(raw) { raw[id] }?.let { return it }
        val me = Store.me?.username
        val kept = if (cache && me != null) ChatStore.getMedia(me, id) else null
        val cipher = kept ?: Api.bytes("/chats/media/" + enc(id)) ?: throw ApiErr("not_found")
        val plain = withContext(Dispatchers.Default) { E2e.decryptMedia(cipher, key) }
        if (kept == null && cache && me != null) try { ChatStore.putMedia(me, id, cipher) } catch (_: Exception) {}
        if (cache) synchronized(raw) { raw[id] = plain; while (raw.size > 12) raw.remove(raw.keys.first()) }
        return plain
    }
    /** Video chat dibuka jadi berkas sementara di cache (dipakai pemutar). */
    suspend fun videoFile(id: String, key: String, cache: Boolean): java.io.File {
        val f = java.io.File(Store.app.cacheDir, "chatv_" + id.filter { it.isLetterOrDigit() || it == '-' || it == '_' } + ".mp4")
        if (cache && f.exists() && f.length() > 0) return f
        val data = mediaBytes(id, key, cache)
        withContext(Dispatchers.IO) { f.writeBytes(data) }
        return f
    }
    suspend fun bitmap(id: String, key: String): Bitmap? {
        synchronized(bmps) { bmps[id] }?.let { return it }
        val b = mediaBytes(id, key)
        val bm = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(b, 0, b.size) } ?: return null
        synchronized(bmps) { bmps[id] = bm; while (bmps.size > 24) bmps.remove(bmps.keys.first()) }
        return bm
    }

    // ── riwayat di HP ──
    private val saving = kotlinx.coroutines.sync.Mutex()
    private val saveScope = CoroutineScope(kotlinx.coroutines.SupervisorJob() + Dispatchers.IO)
    /** Simpan di HP, baru lapor ke server bahwa salinannya aman (server boleh memangkas selain 5 terakhir). */
    fun archive(user: String, items: List<JSONObject>) {
        val me = Store.me?.username ?: return
        if (items.isEmpty()) return
        saveScope.launch {
            saving.withLock {
                try {
                    val done = ArrayList<Int>()
                    for (x in ChatStore.remember(me, user, items)) {
                        if (x.bool("ak") || !(x.str("env").isNotEmpty() || x.bool("gone") || (x.bool("once") && x.bool("opened")))) continue
                        val m = x.str("media")
                        if (m.isNotEmpty() && !x.bool("gone") && !x.bool("once")) {
                            try { if (ChatStore.getMedia(me, m) == null) ChatStore.putMedia(me, m, Api.bytes("/chats/media/" + enc(m)) ?: continue) }
                            catch (_: Exception) { continue } // belum tersimpan: jangan dilapor
                        }
                        done.add(x.int("id"))
                    }
                    for (part in done.chunked(200)) {
                        Api.req("POST", "/chats/${enc(user)}/saved", JSONObject().put("ids", org.json.JSONArray(part)))
                        ChatStore.markAcked(me, user, part)
                    }
                } catch (_: Exception) {} // dicoba lagi pada sinkron berikutnya
            }
        }
    }

    // ── membangun model pesan ──
    private fun decode(env: String, id: Int): CBody? {
        val p = priv ?: return null
        if (env.isEmpty()) return null
        val c = decoded[id]
        if (c != null && c.first == env) return c.second
        val b = try { val o = JSONObject(E2e.open(env, p)); if (o.optString("t").isEmpty()) null else CBody(o) } catch (_: Exception) { null }
        decoded[id] = Pair(env, b)
        return b
    }
    fun open1(env: String, id: Int): CBody? = decode(env, id)

    private fun mk(j: JSONObject): Msg {
        val id = j.int("id"); val env = j.str("env"); val mine = j.bool("mine"); val gone = j.bool("gone")
        var body: CBody? = null
        if (!gone) body = decode(env, id) ?: (if (mine) knownOwn[id] else null)
        val created = j.optLong("created")
        return Msg(id, mine, j.str("kind", "text"), created, j.optLong("vis", created), gone, j.optLong("gone_at"), j.bool("once"), j.bool("opened"),
            j.optLong("lock_until"), j.optLong("expires"), j.str("media"), body, env.isNotEmpty())
    }
    suspend fun mkMsgs(a: List<JSONObject>): List<Msg> = withContext(Dispatchers.Default) { a.map { mk(it) } }

    fun snippet(b: CBody?): String {
        if (b == null) return ""
        return when (b.t) {
            "text" -> b.text
            "image" -> Store.t("chat_p_photo")
            "video" -> Store.t("chat_p_video")
            "audio" -> Store.t("chat_p_audio")
            "voice" -> Store.t("chat_p_voice").replace("{d}", mmss(b.secs))
            else -> b.emoji
        }
    }

    /** Status centang per pesan milikku: vis <= peer_delivered → 2 (sampai), vis <= peer_read → 3 (dibaca), selain itu 1. */
    fun tickOf(vis: Long, delivered: Long, read: Long): Int = if (read > 0 && vis <= read) 3 else if (delivered > 0 && vis <= delivered) 2 else 1

    private val presenceScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
    private var beat: kotlinx.coroutines.Job? = null
    private suspend fun ping(away: Boolean) { try { if (Api.token != null) Api.req("POST", "/chats/ping", JSONObject().apply { if (away) put("away", true) }) } catch (_: Exception) {} }
    /** Status online mengikuti app yang benar-benar terbuka: dipanggil dari MainActivity onStart/onStop. */
    fun presence(open: Boolean) {
        beat?.cancel()
        beat = presenceScope.launch { if (open) while (true) { ping(false); kotlinx.coroutines.delay(20000) } else ping(true) }
    }
}

/** Jam "21.47". */
fun chatHm(ms: Long): String = java.text.SimpleDateFormat("HH.mm", java.util.Locale.US).format(java.util.Date(ms))

/** Waktu singkat di daftar chat: hari ini = jam, kemarin = "Kemarin", selain itu tanggal. */
fun chatShort(ms: Long): String {
    if (ms <= 0) return ""
    val d0 = java.util.Calendar.getInstance(); d0.set(java.util.Calendar.HOUR_OF_DAY, 0); d0.set(java.util.Calendar.MINUTE, 0); d0.set(java.util.Calendar.SECOND, 0); d0.set(java.util.Calendar.MILLISECOND, 0)
    val t0 = d0.timeInMillis
    if (ms >= t0) return chatHm(ms)
    if (ms >= t0 - 86400000L) return Store.t("chat_yesterday")
    return java.text.SimpleDateFormat("d MMM", if (Store.lang == "en") java.util.Locale.US else java.util.Locale("id", "ID")).format(java.util.Date(ms))
}

/** Pemisah tanggal di layar chat: "Hari ini 21.47". */
fun chatDaySep(ms: Long): String {
    val d0 = java.util.Calendar.getInstance(); d0.set(java.util.Calendar.HOUR_OF_DAY, 0); d0.set(java.util.Calendar.MINUTE, 0); d0.set(java.util.Calendar.SECOND, 0); d0.set(java.util.Calendar.MILLISECOND, 0)
    val t0 = d0.timeInMillis
    return if (ms >= t0) Store.t("chat_today") + " " + chatHm(ms)
    else if (ms >= t0 - 86400000L) Store.t("chat_yesterday") + " " + chatHm(ms)
    else {
        val thisYear = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR) == java.util.Calendar.getInstance().apply { timeInMillis = ms }.get(java.util.Calendar.YEAR)
        java.text.SimpleDateFormat(if (thisYear) "EEEE, d MMMM" else "EEEE, d MMMM yyyy", if (Store.lang == "en") java.util.Locale.US else java.util.Locale("id", "ID")).format(java.util.Date(ms)) + " " + chatHm(ms)
    }
}
fun sameDay(a: Long, b: Long): Boolean {
    val x = java.util.Calendar.getInstance(); x.timeInMillis = a
    val y = java.util.Calendar.getInstance(); y.timeInMillis = b
    return x.get(java.util.Calendar.YEAR) == y.get(java.util.Calendar.YEAR) && x.get(java.util.Calendar.DAY_OF_YEAR) == y.get(java.util.Calendar.DAY_OF_YEAR)
}

@Composable fun rememberNow(ms: Long): Long {
    var n by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(ms) { while (true) { delay(ms); n = System.currentTimeMillis() } }
    return n
}

fun ctxActivity(c: android.content.Context): android.app.Activity? {
    var x: android.content.Context = c
    while (x is android.content.ContextWrapper) {
        if (x is android.app.Activity) return x
        x = x.baseContext
    }
    return null
}

/** Jalankan [block] hanya selama aplikasi tampil (RESUMED); berhenti saat ke latar. */
suspend fun whileResumed(a: android.app.Activity?, block: suspend CoroutineScope.() -> Unit) {
    val lo = a as? androidx.lifecycle.LifecycleOwner
    if (lo == null) { coroutineScope { block(this) }; return }
    lo.lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.RESUMED, block)
}
