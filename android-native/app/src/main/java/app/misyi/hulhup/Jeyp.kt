package app.misyi.hulhup

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.Icons
import androidx.compose.material3.Icon
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Image
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Login
import androidx.compose.material.icons.rounded.Search
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun jeypDate(ms: Long): String = try { SimpleDateFormat("d MMM yyyy · HH.mm", Locale(if (Store.lang == "en") "en" else "id")).format(Date(ms)) } catch (_: Exception) { "" }

class JeypItem(j: org.json.JSONObject) {
    val id = j.optInt("id"); val title = j.optString("title"); val secs = j.optInt("secs"); val created = j.optLong("created"); val owner = j.optString("owner"); val name = j.optString("name"); val mine = j.optBoolean("mine"); val album = j.optBoolean("album"); val cover = j.optBoolean("cover"); var saved by mutableStateOf(j.optBoolean("saved"))
    var liked by mutableStateOf(j.optBoolean("liked")); var likes by mutableIntStateOf(j.optInt("likes")); var comments by mutableIntStateOf(j.optInt("comments"))
    var uses by mutableIntStateOf(j.optInt("uses")); var plays by mutableIntStateOf(j.optInt("plays"))
    val fullSecs = j.optInt("full_secs", secs); val from = j.optInt("from", 0); val to = j.optInt("to", 0)
    init { Clips.set("/jeyp/$id/file", j) }
}

/** Salinan offline audio Jeyp: yang diputar (maks 40, tertua dibuang) dan yang disimpan (tidak dibuang). */
object JeypOff {
    private val sp get() = Store.app.getSharedPreferences("hulhup", android.content.Context.MODE_PRIVATE)
    private fun pins(): Set<String> = try { sp.getStringSet("jy_pin", emptySet()) ?: emptySet() } catch (_: Exception) { emptySet() }
    fun keep(id: Int, b: ByteArray) {
        try {
            if (!Offline.has("jy$id.audio")) Offline.save("jy$id.audio", b)
            val pin = pins()
            val old = Offline.files("jy").filter { it.name.removePrefix("jy").removeSuffix(".audio") !in pin }.sortedBy { it.lastModified() }
            val all = Offline.files("jy").size
            if (all > 40) old.take(all - 40).forEach { it.delete() }
        } catch (_: Exception) {}
    }
    suspend fun pin(id: Int, on: Boolean) {
        try {
            val n = pins().toMutableSet()
            if (on) { n.add("$id"); if (!Offline.has("jy$id.audio")) { val b = Api.bytes("/jeyp/$id/file"); if (b != null) Offline.save("jy$id.audio", b) } } else n.remove("$id")
            sp.edit().putStringSet("jy_pin", n).apply()
        } catch (_: Exception) {}
    }
}

/** Hitung putar Jeyp; yang gagal karena jaringan diantre (id -> jumlah) dan dikirim ulang nanti. */
object JeypCount {
    private val sp get() = Store.app.getSharedPreferences("hulhup", android.content.Context.MODE_PRIVATE)
    private var busy = false
    private fun load(): org.json.JSONObject = try { org.json.JSONObject(sp.getString("jeyp_pend", "{}") ?: "{}") } catch (_: Exception) { org.json.JSONObject() }
    private fun save(o: org.json.JSONObject) { try { sp.edit().putString("jeyp_pend", o.toString()).apply() } catch (_: Exception) {} }
    fun hit(a: JeypItem?, id: Int) {
        if (a != null) a.plays = a.plays + 1
        synchronized(this) { val o = load(); o.put("$id", o.optInt("$id") + 1); save(o) }
        flush(a)
    }
    fun flush(a: JeypItem? = null) {
        if (Store.me == null || busy) return
        busy = true
        Store.scope.launch {
            try {
                val ids = synchronized(this@JeypCount) { val o = load(); o.keys().asSequence().toList() }
                for (k in ids) {
                    val n = synchronized(this@JeypCount) { load().optInt(k) }.coerceAtMost(50)
                    if (n <= 0) { synchronized(this@JeypCount) { val o = load(); o.remove(k); save(o) }; continue }
                    var drop = false
                    try {
                        val j = Api.req("POST", "/jeyp/$k/play", org.json.JSONObject().put("n", n))
                        if (a != null && "${a.id}" == k && j.has("plays")) a.plays = j.optInt("plays")
                        drop = true
                    } catch (e: ApiErr) { if (e.code == "network") break else drop = true }
                    if (drop) synchronized(this@JeypCount) { val o = load(); val r = o.optInt(k) - n; if (r <= 0) o.remove(k) else o.put(k, r); save(o) }
                }
            } finally { busy = false }
        }
    }
}

