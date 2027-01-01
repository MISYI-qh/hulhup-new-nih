package app.misyi.hulhup

import androidx.compose.foundation.border

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// ---------- halaman post ----------
@Composable fun PostPage(id: Int, seed: A? = null, comment: Int? = null) {
    val s = Store; val sc = rememberCoroutineScope(); val owner = remember { Any() }
    var a by remember { mutableStateOf(seed) }
    var text by remember { mutableStateOf(seed?.text ?: seed?.desc ?: "") }
    val cmts = remember { mutableStateListOf<JSONObject>() }
    var tick by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var sending by remember { mutableStateOf(false) }
    val fastUntil = remember { longArrayOf(0L) } // setelah menyebut @ddouq: cek balasan lebih sering
    var error by remember { mutableStateOf<String?>(null) }
    var input by remember { mutableStateOf(TextFieldValue("")) }
    var replyTo by remember { mutableStateOf<JSONObject?>(null) }
    var autoTag by remember { mutableStateOf("") }
    var hl by remember { mutableStateOf(comment) }
    val openT = remember { mutableStateListOf<Int>() }
    val focus = remember { FocusRequester() }
    val ls = rememberLazyListState()
    val me = remember { Nav.stack.lastOrNull() }

    var cq by remember { mutableStateOf<String?>(null) }
    suspend fun loadComments() { val j = Api.req("GET", "/posts/$id/comments"); cmts.clear(); cmts.addAll((j.optJSONArray("items") ?: JSONArray()).objects()) }
    suspend fun reloadPost() { val p = Api.req("GET", "/posts/$id"); a = A(p.getJSONObject("post")) }
    suspend fun load() {
        try {
            val j = Api.req("GET", "/posts/$id")
            a = A(j.getJSONObject("post")); text = (j.strN("text") ?: "").ifBlank { a!!.text ?: a!!.desc }; s.countView(a!!)
            loadComments(); error = null
            a?.let { p -> if (p.bgm && p.files.isNotEmpty()) s.playBgm(p.id, bgmUrl(p), scope = owner) }
        } catch (e: Exception) {
            val gone = e is ApiErr && e.code == "not_found"
            if (gone) { a?.let { p -> if (s.isOffline(p.id)) try { s.toggleOffline(p) } catch (_: Exception) {} }; a = null; cmts.clear() }
            else if (!s.online && !s.isOffline(id)) { a = null; text = ""; cmts.clear() }
            error = if (gone) s.t("post_gone") else s.err(e)
        }
        loading = false
    }
    LaunchedEffect(id) { seed?.let { s.countView(it) }; load() }
    // Real-time: komentar dan angka baru muncul sendiri tanpa memuat ulang halaman.
    LaunchedEffect(id) {
        var tick = 0
        while (true) {
            delay(700)
            // Saat ddouq bekerja, langkah dan jawabannya diperbarui cepat; selain itu tiap ±5 detik.
            val fast = fastUntil[0] > System.currentTimeMillis() || cmts.any { it.optString("ph").isNotEmpty() }
            if (!fast && ++tick % 7 != 0) continue
            if (loading || sending || Nav.stack.lastOrNull() !== me) continue
            try {
                val p = if (fast) null else Api.req("GET", "/posts/$id"); val cm = Api.req("GET", "/posts/$id/comments")
                if (sending) continue
                if (p != null) { a = A(p.getJSONObject("post")); text = (p.strN("text") ?: "").ifBlank { a!!.text ?: a!!.desc }.ifBlank { text } }
                cmts.clear(); cmts.addAll((cm.optJSONArray("items") ?: JSONArray()).objects())
            } catch (_: Exception) {}
        }
    }
    DisposableEffect(Unit) { onDispose { s.leave(owner); s.leaveBgm(owner) } }
    LaunchedEffect(hl, cmts.size) { if (hl != null && cmts.isNotEmpty()) { delay(350); delay(3000); hl = null } }

    suspend fun send() {
        val t0 = input.text.trim(); if (t0.isEmpty() && cq == null) return
        if (t0 == autoTag.trim() && cq == null) return
        val t = withQuote(t0, cq)
        sending = true
        var cid: Int? = null
        try {
            val j = Api.req("POST", "/posts/$id/comments", JSONObject().put("text", t).put("parent", replyTo?.optInt("id") ?: JSONObject.NULL))
            if (t.contains("@ddouq", true)) fastUntil[0] = System.currentTimeMillis() + 25000
            cid = j.optInt("id"); input = TextFieldValue(""); replyTo = null; autoTag = ""; cq = null
            loadComments(); reloadPost()
            if (t.contains("@ddouq", true)) sc.launch(kotlinx.coroutines.Dispatchers.IO) { delay(12000); try { Store.app.getSharedPreferences("hulhup", 0).getString("token", null)?.let { DdouqQuota.check(Store.app, it) } } catch (_: Exception) {} } // HP memeriksa sendiri jatah ddouq
        } catch (e: Exception) {
            if (cid != null) { try { Api.req("DELETE", "/comments/$cid") } catch (_: Exception) {} }
            toast(s.err(e), true)
        }
        sending = false
    }
    /** Balas: komentar yang dibalas otomatis di-tag di awal tulisan. */
    fun reply(c: JSONObject) {
        val tag = "@${c.optString("username")} "; val cur = input.text
        val body = if (cur.startsWith(autoTag)) cur.substring(autoTag.length) else cur
        autoTag = tag; input = TextFieldValue("$tag$body", TextRange(tag.length + body.length)); replyTo = c
        try { focus.requestFocus() } catch (_: Exception) {}
    }
    suspend fun delCmt(c: JSONObject) {
        if (!confirm(s.t("delete"), s.t("delete_cmt_q"), s.t("delete"), danger = true)) return
        try {
            Api.req("DELETE", "/comments/${c.optInt("id")}"); cmts.removeAll { it.optInt("id") == c.optInt("id") }
            loadComments(); reloadPost()
            if (replyTo != null && cmts.none { it.optInt("id") == replyTo!!.optInt("id") }) replyTo = null
        } catch (e: Exception) { toast(s.err(e), true) }
    }
    suspend fun pinCmt(c: JSONObject) {
        try {
            val j = Api.req("POST", "/comments/${c.optInt("id")}/pin")
            cmts.forEach { it.put("pinned", false) }; c.put("pinned", j.optBoolean("pinned")); tick++
            toast(s.t(if (c.optBoolean("pinned")) "pinned" else "unpin"))
        } catch (e: Exception) { toast(s.err(e), true) }
    }
    suspend fun likeCmt(c: JSONObject) {
        if (s.me == null) { toast(s.t("need_login")); return }
        try { val j = Api.req("POST", "/comments/${c.optInt("id")}/like"); c.put("liked", j.opt("liked")); c.put("likes", j.opt("likes")); tick++ } catch (e: Exception) { toast(s.err(e), true) }
    }

    fun flat() = flatThread(cmts, openT, hl)

    val p = a
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("hups"), actions = { if (p != null) IconBtn(Wi.more_horiz_rounded) { sc.launch { postMenu(p) { Nav.back() } } } })
        Box(Modifier.weight(1f)) {
            if (loading && p == null) Loader("postpage")
            else if (error != null && p == null) Empty(Wi.lock_rounded, error!!)
            else if (p != null) {
                tick; s.rev
                LazyColumn(Modifier.fillMaxSize(), state = ls, contentPadding = PaddingValues(18.dp, 4.dp, 18.dp, 24.dp)) {
                    item {
                        Column {
                            OwnerRow(p)
                            val td = p.takedown
                            if (td != null) TakedownCard(td, "post", p.id, s.me?.username == p.owner)
                            else {
                            if (text.isNotEmpty()) Box(Modifier.padding(top = 14.dp)) { MentionText(text, TextStyle(fontSize = 17.sp, lineHeight = (17 * 1.55).sp), selectable = true, hideQuote = true, ptag = p.ptag) }
                            val qr = quoteRef(text)
                            if (qr != null) QuoteCard(qr.id)
                            MediaStrip(postMedia(text, p.media))
                            LockedParts(p); GuestCover(p, text)
                            PollView(p)
                            if (p.files.isNotEmpty()) Box(Modifier.padding(top = 6.dp)) { PostFiles(p, owner) }
                            if (p.pinned || p.expiresAt > 0 || p.unlockAt > 0) Row(verticalAlignment = Alignment.CenterVertically) { if (p.pinned) PinTag(); UnlockChip(p); ExpiryChip(p) }
                            Spacer(Modifier.height(10.dp))
                            PostActions(p) { try { focus.requestFocus() } catch (_: Exception) {} }
                            }
                            Box(Modifier.padding(vertical = 12.dp).fillMaxWidth().height(1.dp).background(ink().copy(alpha = .08f)))
                            HText("${s.t("comments")} (${p.comments})", 16f, FontWeight.ExtraBold)
                            Spacer(Modifier.height(10.dp))
                            if (cmts.isEmpty()) Box(Modifier.fillMaxWidth().padding(vertical = 24.dp), contentAlignment = Alignment.Center) { HText(s.t("empty_cmt"), 15f, color = sub(), align = TextAlign.Center) }
                        }
                    }
                    itemsIndexed(flat(), key = { _, e -> e.first.optInt("id") }) { _, e ->
                        val c = e.first
                        if (c.has("more")) { Tap(Modifier.padding(start = (16 + e.second * 16).dp, bottom = 14.dp), onTap = { openT.add(c.optInt("top")) }) { HText(s.t("more_replies").replace("{n}", c.optInt("more").toString()), 13.5f, FontWeight.Bold, acc()) }; return@itemsIndexed }
                        Box(Modifier.background(if (hl == c.optInt("id")) acc().copy(alpha = .12f) else Color.Transparent, RoundedCornerShape(16.dp))) {
                            CommentTile(c, minOf(e.second, 3), p.id, p.owner, owner, onReply = { reply(c) }, onLike = { sc.launch { likeCmt(c) } }, onDelete = { sc.launch { delCmt(c) } }, onPin = { sc.launch { pinCmt(c) } }, rev = tick)
                        }
                    }
                }
                LaunchedEffect(hl, cmts.size) { val h = hl; if (h != null) { val i = flat().indexOfFirst { it.first.optInt("id") == h }; if (i >= 0) ls.animateScrollToItem(i + 1) } }
            }
        }
        // penulis komentar
        if (s.me == null) Box(Modifier.padding(16.dp, 8.dp, 16.dp, 14.dp).navigationBarsPadding()) { PBtn(s.t("login_comment"), { go("/login") }, icon = Wi.login_rounded) }
        else Column(Modifier.fillMaxWidth().background(cardC()).imePadding().navigationBarsPadding().padding(12.dp, 8.dp, 12.dp, 10.dp)) {
            MentionBar(input.text) { input = TextFieldValue(it, TextRange(it.length)) }
            if (replyTo != null) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    HText(s.t("replying").replace("{n}", replyTo!!.optString("name")), 13f, FontWeight.Bold, acc())
                    val snip = replyTo!!.optString("text").ifBlank { replyTo!!.optString("body") }.replace(Regex("\\s+"), " ").trim().take(120)
                    if (snip.isNotEmpty()) HText(snip, 12.5f, color = sub(), maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                }
                Tap(onTap = { val cur = input.text; if (cur.startsWith(autoTag)) input = TextFieldValue(cur.substring(autoTag.length)); autoTag = ""; replyTo = null }) { Icon(Wi.close_rounded, null, Modifier.padding(11.dp).size(26.dp), tint = sub()) }
            }
            cq?.let { QuoteSlot(it) { cq = null } }
            Row(verticalAlignment = Alignment.Bottom) {
                Box(Modifier.weight(1f).background(soft(), RoundedCornerShape(24.dp)).padding(horizontal = 16.dp, vertical = 12.dp)) {
                    if (input.text.isEmpty()) HText(s.t("comment_ph"), 15.5f, color = sub())
                    BasicTextField(input, { nv -> val ab = absorbQuote(nv.text) { cq = it }; input = if (ab == nv.text) nv else TextFieldValue(ab, TextRange(ab.length)) }, Modifier.fillMaxWidth().focusRequester(focus), visualTransformation = LinkHighlight, textStyle = TextStyle(fontSize = 15.5.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), minLines = 1, maxLines = 5, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
                }
                Spacer(Modifier.width(8.dp))
                Tap(onTap = if (sending) null else ({ sc.launch { send() } })) {
                    Box(Modifier.size(46.dp).background(btnBg(), CircleShape), contentAlignment = Alignment.Center) {
                        if (sending) CircularProgressIndicator(Modifier.size(20.dp), color = Cream, strokeWidth = 2.2.dp) else Icon(Wi.arrow_upward_rounded, null, Modifier.size(22.dp), tint = Cream)
                    }
                }
            }
        }
    }
}

/** Urutan tampilan komentar: komentar utama (yang disematkan di atas), lalu semua balasannya. Menjorok maksimal 3 tingkat; balasan lebih dari 2 dilipat kecuali utasnya dibuka ([openT]) atau berisi komentar sorotan ([hl]). */
fun flatThread(cmts: List<JSONObject>, openT: List<Int>, hl: Int?): List<Pair<JSONObject, Int>> {
    val kids = HashMap<Int, MutableList<JSONObject>>(); val ids = cmts.map { it.optInt("id") }.toSet()
    for (c in cmts) { var p = c.optInt("parent"); if (p != 0 && p !in ids) p = 0; kids.getOrPut(p) { mutableListOf() }.add(c) }
    val top = (kids[0] ?: mutableListOf()).sortedByDescending { if (it.optBoolean("pinned")) 1 else 0 }
    val out = mutableListOf<Pair<JSONObject, Int>>()
    top.forEach { c ->
        val all = mutableListOf<Pair<JSONObject, Int>>()
        fun w2(x: JSONObject, d: Int) { all.add(x to d); kids[x.optInt("id")]?.forEach { w2(it, d + 1) } }
        kids[c.optInt("id")]?.forEach { w2(it, 1) }
        out.add(c to 0)
        if (all.size <= 2 || c.optInt("id") in openT || all.any { it.first.optInt("id") == hl }) out.addAll(all)
        else { out.addAll(all.take(2)); out.add(JSONObject().put("id", -c.optInt("id")).put("more", all.size - 2).put("top", c.optInt("id")) to 1) }
    }
    return out
}