suspend fun likeJeyp(a: JeypItem) {
    val s = Store
    if (s.me == null) { go("/login"); return }
    val l0 = a.liked; val n0 = a.likes
    a.liked = !l0; a.likes = (n0 + if (l0) -1 else 1).coerceAtLeast(0)
    try { val j = Api.req(if (l0) "DELETE" else "POST", "/jeyp/${a.id}/like"); a.liked = j.optBoolean("liked"); a.likes = j.optInt("likes") }
    catch (e: Exception) { a.liked = l0; a.likes = n0; toast(s.err(e), true) }
}

/** Sheet komentar sebuah Jeyp: tampilan dan fitur sama dengan komentar post (balas berutas, sorot, sematkan oleh pemilik Jeyp, hapus, ddouq). Tamu boleh membaca, menulis perlu login. */
@Composable fun JeypComments(a: JeypItem, header: (@Composable () -> Unit)? = null, footer: (@Composable () -> Unit)? = null) {
    val s = Store; val sc = rememberCoroutineScope()
    val list = remember { mutableStateListOf<org.json.JSONObject>() }
    val openT = remember { mutableStateListOf<Int>() }
    var tick by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var text by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    var replyTo by remember { mutableStateOf<org.json.JSONObject?>(null) }; var autoTag by remember { mutableStateOf("") }
    val fastUntil = remember { longArrayOf(0L) } // setelah menyebut @ddouq: cek balasan lebih sering
    suspend fun load() {
        try {
            val items = (Api.req("GET", "/jeyp/${a.id}/comments").optJSONArray("items") ?: org.json.JSONArray()).objects()
            list.clear(); list.addAll(items); a.comments = list.size
        } catch (_: Exception) {}
        loading = false
    }
    LaunchedEffect(Unit) { load() }
    // Selagi ddouq bekerja (ada komentar ber-ph) atau 25 dtk setelah menyebutnya: segarkan tiap 700 ms; selain itu tidak memeriksa.
    LaunchedEffect(Unit) {
        while (true) {
            kotlinx.coroutines.delay(700)
            if (loading || busy || !(fastUntil[0] > System.currentTimeMillis() || list.any { it.optString("ph").isNotEmpty() })) continue
            load()
        }
    }
    suspend fun send() {
        if (s.me == null) { go("/login"); return }
        val b = text.trim(); if (b.isEmpty() || busy) return
        if (b == autoTag.trim()) return
        busy = true
        try {
            Api.req("POST", "/jeyp/${a.id}/comments", org.json.JSONObject().put("text", b).put("parent", replyTo?.optInt("id") ?: org.json.JSONObject.NULL))
            if (b.contains("@ddouq", true)) fastUntil[0] = System.currentTimeMillis() + 25000
            text = ""; replyTo = null; autoTag = ""; load()
        } catch (e: Exception) { toast(s.err(e), true) }
        busy = false
    }
    /** Balas: komentar yang dibalas otomatis di-tag di awal tulisan. */
    fun reply(c: org.json.JSONObject) {
        val tag = "@${c.optString("username")} "
        val body = if (text.startsWith(autoTag)) text.substring(autoTag.length) else text
        autoTag = tag; text = "$tag$body"; replyTo = c
    }
    suspend fun del(c: org.json.JSONObject) {
        if (!confirm(s.t("delete"), s.t("delete_cmt_q"), s.t("delete"), danger = true)) return
        try {
            Api.req("DELETE", "/jeyp/comments/${c.optInt("id")}"); load()
            if (replyTo != null && list.none { it.optInt("id") == replyTo!!.optInt("id") }) replyTo = null
        } catch (e: Exception) { toast(s.err(e), true) }
    }
    suspend fun pin(c: org.json.JSONObject) {
        try {
            val j = Api.req("POST", "/jeyp/comments/${c.optInt("id")}/pin")
            list.forEach { it.put("pinned", false) }; c.put("pinned", j.optBoolean("pinned")); tick++
            toast(s.t(if (c.optBoolean("pinned")) "pinned" else "unpin"))
        } catch (e: Exception) { toast(s.err(e), true) }
    }
    suspend fun like(c: org.json.JSONObject) {
        if (s.me == null) { toast(s.t("need_login")); return }
        try { val j = Api.req("POST", "/jeyp/comments/${c.optInt("id")}/like"); c.put("liked", j.opt("liked")); c.put("likes", j.opt("likes")); tick++ } catch (e: Exception) { toast(s.err(e), true) }
    }
    Column((if (header != null) Modifier.fillMaxSize() else Modifier.fillMaxWidth().heightIn(max = 560.dp)).imePadding().padding(20.dp, 8.dp, 20.dp, 16.dp)) {
        if (header == null) HText(s.t("jeyp_cmt"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 10.dp))
        LazyColumn(Modifier.weight(1f, fill = header != null)) {
            if (header != null) item(key = "card") { Column(Modifier.padding(bottom = 10.dp)) { header(); HText(s.t("jeyp_cmt"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(top = 18.dp)) } }
            if (!loading && list.isEmpty()) item { Box(Modifier.fillMaxWidth().padding(vertical = 30.dp), contentAlignment = Alignment.Center) { HText(s.t("jeyp_cmt_empty"), 14.5f, color = sub()) } }
            itemsIndexed(flatThread(list, openT, null), key = { _, e -> e.first.optInt("id") }) { _, e ->
                val c = e.first
                if (c.has("more")) { Tap(Modifier.padding(start = (16 + e.second * 16).dp, bottom = 14.dp), onTap = { openT.add(c.optInt("top")) }) { HText(s.t("more_replies").replace("{n}", c.optInt("more").toString()), 13.5f, FontWeight.Bold, acc()) }; return@itemsIndexed }
                CommentTile(c, minOf(e.second, 3), 0, a.owner, null, onReply = { reply(c) }, onLike = { sc.launch { like(c) } }, onDelete = { sc.launch { del(c) } }, onPin = { sc.launch { pin(c) } }, rev = tick, jeyp = true)
            }
        }
        if (s.me == null) Box(Modifier.padding(top = 10.dp)) { PBtn(s.t("login_comment"), { go("/login") }, icon = Wi.login_rounded) }
        else Column(Modifier.padding(top = 10.dp)) {
            MentionBar(text) { text = it }
            val r = replyTo
            if (r != null) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                HText(s.t("replying").replace("{n}", r.optString("name")), 13f, FontWeight.Bold, acc(), Modifier.weight(1f), maxLines = 1)
                Tap(onTap = { if (text.startsWith(autoTag)) text = text.substring(autoTag.length); autoTag = ""; replyTo = null }) { Icon(Wi.close_rounded, null, Modifier.padding(8.dp).size(22.dp), tint = sub()) }
            }
            Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f).padding(vertical = 8.dp)) {
                    if (text.isEmpty()) HText(s.t("jeyp_cmt_ph"), 15.5f, color = sub())
                    androidx.compose.foundation.text.BasicTextField(text, { if (it.length <= 500) text = it }, Modifier.fillMaxWidth(), textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.5.sp, color = ink(), fontFamily = Outfit), cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()), minLines = 1, maxLines = 5)
                }
                Tap(onTap = if (busy) null else ({ sc.launch { send() } })) {
                    Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                        if (busy) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = ink(), strokeWidth = 2.2.dp) else Icon(Wi.send_rounded, null, Modifier.size(22.dp), tint = ink())
                    }
                }
            }
        }
        footer?.invoke()
    }
}