@Composable fun CommentTile(c: JSONObject, depth: Int, postId: Int, postOwner: String, scope: Any?, onReply: () -> Unit, onLike: () -> Unit, onDelete: () -> Unit, onPin: () -> Unit, rev: Int = 0, jeyp: Boolean = false) {
    val s = Store; val sc = rememberCoroutineScope()
    var full by remember(c.optInt("id")) { mutableStateOf<String?>(null) }
    var loadingFull by remember { mutableStateOf(false) }
    val liked = c.optBoolean("liked"); val isAuthor = c.optString("username") == postOwner
    val audios = (c.optJSONArray("audios") ?: JSONArray()).objects()
    val shown = full ?: c.optString("text").ifBlank { c.optString("body") }
    val wasRun = remember { mutableStateOf(false) }; if (c.optString("ph").startsWith("run:")) wasRun.value = true
    val typed = if (c.optString("username") == "ddouq") rememberTyped(shown, wasRun.value) else shown
    suspend fun menu() {
        val iAmOwner = s.me?.username == postOwner
        val r = sheet<String> { done ->
            Column {
                if (!jeyp) { PBtn(s.t("share"), { done("share") }, ghost = true, hk = HK.share); Spacer(Modifier.height(10.dp)) }
                if (iAmOwner && c.optInt("parent") == 0) { PBtn(s.t(if (c.optBoolean("pinned")) "unpin" else "pin"), { done("pin") }, ghost = true, icon = Wi.push_pin_outlined); Spacer(Modifier.height(10.dp)) }
                if (c.optBoolean("mine") || iAmOwner) PBtn(s.t("delete"), { done("delete") }, ghost = true, icon = Wi.delete_outline_rounded, fgc = Heart)
                if (!jeyp && !c.optBoolean("mine") && s.me != null) { if (iAmOwner) Spacer(Modifier.height(10.dp)); PBtn(s.t("report_cmt"), { done("report") }, ghost = true, icon = Wi.flag_outlined) }
            }
        }
        when (r) { "share" -> shareUrl(commentLink(postId, c.optInt("id"))); "pin" -> onPin(); "delete" -> onDelete(); "report" -> reportSheet(comment = c.optInt("id")) }
    }
    Row(Modifier.padding(start = (depth * 16).dp, bottom = 14.dp)) {
        if (depth > 0) Box(Modifier.padding(end = 10.dp, top = 4.dp).width(2.dp).height(34.dp).background(ink().copy(alpha = .12f), RoundedCornerShape(1.dp)))
        Tap(onTap = { go("/@${c.optString("username")}") }) { Avatar(c.strN("avatar"), c.optString("name"), 34.dp) }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HText(c.optString("username"), 14.5f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
                if (c.optBoolean("verified")) Icon(Wi.verified_rounded, null, Modifier.padding(start = 3.dp).size(14.dp), tint = badgeTint(c.optString("username")))
                if (isAuthor) Box(Modifier.padding(start = 6.dp).background(ink(), RoundedCornerShape(8.dp)).padding(horizontal = 7.dp, vertical = 2.dp)) { HText(s.t("author"), 10.5f, FontWeight.ExtraBold, bgOf()) }
                Spacer(Modifier.width(6.dp))
                HText(s.`when`(c.optLong("created")), 12f, color = sub(), maxLines = 1)
            }
            if (c.optBoolean("pinned")) Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.push_pin_rounded, null, Modifier.size(12.dp), tint = sub()); Spacer(Modifier.width(4.dp)); HText(s.t("pinned"), 11.5f, FontWeight.Bold, sub()) }
            val ph = c.optString("ph"); val isPh = c.optString("username") == "ddouq"
            c.optJSONObject("takedown")?.let { TakedownCard(it, "comment", c.optInt("id"), c.optBoolean("mine")) }
            if (ph.startsWith("run:") && shown.isEmpty()) Box(Modifier.padding(top = 5.dp, bottom = 3.dp)) { DdouqRunFromPh(ph) }
            else {
                if (typed.isNotEmpty()) Box(Modifier.padding(top = 3.dp)) { MentionText(typed, TextStyle(fontSize = 15.sp, lineHeight = (15 * 1.45).sp), selectable = true, hideQuote = isPh, ptag = c.optBoolean("ptag")) }
                if (isPh && !ph.startsWith("run:") && typed.length >= shown.length) { quoteRef(shown)?.let { QuoteCard(it.id) }; MediaStrip(postMedia(shown, emptyList())) }
            }
            if (c.optBoolean("long") && full == null) Tap(onTap = if (loadingFull) null else ({ sc.launch { loadingFull = true; try { full = Api.req("GET", "/comments/${c.optInt("id")}/text").optString("text") } catch (e: Exception) { toast(s.err(e), true) }; loadingFull = false } })) {
                HText(if (loadingFull) "…" else s.t("read_more"), 13.5f, FontWeight.Bold, acc(), Modifier.padding(top = 4.dp))
            }
            audios.forEachIndexed { i, x -> FileBar(-(1000000000 + c.optInt("id") * 4 + i), x.optString("url"), x.optInt("secs"), scope) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                ActBtn(HK.sorot, liked, c.optInt("likes")) { onLike() }
                Tap(onTap = if (s.me == null) ({ toast(s.t("need_login")) }) else onReply) { HText(s.t("reply"), 13f, FontWeight.Bold, sub(), Modifier.padding(8.dp)) }
                Spacer(Modifier.weight(1f))
                if (!jeyp || c.optBoolean("mine") || s.me?.username == postOwner) Tap(onTap = { sc.launch { menu() } }) { Icon(Wi.more_horiz_rounded, null, Modifier.padding(8.dp).size(20.dp), tint = sub()) }
            }
        }
    }
}

// ---------- tulis post ----------
/** Satu audio di penulis post: klip hasil rekam/pilih, dan apakah dipakai sebagai backsound. */
class AudioDraft(val clip: AudioClip, bgm: Boolean = false) { var bgm by mutableStateOf(bgm); var range by mutableStateOf<Pair<Int, Int>?>(null) }
private fun MediaClip.paket() = if (kind == "image") packAvatar(orig ?: bytes, bytes) else packMeta(orig ?: ByteArray(0), bytes)

@Composable fun ComposePage(quote0: String? = null, editId: Int? = null) {
    val s = Store; val sc = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    val clips = remember { mutableStateListOf<AudioDraft>() }
    var playingClip by remember { mutableStateOf<AudioClip?>(null) }
    var pprof by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var toJeyp by remember { mutableStateOf(false) }; var jeypSrc by remember { mutableStateOf<JeypItem?>(Store.pendingJeyp.also { Store.pendingJeyp = null }) }; var jtitle by remember { mutableStateOf("") }
    var jeypRange by remember { mutableStateOf<Pair<Int, Int>?>(null) } // null = ikut bawaan Jeyp
    var rand by remember { mutableStateOf("public") }
    var picked by remember { mutableStateOf<Map<String, JSONObject>>(emptyMap()) }
    val media = remember { mutableStateListOf<String>() }
    var quote by remember { mutableStateOf(quote0) }
    val photos = remember { mutableStateListOf<MediaClip>() }; var slot by remember { mutableStateOf<JSONObject?>(null) }; var prep by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (Store.me != null) { try { slot = Api.req("GET", "/media-slot") } catch (_: Exception) {}} }
    var inR by remember { mutableStateOf(false) }; var inH by remember { mutableStateOf(false) }; var aiV by remember { mutableStateOf(true) }; var aiC by remember { mutableStateOf(true) }
    var trimReq by remember { mutableStateOf<Pair<android.net.Uri, Long>?>(null) }; var trimStart by remember { mutableStateOf(0f) }
    var mediaOpen by remember { mutableStateOf(false) }; var linkOpen by remember { mutableStateOf(false) }; var more by remember { mutableStateOf(false) }
    var poll by remember { mutableStateOf<PollDraft?>(null) }; val exp = remember { ExpDraft() }; val sch = remember { ExpDraft() }; val lockOff = remember { mutableStateListOf<String>() }; var schOpen by remember { mutableStateOf(false) }; var expOpen by remember { mutableStateOf(false) }
    // Batas satu post: 1 backsound, 5 audio biasa, dan foto sebanyak sisa jatah minggu ini.
    val audioN = clips.count { !it.bgm }; val hasBgm = jeypSrc != null || clips.any { it.bgm }
    val photoLeft = slot?.optJSONObject("photo")?.optInt("left", 3) ?: 3
    val jeypOk = editId == null && photos.isEmpty() && jeypSrc == null && clips.size == 1 && !clips[0].bgm // masuk Jeyp hanya untuk tepat 1 audio biasa
    val jeypOn = jeypOk && toJeyp && audSplit(rand) == listOf("public")
    DisposableEffect(Unit) { onDispose { Store.stop() } }
    var old by remember { mutableStateOf<A?>(null) }; var fileRemoved by remember { mutableStateOf(false) }
    LaunchedEffect(editId) {
        if (editId == null) return@LaunchedEffect
        try {
            val j = Api.req("GET", "/posts/$editId"); val p = A(j.getJSONObject("post")); old = p
            text = j.optString("text").ifEmpty { p.text ?: p.desc }; media.clear(); media.addAll(p.media); rand = p.rand; inR = p.inRand; inH = p.inHups; pprof = p.pprof
            if (p.expiresAt > 0) { exp.custom = true; exp.at = p.expiresAt }
            if (p.unlockAt > System.currentTimeMillis()) { sch.custom = true; sch.at = p.unlockAt; lockOff.clear(); lockOff.addAll(listOf("text", "audio", "media", "poll").filter { it !in p.lock }) }
            if (p.to.isNotEmpty()) picked = p.to.associateWith { JSONObject().put("username", it).put("name", it) }
        } catch (e: Exception) { toast(s.err(e), true) }
    }

    /** Menambah audio baru, atau (at >= 0) mengganti isi audio ke-at dengan rekaman/berkas baru. */
    suspend fun add(at: Int = -1, bgm: Boolean = false) {
        val c = sheet<AudioClip> { done -> RecordSheet { done(it) } } ?: return
        Store.stop(); playingClip = null; mediaOpen = false
        if (at >= 0 && at < clips.size) clips[at] = AudioDraft(c, clips[at].bgm) else clips.add(AudioDraft(c, bgm))
    }
    suspend fun play(c: AudioClip) {
        if (playingClip === c) { Store.stop(); playingClip = null; return }
        playingClip = c
        try { Store.playBytes(-777, c.bytes, loop = false) { if (playingClip === c) playingClip = null } } catch (_: Exception) { playingClip = null }
    }
    suspend fun pickAcc() {
        val r = sheet<Map<String, JSONObject>> { done -> AccountPickSheet(picked) { done(it) } } ?: return
        picked = r
        if (r.isEmpty()) { val l = audSplit(rand).toMutableList().also { it.remove("accounts") }; rand = if (l.isEmpty()) "public" else l.joinToString(",") }
    }
    suspend fun send() {
        val t = withQuote(text.trim(), quote)
        val pd = poll; val hasAudio = clips.isNotEmpty() || jeypSrc != null
        if (!hasAudio && photos.isEmpty() && t.isEmpty() && media.isEmpty() && pd == null) { toast(s.t("e_empty"), true); return }
        if (pd != null && pd.bad()) { toast(s.t("poll_need"), true); return }
        if (pd != null && pd.ends.custom && pd.ends.ms() <= 0) { toast(s.t("exp_bad"), true); return }
        if (exp.custom && exp.ms() <= 0) { toast(s.t("exp_bad"), true); expOpen = true; return }
        if (sch.custom && sch.ms() < 60000) { toast(s.t("sched_bad"), true); schOpen = true; return }
        val lockParts = buildList { if (t.isNotEmpty()) add("text"); if (hasAudio) add("audio"); if (photos.isNotEmpty() || media.isNotEmpty()) add("media"); if (pd != null) add("poll") }
        val lockSel = lockParts.filter { it !in lockOff }
        if (sch.custom && lockSel.isEmpty()) { toast(s.t("e_need_lock_part"), true); schOpen = true; return }
        if (sch.custom && exp.custom && exp.at <= sch.at + 60000) { toast(s.t("e_expiry_before_unlock"), true); expOpen = true; return }
        val jOnly = jeypOn && !inR && !inH
        if (jeypOn && jtitle.isBlank()) { toast(s.t("jeyp_need_title"), true); return }
        if (!inR && !inH && !jOnly) { toast(s.t("e_need_where"), true); return }
        if (jOnly) {
            busy = true
            val c = clips[0].clip
            try { Api.multi("/jeyp", c.paket(), mapOf("secs" to "${c.secs}", "title" to jtitle.trim()) + rangeQuery(clips[0].range)); Nav.back(); toast(s.t("jeyp_posted")) } catch (e: Exception) { toast(s.err(e), true); busy = false }
            return
        }
        if (audSplit(rand).contains("accounts") && picked.isEmpty()) { toast(s.t("e_need_accounts"), true); return }
        if (photos.size > photoLeft) { toast(s.t("e_photo_limit"), true); return }
        // Rencana berkas: backsound paling depan, lalu audio biasa, lalu foto; diunggah satu per satu persis berurutan.
        val bgmDraft = clips.firstOrNull { it.bgm }; val audios = clips.filter { !it.bgm }
        val kinds = listOfNotNull(if (hasBgm) "bgm" else null) + List(audios.size) { "audio" } + List(photos.size) { "image" }
        suspend fun upload(pid: Int) {
            bgmDraft?.let { Api.multi("/posts/$pid/audio", it.clip.paket(), mapOf("secs" to "${it.clip.secs}") + rangeQuery(it.range)) } // backsound dari Jeyp sudah diisi server
            audios.forEach { Api.multi("/posts/$pid/audio", it.clip.paket(), mapOf("secs" to "${it.clip.secs}") + rangeQuery(it.range)) }
            photos.forEach { Api.multi("/posts/$pid/audio", it.paket(), mapOf("secs" to "${it.secs}")) }
        }
        fun blurOf(b: JSONObject) { photos.firstOrNull()?.bmp?.let { bm -> MediaPrep.blur(bm).takeIf { it.isNotEmpty() }?.let { b.put("blur", it) } } }
        if (editId != null) {
            busy = true
            try {
                val rep = clips.isNotEmpty() || photos.isNotEmpty()
                val b = JSONObject().put("text", t).put("media", JSONArray(media.toList())).put("pprof", pprof).put("rand", JSONArray(audSplit(rand))).put("in_rand", inR).put("in_hups", inH).put("to", JSONArray(picked.keys.toList()))
                b.put("file", if (rep) "replace" else if (fileRemoved) "remove" else "keep")
                if (rep) { b.put("files", JSONArray(kinds)); blurOf(b) }
                if (pd != null) b.put("poll", pd.json())
                b.put("expires_at", if (exp.custom && exp.at > 0) exp.at else JSONObject.NULL)
                if (sch.custom && sch.at > 0) { b.put("unlock_at", sch.at); b.put("lock", JSONArray(lockSel)) } else b.put("unlock_at", JSONObject.NULL)
                val j = Api.req("PATCH", "/audios/$editId", b)
                if (j.optBoolean("upload")) upload(editId)
                Store.poke(); Nav.back(); toast(s.t("edit_saved"))
            } catch (e: Exception) { toast(s.err(e), true); busy = false }
            return
        }
        busy = true
        var id: Int? = null
        try {
            val b = JSONObject().put("text", t).put("files", JSONArray(kinds))
            b.put("pprof", pprof).put("in_rand", inR).put("in_hups", inH).put("ai_view", aiV).put("ai_comment", aiC && aiV).put("rand", JSONArray(audSplit(rand))).put("to", JSONArray(picked.keys.toList()))
            val js = jeypSrc
            if (js != null) { b.put("bgm_src", js.id); jeypRange?.let { b.put("bgm_from", it.first).put("bgm_to", it.second) } } else if (jeypOn) b.put("in_jeyp", true).put("jeyp_title", jtitle.trim())
            if (photos.isNotEmpty()) blurOf(b)
            if (media.isNotEmpty()) b.put("media", JSONArray(media.toList()))
            if (pd != null) b.put("poll", pd.json())
            if (exp.custom && exp.ms() > 0) { if (exp.at > 0) b.put("expires_at", exp.at) else b.put("expires_in", exp.ms()) }
            if (sch.custom && sch.at > 0) { b.put("unlock_at", sch.at); b.put("lock", JSONArray(lockSel)) }
            val j = Api.req("POST", "/posts", b); val pid = j.optInt("id"); id = pid
            upload(pid)
            Nav.back(); toast(s.t(if (sch.custom) "sched_ok" else "posted"))
        } catch (e: Exception) {
            if (id != null) { try { Api.req("DELETE", "/audios/$id") } catch (_: Exception) {} }
            toast(s.err(e), true); busy = false
            if (e is ApiErr && e.code == "photo_limit") { try { slot = Api.req("GET", "/media-slot") } catch (_: Exception) {} }
        }
    }
    suspend fun runMedia(kind: String, u: android.net.Uri, startMs: Long) {
        if (photos.size >= photoLeft) { mediaOpen = false; toast(s.t("e_photo_limit"), true); return }
        prep = true
        try {
            val cm0 = if (kind == "image") MediaPrep.image(Store.app, u) else MediaPrep.video(Store.app, u, 20, startMs)
            val cm = if (cm0 != null && kind == "video") MediaClip(cm0.kind, cm0.bytes, cm0.ext, cm0.secs, cm0.bmp, mp4Meta(Store.app, u), cm0.src) else cm0
            if (cm == null) { mediaOpen = false; toast(s.t("media_fail"), true) } else { Store.stop(); playingClip = null; photos.add(cm); mediaOpen = false; if (kind == "video" && cm.src > 20 && startMs == 0L && trimReq == null) toast(s.t("video_cut").replace("{n}", cm.src.toString()), true) }
        } catch (e: ApiErr) { mediaOpen = false; toast(if (e.code == "media_big") s.t("media_big") else if (e.code == "video_big_input") s.t("e_video_big_input") else s.err(e), true) }
        prep = false
    }
    suspend fun pickMedia(kind: String) {
        val cam = kind.startsWith("cam_"); val kind = kind.removePrefix("cam_")
        val u = (if (cam) Plat.capture(kind == "video") else Plat.pickGallery(kind == "video")) ?: return
        if (kind == "video") { val d = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { MediaPrep.duration(Store.app, u) }; if (d > 20_500L) { mediaOpen = false; trimReq = Pair(u, d); trimStart = 0f; return } }
        runMedia(kind, u, 0L)
    }
    @Composable fun Row2(label: String, v: Boolean, on: ((Boolean) -> Unit)?, note: String? = null) {
        Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { HText(label, 15f, FontWeight.SemiBold) }
            Box(Modifier.alpha2(if (on == null) .4f else 1f)) { Toggle(v) { on?.invoke(it) } }
        }
    }
    val hasAcc = audSplit(rand).contains("accounts")
    @Composable fun CountChip(label: String) = Box(Modifier.background(soft(), RoundedCornerShape(12.dp)).padding(10.dp, 6.dp)) { HText(label, 12f, FontWeight.Bold, sub()) }
    @Composable fun ToolBtn(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector?, on: Boolean, enabled: Boolean, modifier: Modifier, click: () -> Unit) {
        val fg = if (on) bgOf() else ink()
        Tap(modifier, .95f, onTap = if (enabled && !busy) click else null) {
            Column(Modifier.fillMaxWidth().height(68.dp).alpha(if (enabled) 1f else .35f).background(if (on) ink() else soft(), RoundedCornerShape(18.dp)).padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                if (icon != null) Icon(icon, null, Modifier.size(22.dp), tint = fg) else HIcon(HK.jeyp, size = 22.dp, color = fg)
                Spacer(Modifier.height(5.dp)); HText(label, 11.5f, FontWeight.Bold, fg, maxLines = 2, align = TextAlign.Center, lh = 1.2f)
            }
        }
    }
    @Composable fun Section(content: @Composable ColumnScope.() -> Unit) =
        Column(Modifier.padding(top = 12.dp).fillMaxWidth().background(cardC(), RoundedCornerShape(22.dp)).border(1.dp, ink().copy(alpha = .07f), RoundedCornerShape(22.dp)).padding(14.dp, 12.dp), content = content)
    Column(Modifier.fillMaxSize().imePadding()) {
        TopBar(back = true, title = s.t(if (editId != null) "edit_post" else "new_post"))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp, 0.dp, 16.dp, 8.dp)) {
            Box(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                if (text.isEmpty()) HText(s.t("cp_ph"), 19f, color = ink().copy(alpha = .35f))
                BasicTextField(text, { text = absorbQuote(it) { u -> quote = u } }, Modifier.fillMaxWidth(), visualTransformation = LinkHighlight, textStyle = TextStyle(fontSize = 19.sp, lineHeight = (19 * 1.5).sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), minLines = 4, maxLines = 14, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
            }
            quote?.let { q -> QuoteSlot(q) { quote = null } }
            MentionBar(text) { text = it }
            val o0 = old
            if (editId != null && o0 != null && (o0.files.isNotEmpty() || o0.kind == "image" || o0.kind == "video") && !fileRemoved && clips.isEmpty() && photos.isEmpty())
                Row(Modifier.padding(top = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Wi.attach_file_rounded, null, Modifier.size(20.dp), tint = ink()); Spacer(Modifier.width(10.dp)); HText(s.t("edit_keep"), 14f, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                    Tap(onTap = { fileRemoved = true }) { Icon(Wi.close_rounded, null, Modifier.size(22.dp), tint = sub()) }
                }
            clips.forEachIndexed { i, ac ->
                Box(Modifier.padding(top = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(6.dp)) {
                    Column {
                        AudioSlot(ac.clip, playingClip === ac.clip, { sc.launch { play(ac.clip) } }, if (busy) null else ({ sc.launch { add(i) } })) { if (playingClip === ac.clip) { Store.stop(); playingClip = null }; clips.remove(ac) }
                        if (ac.bgm) HText(s.t("cp_bgm"), 12.5f, FontWeight.Bold, sub(), modifier = Modifier.padding(10.dp, 6.dp, 6.dp, 2.dp))
                        RangeRow({ ac.clip.bytes }, ac.clip.secs, ac.range) { ac.range = it }
                        if (jeypOk && audSplit(rand) == listOf("public")) Row(Modifier.padding(10.dp, 4.dp, 6.dp, 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { HText(s.t("jeyp_toggle"), 15f, FontWeight.SemiBold); HText(s.t("jeyp_toggle_d"), 12f, color = sub()) }
                            Toggle(toJeyp) { toJeyp = it }
                        }
                        if (jeypOn) Row(Modifier.padding(10.dp, 2.dp, 10.dp, 8.dp).fillMaxWidth().background(bgOf(), RoundedCornerShape(16.dp)).padding(12.dp, 9.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) {
                                if (jtitle.isEmpty()) HText(s.t("jeyp_title_ph"), 15f, color = ink().copy(alpha = .35f), maxLines = 1)
                                BasicTextField(jtitle, { if (it.length <= 50 && !it.contains('\n')) jtitle = it }, Modifier.fillMaxWidth(), textStyle = TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), singleLine = true)
                            }
                            HText("${jtitle.length}/50", 11.5f, color = sub())
                        }
                    }
                }
            }
            jeypSrc?.let { js -> Column(Modifier.padding(top = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(14.dp, 10.dp, 8.dp, 6.dp)) { Row(verticalAlignment = Alignment.CenterVertically) {
                HIcon(HK.jeyp, size = 20.dp, color = ink()); Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) { HText(js.title, 14.5f, FontWeight.ExtraBold, maxLines = 1); HText("${s.t("jeyp_by")} @${js.owner} · #${js.id}", 12.5f, color = sub()) }
                Tap(onTap = { jeypSrc = null }) { Icon(Wi.close_rounded, null, Modifier.padding(8.dp).size(20.dp), tint = sub()) }
                }
                RangeRow({ Api.bytes("/jeyp/${js.id}/file") }, js.fullSecs, jeypRange ?: if (js.to > 0) js.from to js.to else null) { jeypRange = it }
            } }
            trimReq?.let { (tu, td) ->
                val maxStart = ((td - 20_000L).coerceAtLeast(0L)) / 1000f
                androidx.compose.ui.window.Dialog(onDismissRequest = { trimReq = null }) {
                    Column(Modifier.fillMaxWidth().background(cardC(), RoundedCornerShape(24.dp)).padding(20.dp)) {
                        HText(s.t("trim_title"), 18f, FontWeight.ExtraBold); Spacer(Modifier.height(6.dp))
                        HText(s.t("trim_note").replace("{n}", (td / 1000).toString()), 14f, color = sub()); Spacer(Modifier.height(14.dp))
                        val a = trimStart.toInt(); HText("${a / 60}:${"%02d".format(a % 60)} – ${(a + 20) / 60}:${"%02d".format((a + 20) % 60)}", 16f, FontWeight.Bold)
                        androidx.compose.material3.Slider(value = trimStart, onValueChange = { trimStart = it }, valueRange = 0f..maxOf(maxStart, 0.1f))
                        Spacer(Modifier.height(10.dp))
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Box(Modifier.weight(1f).background(soft(), RoundedCornerShape(50)).clickable { trimReq = null }.padding(14.dp), contentAlignment = Alignment.Center) { HText(s.t("cancel"), 15f, FontWeight.Bold) }
                            Box(Modifier.weight(1f).background(ink(), RoundedCornerShape(50)).clickable { val st = (trimStart * 1000).toLong(); trimReq = null; sc.launch { runMedia("video", tu, st) } }.padding(14.dp), contentAlignment = Alignment.Center) { HText(s.t("trim_use"), 15f, FontWeight.Bold, color = cardC()) }
                        }
                    }
                }
            }
            photos.forEachIndexed { i, mc -> Box(Modifier.padding(top = 12.dp)) { PhotoItem(mc) { photos.removeAt(i) } } }
            if (mediaOpen) Box(Modifier.padding(top = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(12.dp)) { MediaPickRow(prep, slot, photos.size) { k -> sc.launch { pickMedia(k) } } }
            if (clips.isNotEmpty() || photos.isNotEmpty() || hasBgm) Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (clips.isNotEmpty()) CountChip(s.t("att_audio_n").replace("{n}", "$audioN").replace("{m}", "5"))
                if (hasBgm) CountChip(s.t("att_bgm_n").replace("{n}", "1"))
                if (photos.isNotEmpty()) CountChip(s.t("att_photo_n").replace("{n}", "${photos.size}").replace("{m}", "$photoLeft"))
            }
            poll?.let { PollEditor(it) { poll = null } }
            if (schOpen) ExpiryEditor(sch, { schOpen = false }, sched = true, max = if (exp.custom && exp.at > 0) exp.at - 60000 else Long.MAX_VALUE) { LockPicker(buildList { if (text.isNotBlank()) add("text"); if (clips.isNotEmpty() || jeypSrc != null) add("audio"); if (photos.isNotEmpty() || media.isNotEmpty()) add("media"); if (poll != null) add("poll") }, lockOff) }
            else if (sch.custom && sch.ms() > 0) Tap(onTap = { schOpen = true }) { Row(Modifier.padding(top = 12.dp).background(soft(), RoundedCornerShape(12.dp)).padding(10.dp, 6.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.event_rounded, null, Modifier.size(14.dp), tint = sub()); Spacer(Modifier.width(5.dp)); HText(s.t("sched_at").replace("{w}", whenFull(sch.at)), 12f, FontWeight.Bold, sub()) } }
            if (expOpen) ExpiryEditor(exp, { expOpen = false }, min = if (sch.custom && sch.at > 0) sch.at + 60000 else 0L)
            else if (exp.custom && exp.ms() > 0) Tap(onTap = { expOpen = true }) { Row(Modifier.padding(top = 12.dp).background(soft(), RoundedCornerShape(12.dp)).padding(10.dp, 6.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.schedule_rounded, null, Modifier.size(14.dp), tint = sub()); Spacer(Modifier.width(5.dp)); HText(s.t("exp_set").replace("{t}", leftText(exp.ms())), 12f, FontWeight.Bold, sub()) } }
            if (linkOpen || media.isNotEmpty()) MediaEditor(media, !busy)
            HText(s.t("cp_add"), 14f, FontWeight.ExtraBold, sub(), modifier = Modifier.padding(start = 2.dp, top = 16.dp, bottom = 8.dp))
            val gap = Arrangement.spacedBy(8.dp)
            Row(horizontalArrangement = gap) {
                ToolBtn(s.t("cp_voice"), Wi.mic_rounded, clips.any { !it.bgm }, audioN < 5, Modifier.weight(1f)) { sc.launch { add() } }
                ToolBtn(s.t("cp_bgm"), Wi.music_note_rounded, hasBgm, !hasBgm, Modifier.weight(1f)) { sc.launch { add(bgm = true) } }
                ToolBtn(s.t("cp_photo"), Wi.image_outlined, mediaOpen || photos.isNotEmpty(), true, Modifier.weight(1f)) { mediaOpen = !mediaOpen }
                ToolBtn(s.t("poll"), Wi.poll_rounded, poll != null, true, Modifier.weight(1f)) { poll = if (poll == null) PollDraft() else null }
            }
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = gap) {
                ToolBtn(s.t("cp_expire"), Wi.schedule_rounded, expOpen || (exp.custom && exp.ms() > 0), true, Modifier.weight(1f)) { expOpen = !expOpen }
                ToolBtn(s.t("cp_sched"), Wi.lock_rounded, schOpen || (sch.custom && sch.ms() > 0), true, Modifier.weight(1f)) { schOpen = !schOpen }
                ToolBtn(s.t("cp_link"), Wi.link_rounded, linkOpen || media.isNotEmpty(), true, Modifier.weight(1f)) { linkOpen = !linkOpen }
                ToolBtn(s.t("jeyp"), null, jeypSrc != null, editId == null && clips.none { it.bgm }, Modifier.weight(1f)) { sc.launch { val a = pickJeyp(); if (a != null) jeypSrc = a; jeypRange = null } }
            }
            Section {
            Pick(s.t("who_see"), rand, withLabels(uploadAud)) { v -> rand = v; if (audSplit(v).contains("accounts") && picked.isEmpty()) sc.launch { pickAcc() } }
            if (hasAcc) Box(Modifier.padding(top = 10.dp)) {
                Tap(scale = .98f, onTap = { sc.launch { pickAcc() } }) {
                    Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Wi.person_search_outlined, null, Modifier.size(20.dp), tint = ink()); Spacer(Modifier.width(12.dp))
                        HText(s.t("pick_acc_n").replace("{n}", "${picked.size}"), 15f, FontWeight.SemiBold, modifier = Modifier.weight(1f)); Icon(Wi.edit_outlined, null, Modifier.size(18.dp), tint = sub())
                    }
                }
            }
                Spacer(Modifier.height(10.dp))
                Row2(s.t("in_rand"), inR, { inR = it })
                Row2(s.t("in_hups"), inH, { inH = it })
            }
            Section {
                Tap(Modifier.fillMaxWidth(), .99f, onTap = { more = !more }) {
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp, horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Wi.tune_rounded, null, Modifier.size(20.dp), tint = ink()); Spacer(Modifier.width(10.dp)); HText(s.t("cp_more"), 15f, FontWeight.Bold, modifier = Modifier.weight(1f))
                        Icon(if (more) Icons.Rounded.ExpandLess else Wi.expand_more_rounded, null, Modifier.size(22.dp), tint = ink())
                    }
                }
                if (more) {
                    Row2(s.t("pprof"), pprof, { pprof = it })
                    Row2(s.t("ai_see"), aiV, { aiV = it; if (!it) aiC = false })
                    Row2(s.t("ai_cmt"), aiC && aiV, if (aiV) ({ aiC = it }) else null)
                }
            }
        }
        Box(Modifier.fillMaxWidth().background(bgOf()).navigationBarsPadding().padding(16.dp, 10.dp)) {
            PBtn(s.t(if (editId != null) "edit_save" else "upload"), { sc.launch { send() } }, loading = busy, icon = if (editId != null) Wi.check_rounded else Wi.arrow_upward_rounded)
        }
    }
}
private fun Modifier.alpha2(a: Float) = this.then(Modifier.alpha(a))

/** Jawaban ddouq muncul bertahap seperti diketik; teks yang sudah selesai sejak awal tampil utuh. */
@Composable fun rememberTyped(full: String, fromStart: Boolean): String {
    var n by remember { mutableIntStateOf(if (fromStart) 0 else full.length) }
    LaunchedEffect(full) { while (n < full.length) { n = minOf(full.length, n + maxOf(1, (full.length - n) / 8)); delay(28) } }
    return if (n >= full.length) full else full.take(n)
}