/** Muat daftar Jeyp (semua, atau milik satu akun lewat [by]); pasangan (item, offset berikutnya). */
suspend fun loadJeyp(by: String?, q: String, off: Int, kind: String = "all", lim: Int = 20): Pair<List<JeypItem>, Int> {
    val j = Api.req("GET", "/jeyp?off=$off&kind=$kind&lim=$lim" + (if (!by.isNullOrBlank()) "&by=" + java.net.URLEncoder.encode(by, "UTF-8") else "") + (if (q.isNotBlank()) "&q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8") else ""))
    return Pair((j.optJSONArray("items") ?: org.json.JSONArray()).objects().map { JeypItem(it) }, j.optInt("next", 0))
}

/** Bagikan sebuah Jeyp: judul, pemilik, dan tautan ke halaman Jeyp-nya. */
suspend fun shareJeyp(a: JeypItem) { Plat.share("${a.title}\n${Store.t("jeyp_by")} @${a.owner}\nhttps://hulhup.my.id/jeyp/${a.id}") }

/** Satu Jeyp menurut id (tautan bagikan); null bila tidak ada. */
suspend fun loadJeypOne(id: Int): JeypItem? = (Api.req("GET", "/jeyp?id=$id").optJSONArray("items") ?: org.json.JSONArray()).objects().firstOrNull()?.let { JeypItem(it) }

/** Halaman satu Jeyp (/jeyp/<id>): kartu lengkap dan tombol ke semua Jeyp. Tamu boleh melihat. */
@Composable fun JeypPage(id: Int) {
    val s = Store
    var item by remember { mutableStateOf<JeypItem?>(null) }; var gone by remember { mutableStateOf(false) }
    LaunchedEffect(id) { try { item = loadJeypOne(id); gone = item == null } catch (_: Exception) { gone = true } }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("jeyp"))
        val a = item
        if (a != null) Box(Modifier.weight(1f)) {
            JeypComments(a, footer = {
                Box(Modifier.fillMaxWidth().padding(top = 12.dp), contentAlignment = Alignment.Center) {
                    Tap(onTap = { Nav.go(Screen("/") { HomePage(2) }) }) { Box(Modifier.background(soft(), RoundedCornerShape(50)).padding(18.dp, 10.dp)) { HText(s.t("jeyp_open_all"), 14f, FontWeight.ExtraBold) } }
                }
            }, header = { JeypRow(a, null, detail = true) })
        } else Box(Modifier.fillMaxWidth().padding(20.dp, 6.dp)) { if (gone) Empty(Wi.search_rounded, s.t("not_found")) else Loader("postpage") }
    }
}

/** Buka halaman buat dengan audio Jeyp ini sebagai backsound. */
fun useJeyp(it: JeypItem) { Store.pendingJeyp = it; Nav.go(Screen("/new") { ComposePage() }) }

/** Jeyp: galeri audio. Setiap audio yang pemiliknya izinkan muncul di sini dan boleh dipakai siapa pun sebagai backsound. */
@Composable fun JeypFeed(onPick: ((JeypItem) -> Unit)? = null) {
    val s = Store; val sc = rememberCoroutineScope()
    val items = remember { mutableStateListOf<JeypItem>() }
    var next by remember { mutableIntStateOf(0) }; var loading by remember { mutableStateOf(true) }; var more by remember { mutableStateOf(false) }; var failed by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    suspend fun load(off: Int) {
        try {
            val (got, nx) = loadJeyp(null, query, off)
            if (off == 0) items.clear()
            items.addAll(got.filter { n -> items.none { it.id == n.id } }); next = nx; failed = false
        } catch (_: Exception) { if (off == 0 && items.isEmpty()) failed = true }
        loading = false; more = false
    }
    LaunchedEffect(query) { if (query.isNotEmpty()) kotlinx.coroutines.delay(350); load(0) }
    LaunchedEffect(query) { while (true) { kotlinx.coroutines.delay(10_000); try { val (got, _) = loadJeyp(null, query, 0); got.forEach { g -> items.firstOrNull { it.id == g.id }?.let { it.likes = g.likes; it.comments = g.comments; it.uses = g.uses; it.plays = g.plays; it.liked = g.liked } } } catch (_: Exception) {} } }
    val body: @Composable BoxScope.() -> Unit = {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(20.dp, 6.dp, 20.dp, 110.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Column(Modifier.padding(bottom = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { HIcon(HK.jeyp, size = 26.dp, color = ink()); Spacer(Modifier.width(10.dp)); HText(s.t("jeyp"), 26f, FontWeight.ExtraBold, ls = -.6f) }
                    HText(s.t("jeyp_sub"), 13.5f, color = sub(), modifier = Modifier.padding(top = 4.dp), lh = 19f)
                    if (onPick == null) { Box(Modifier.padding(top = 10.dp)) { JeypShuffleBtn(null) }; Spacer(Modifier.height(10.dp)); JeypNowBar() }
                }
            }
            item {
                Row(Modifier.fillMaxWidth().padding(bottom = 4.dp).background(soft(), RoundedCornerShape(24.dp)).padding(14.dp, 11.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Wi.search_rounded, null, Modifier.size(19.dp), tint = sub()); Spacer(Modifier.width(8.dp))
                    Box(Modifier.weight(1f)) {
                        if (query.isEmpty()) HText(s.t("jeyp_search"), 15f, color = ink().copy(alpha = .35f), maxLines = 1)
                        androidx.compose.foundation.text.BasicTextField(query, { if (it.length <= 60) query = it }, Modifier.fillMaxWidth(), textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()), singleLine = true)
                    }
                    if (query.isNotEmpty()) Tap(onTap = { query = "" }) { Icon(Wi.close_rounded, null, Modifier.size(18.dp), tint = sub()) }
                }
            }
            if (!loading && items.isEmpty()) item { Box(Modifier.fillMaxWidth().padding(top = 50.dp), contentAlignment = Alignment.Center) { HText(s.t(if (failed) "e_server" else "jeyp_empty"), 15f, color = sub()) } }
            itemsIndexed(items, key = { _, a -> a.id }) { i, a ->
                JeypRow(a, onPick, onDelete = { sc.launch { deleteJeyp(a) { items.remove(a) } } })
                if (i >= items.size - 3 && next > 0 && !more) { more = true; sc.launch { load(next) } }
            }
        }
    }
    if (onPick == null) LogoRefresh({ load(0) }, body) else Box(Modifier.fillMaxSize(), content = body)
}

suspend fun deleteJeyp(a: JeypItem, done: () -> Unit) {
    val s = Store
    if (!confirm(s.t("jeyp_del"), s.t("jeyp_del_q"), s.t("jeyp_del"), true)) return
    try { Api.req("DELETE", "/jeyp/${a.id}"); done(); toast(s.t("jeyp_deleted")) } catch (e: Exception) { toast(s.err(e), true) }
}

@Composable fun JeypRow(a: JeypItem, onPick: ((JeypItem) -> Unit)?, onDelete: (() -> Unit)? = null, detail: Boolean = false) {
    val s = Store; val sc = rememberCoroutineScope()
    // ketuk kartu: halaman Jeyp dengan komentar, seperti post biasa (tidak saat memilih backsound)
    val open = if (onPick == null && !detail) Modifier.clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) { Nav.go(Screen("/jeyp/${a.id}") { JeypPage(a.id) }) } else Modifier
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).border(1.dp, ink().copy(alpha = .1f), RoundedCornerShape(20.dp)).then(open).padding(14.dp, 12.dp, 14.dp, 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (a.cover) { coil.compose.AsyncImage(model = Api.base + "/jeyp/${a.id}/cover", contentDescription = null, modifier = Modifier.size(64.dp).clip(RoundedCornerShape(14.dp)).background(soft()), contentScale = ContentScale.Crop); Spacer(Modifier.width(12.dp)) }
            Column(Modifier.weight(1f)) {
                HText(a.title, 16f, FontWeight.ExtraBold, maxLines = 2)
                HText("${s.t("jeyp_by")} @${a.owner} · #${a.id}", 12.5f, color = sub(), maxLines = 1, modifier = Modifier.padding(top = 2.dp))
                HText("${s.t("jeyp_in")} ${jeypDate(a.created)}", 12f, color = sub(), maxLines = 1)
            }
            if (onDelete != null && a.mine) Tap(onTap = { onDelete() }) { Icon(Wi.close_rounded, null, Modifier.padding(8.dp).size(20.dp), tint = sub()) }
        }
        FileBar(-a.id, "/jeyp/${a.id}/file", a.secs, needLogin = true, onStart = { JeypCount.hit(a, a.id) })
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            ActBtn(HK.sorot, a.liked, a.likes) { sc.launch { likeJeyp(a) } }
            ActBtn(HK.comment, false, a.comments) { if (!detail) sc.launch { sheet<Boolean> { _ -> JeypComments(a) } } }
            Spacer(Modifier.weight(1f))
            ActBtn(HK.share) { sc.launch { shareJeyp(a) } }
        }
        HText(s.t("jeyp_uses").replace("{n}", s.fmt(a.uses)) + " · " + s.t("jeyp_plays").replace("{n}", s.fmt(a.plays)), 12f, color = sub(), modifier = Modifier.padding(top = 2.dp, start = 2.dp))
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Tap(onTap = { if (onPick != null) onPick(a) else if (s.me == null) go("/login") else useJeyp(a) }) { Box(Modifier.background(ink(), RoundedCornerShape(50)).padding(16.dp, 8.dp)) { HText(s.t(if (onPick != null) "jeyp_use" else "jeyp_use2"), 13.5f, FontWeight.ExtraBold, color = bgOf()) } }
            Tap(onTap = { if (s.me == null) { go("/login"); return@Tap }; sc.launch { val on = !a.saved; try { Api.req(if (on) "POST" else "DELETE", "/jeyp/${a.id}/save"); a.saved = on; JeypOff.pin(a.id, on) } catch (e: Exception) { toast(s.err(e), true) } } }) { Box(Modifier.background(if (a.saved) ink().copy(alpha = .12f) else soft(), RoundedCornerShape(50)).padding(16.dp, 8.dp)) { HText(s.t(if (a.saved) "jeyp_saved" else "jeyp_save"), 13.5f, FontWeight.ExtraBold) } }
        }
    }
}

/** Pemilih audio dari Jeyp untuk dipakai sebagai backsound. */
suspend fun pickJeyp(): JeypItem? = sheet<JeypItem>(full = true) { done ->
    Column(Modifier.fillMaxWidth().heightIn(min = 420.dp, max = 640.dp)) { JeypFeed { done(it) } }
}


/** Putar acak seluruh Jeyp, terus-menerus, urutan diacak tanpa pola (tiap lagu sekali sebelum diacak ulang). */
object JeypShuffle {
    var running by mutableStateOf(false); var current by mutableStateOf<JeypItem?>(null)
    private var job: kotlinx.coroutines.Job? = null
    fun start(sc: kotlinx.coroutines.CoroutineScope, by: String?, kind: String) {
        stop()
        job = sc.launch {
            val pool = try { loadJeyp(by, "", 0, kind, 300).first } catch (e: Exception) { toast(Store.err(e), true); return@launch }
            if (pool.isEmpty()) { toast(Store.t("jeyp_empty")); return@launch }
            running = true
            var bag = pool.shuffled().toMutableList(); var last = -1
            try {
                while (running) {
                    if (bag.isEmpty()) { bag = pool.shuffled().toMutableList(); if (bag.size > 1 && bag[0].id == last) bag.add(bag.removeAt(0)) }
                    val it = bag.removeAt(0); last = it.id; current = it; JeypCount.hit(it, it.id)
                    try { Store.playUrl(-it.id, "/jeyp/${it.id}/file", force = true, loop = false) } catch (_: Exception) { kotlinx.coroutines.delay(800); continue }
                    // tunggu selesai; bila pengguna memutar audio lain, putar acak berhenti
                    while (running && Store.playing == -it.id) kotlinx.coroutines.delay(400)
                    if (Store.playing != null) break
                }
            } finally { running = false; current = null }
        }
    }
    fun next() { if (running) Store.stop() }   // lagu berhenti -> loop memilih lagu berikutnya
    fun stop() { running = false; job?.cancel(); job = null; current = null; Store.stop() }
}

/** Pilih sumber putar acak: album, audio dari post, atau keduanya. */
suspend fun pickShuffle(sc: kotlinx.coroutines.CoroutineScope, by: String?) {
    val s = Store
    val k = sheet<String> { done ->
        Column(Modifier.padding(20.dp, 8.dp, 20.dp, 24.dp)) {
            HText(s.t("jeyp_shuffle"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 10.dp))
            listOf("saved" to "jeyp_k_album", "mine" to "jeyp_k_post", "all" to "jeyp_k_all").forEach { (v, l) ->
                Tap(onTap = { done(v) }) { Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).background(soft(), RoundedCornerShape(16.dp)).padding(16.dp, 14.dp)) { HText(s.t(l), 15.5f, FontWeight.SemiBold) } }
            }
        }
    } ?: return
    JeypShuffle.start(sc, by, k)
}

@Composable fun JeypShuffleBtn(by: String?) {
    val sc = rememberCoroutineScope()
    Tap(onTap = { if (JeypShuffle.running) JeypShuffle.stop() else if (Store.me == null) go("/login") else sc.launch { pickShuffle(sc, by) } }) {
        Row(Modifier.background(if (JeypShuffle.running) ink() else soft(), RoundedCornerShape(50)).padding(14.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(if (JeypShuffle.running) Wi.stop_rounded else Wi.shuffle_rounded, null, Modifier.size(18.dp), tint = if (JeypShuffle.running) bgOf() else ink())
            Spacer(Modifier.width(8.dp))
            HText(Store.t(if (JeypShuffle.running) "jeyp_stop" else "jeyp_shuffle"), 13.5f, FontWeight.ExtraBold, color = if (JeypShuffle.running) bgOf() else ink())
        }
    }
}

/** Baris "sedang memutar" saat putar acak aktif. */
@Composable fun JeypNowBar() {
    val c = JeypShuffle.current ?: return
    Row(Modifier.fillMaxWidth().padding(bottom = 10.dp).background(soft(), RoundedCornerShape(20.dp)).padding(14.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (c.cover) { coil.compose.AsyncImage(model = Api.base + "/jeyp/${c.id}/cover", contentDescription = null, modifier = Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop); Spacer(Modifier.width(10.dp)) }
        Column(Modifier.weight(1f)) { HText(c.title, 14.5f, FontWeight.ExtraBold, maxLines = 1); HText("@${c.owner} · #${c.id}", 12f, color = sub(), maxLines = 1) }
        Tap(onTap = { JeypShuffle.next() }) { Icon(Wi.skip_next_rounded, null, Modifier.padding(8.dp).size(24.dp), tint = ink()) }
        Tap(onTap = { JeypShuffle.stop() }) { Icon(Wi.stop_rounded, null, Modifier.padding(8.dp).size(24.dp), tint = ink()) }
    }
}

/** Buat album Jeyp: audio + foto sampul + judul (seperti Spotify / YouTube Music). */
@Composable fun JeypCompose() {
    val s = Store; val sc = rememberCoroutineScope()
    var clip by remember { mutableStateOf<AudioClip?>(null) }; var cover by remember { mutableStateOf<MediaClip?>(null) }
    var title by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    var range by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    val coverBmp = remember(cover) { cover?.bmp?.asImageBitmap() }
    suspend fun pickCover() {
        val u = Plat.pickGallery(false) ?: return
        try { val m = MediaPrep.image(Store.app, u); if (m == null) toast(s.t("media_fail"), true) else cover = m } catch (e: ApiErr) { toast(s.err(e), true) }
    }
    suspend fun pickAudio() { val c = sheet<AudioClip> { done -> RecordSheet { done(it) } } ?: return; Store.stop(); clip = c; range = null }
    suspend fun send() {
        val c = clip; val cv = cover
        if (c == null) { toast(s.t("jeyp_need_audio"), true); return }
        if (cv == null) { toast(s.t("jeyp_need_cover"), true); return }
        if (title.isBlank()) { toast(s.t("jeyp_need_title"), true); return }
        busy = true
        try {
            val r = Api.multi("/jeyp", c.paket(), mapOf("secs" to "${c.secs}", "title" to title.trim(), "album" to "1") + rangeQuery(range))
            val id = r.optInt("id")
            if (id > 0) Api.multi("/jeyp/$id/cover", cv.bytes, emptyMap())
            toast(s.t("jeyp_posted")); Nav.back()
        } catch (e: Exception) { toast(s.err(e), true); busy = false }
    }
    Column(Modifier.fillMaxSize().background(bgOf()).statusBarsPadding().imePadding()) {
        TopBar(back = true, title = s.t("jeyp_new"))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(20.dp, 8.dp, 20.dp, 20.dp)) {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Tap(onTap = { sc.launch { pickCover() } }, scale = .98f) {
                Box(Modifier.widthIn(max = 360.dp).fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(26.dp)).background(soft()), contentAlignment = Alignment.Center) {
                    if (coverBmp != null) androidx.compose.foundation.Image(coverBmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    else Column(horizontalAlignment = Alignment.CenterHorizontally) { Icon(Wi.image_rounded, null, Modifier.size(40.dp), tint = sub()); HText(s.t("jeyp_cover"), 14.5f, FontWeight.SemiBold, color = sub(), modifier = Modifier.padding(top = 8.dp)) }
                }
            } }
            Box(Modifier.padding(top = 14.dp).fillMaxWidth().background(soft(), RoundedCornerShape(18.dp)).padding(16.dp, 13.dp)) {
                if (title.isEmpty()) HText(s.t("jeyp_title_ph"), 16f, color = ink().copy(alpha = .35f), maxLines = 1)
                androidx.compose.foundation.text.BasicTextField(title, { if (it.length <= 50 && !it.contains('\n')) title = it }, Modifier.fillMaxWidth(), textStyle = androidx.compose.ui.text.TextStyle(fontSize = 16.sp, color = ink(), fontWeight = FontWeight.Bold), cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()), singleLine = true)
            }
            Tap(onTap = { sc.launch { pickAudio() } }) {
                Row(Modifier.padding(top = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(18.dp)).padding(16.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    HIcon(HK.jeyp, size = 22.dp, color = ink()); Spacer(Modifier.width(12.dp))
                    HText(if (clip != null) "${s.t("jeyp_audio_ok")} · ${clip!!.secs}s" else s.t("jeyp_pick_audio"), 15f, FontWeight.SemiBold)
                }
            }
            clip?.let { c -> RangeRow({ c.bytes }, c.secs, range) { range = it } }
            Box(Modifier.padding(top = 10.dp).navigationBarsPadding()) { PBtn(s.t("jeyp_publish"), { sc.launch { send() } }, loading = busy) }
        }
    }
}
