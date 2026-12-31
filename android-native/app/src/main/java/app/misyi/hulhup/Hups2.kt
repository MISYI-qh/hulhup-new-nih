package app.misyi.hulhup

import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.text.selection.SelectionContainer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

val mentionRe = Regex("${linkRe.pattern}|@([a-z0-9_]{3,20})", RegexOption.IGNORE_CASE)

/** Teks dengan tautan dan @nama yang bisa diketuk (membuka profil akun itu). */
@Composable fun MentionText(text: String, style: TextStyle, maxLines: Int = Int.MAX_VALUE, selectable: Boolean = false, hideQuote: Boolean = false, ptag: Boolean = false) {
    val link = acc(); val sc = rememberCoroutineScope()
    val shownMap = remember(text) { mutableListOf<Triple<Int, Int, String>>() }
    val q = remember(text, hideQuote) { if (hideQuote) hiddenRanges(text) else emptyList() }
    val qs = remember(q) { q.map { it.at }.toSet() }
    val ann = remember(text, link, q) {
        shownMap.clear()
        buildAnnotatedString {
            var last = 0
            for (m in mentionRe.findAll(text)) {
                val raw = m.value; val isTag = m.groups[2] != null
                val shown = if (isTag) raw else trimLink(raw); if (shown.isEmpty()) continue
                if (isTag && ptag && m.groupValues[2].equals("ddouq", true)) { if (m.range.first > last) append(text.substring(last, m.range.first)); appendInlineContent("ddouq", "@ddouq"); last = m.range.first + shown.length; continue }
                if (!isTag && m.range.first in qs) { if (m.range.first > last) append(text.substring(last, m.range.first).trimEnd()); last = m.range.first + shown.length; continue }
                if (m.range.first > last) append(text.substring(last, m.range.first))
                val st = length
                withStyle(SpanStyle(color = if (isTag) link else Brand, fontWeight = if (isTag) FontWeight.ExtraBold else FontWeight.Bold)) { append(shown) }
                shownMap.add(Triple(st, length, if (isTag) "@" + m.groupValues[2] else shown))
                last = m.range.first + shown.length
            }
            if (last < text.length) append(if (q.isNotEmpty()) text.substring(last).trimStart() else text.substring(last))
        }
    }
    if (q.isNotEmpty() && ann.text.isBlank()) return
    val st = style.copy(color = ink(), fontFamily = Outfit)
    val body: @Composable () -> Unit = {
        var lay by remember { mutableStateOf<androidx.compose.ui.text.TextLayoutResult?>(null) }
        val fsz = if (st.fontSize.isSp) st.fontSize.value else 15f
        val tmeas = rememberTextMeasurer(); val dens = androidx.compose.ui.platform.LocalDensity.current
        val chipW = remember(fsz) { with(dens) { (tmeas.measure(AnnotatedString("ddouq"), TextStyle(fontSize = fsz.sp, fontWeight = FontWeight.ExtraBold, fontFamily = Outfit)).size.width.toDp() + 39.dp).toSp() } }
        val inl = mapOf("ddouq" to androidx.compose.foundation.text.InlineTextContent(androidx.compose.ui.text.Placeholder(chipW, maxOf(fsz * 1.4f, 24f).sp, androidx.compose.ui.text.PlaceholderVerticalAlign.TextCenter)) { DdouqChip(fsz) })
        androidx.compose.foundation.text.BasicText(ann, style = st, maxLines = maxLines, overflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis, inlineContent = inl, onTextLayout = { lay = it },
            modifier = Modifier.pointerInput(ann) { detectTapGestures { pos ->
                val l = lay ?: return@detectTapGestures; val off = l.getOffsetForPosition(pos)
                shownMap.firstOrNull { off >= it.first && off < it.second }?.let { (_, _, v) -> if (v.startsWith("@")) go("/@${v.substring(1).lowercase()}") else sc.launch { openLink(v) } }
            } })
    }
    if (selectable) SelectionContainer { body() } else body()
}

/** Saran akun saat mengetik @… di kolom teks. Memilih satu mengganti ketikan dengan @nama. */
@Composable fun MentionBar(text: String, setText: (String) -> Unit) {
    var users by remember { mutableStateOf<List<JSONObject>>(emptyList()) }; var done by remember { mutableStateOf("") }
    val m = Regex("@([a-z0-9_]{1,20})$").find(text); val q = m?.groupValues?.get(1) ?: ""
    LaunchedEffect(q) {
        if (q.isEmpty()) { users = emptyList(); done = ""; return@LaunchedEffect }
        delay(280)
        try { val j = Api.req("GET", "/search?m=1&q=${java.net.URLEncoder.encode(q, "UTF-8")}"); users = (j.optJSONArray("users") ?: org.json.JSONArray()).objects().take(6); done = q } catch (_: Exception) {}
    }
    // Tag @ddouq butuh izin admin: tanpa izin, ddouq tidak muncul di saran → tampilkan keterangannya
    val locked = Store.me != null && q.length >= 2 && done == q && "ddouq".startsWith(q) && users.none { it.optString("username") == "ddouq" }
    if (users.isEmpty() && !locked) return
    LazyRow(Modifier.height(46.dp)) {
        if (locked) item { Box(Modifier.padding(end = 8.dp, bottom = 6.dp)) { Row(Modifier.alpha(.65f).background(soft(), RoundedCornerShape(22.dp)).padding(6.dp, 4.dp, 14.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) { DdouqLogo(28.dp); Spacer(Modifier.width(8.dp)); HText(Store.t("pz_locked_tag"), 13.5f, FontWeight.Bold, maxLines = 1) } } }
        items(users) { u ->
            Box(Modifier.padding(end = 8.dp, bottom = 6.dp)) {
                Tap(scale = .96f, onTap = { val mm = Regex("@([a-z0-9_]{1,20})$").find(text) ?: return@Tap; setText("${text.substring(0, mm.range.first)}@${u.optString("username")} "); users = emptyList() }) {
                    Row(Modifier.background(soft(), RoundedCornerShape(22.dp)).padding(6.dp, 4.dp, 14.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(u.strN("avatar"), u.optString("name"), 28.dp); Spacer(Modifier.width(8.dp)); HText("@${u.optString("username")}", 13.5f, FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable fun OwnerRow(a: A, more: (() -> Unit)? = null) {
    val s = Store
    Row(verticalAlignment = Alignment.CenterVertically) {
        Tap(onTap = { go(if (s.me == null) "/login" else "/@${a.owner}") }) { Avatar(a.ownerAvatar, a.ownerName, 42.dp) }
        Spacer(Modifier.width(10.dp))
        Tap(Modifier.weight(1f), onTap = { go(if (s.me == null) "/login" else "/@${a.owner}") }) {
            Column {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    HText(a.owner, 15.5f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
                    if (a.ownerVerified) Icon(Wi.verified_rounded, null, Modifier.padding(start = 4.dp).size(15.dp), tint = badgeTint(a.owner))
                }
                HText(s.`when`(a.created) + (if (a.edited > 0) " · " + s.t("edited") else ""), 12.5f, color = sub(), maxLines = 1)
            }
        }
        if (more != null) IconBtn(Wi.more_horiz_rounded, color = sub()) { if (s.me == null) go("/login") else more() }
    }
}

/** Aksi di bawah post: sorot, komentar, simpan, bagikan. */
@Composable fun PostActions(a: A, onComments: (() -> Unit)? = null) {
    val s = Store; val sc = rememberCoroutineScope(); s.rev
    val g = s.me == null
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            LikeBtn(a.liked, a.likes) { if (g) go("/login") else sc.launch { likeAudio(a) } }
            ActBtn(HK.comment, count = a.comments) { if (g) go("/login") else (onComments ?: { openPost(a) })() }
            Spacer(Modifier.weight(1f))
            ActBtn(HK.save, a.saved) { if (g) go("/login") else sc.launch { savePost(a) } }
            ActBtn(HK.share) { if (g) go("/login") else sc.launch { sharePost(a) } }
        }
        HText(if (a.audioIdx.isNotEmpty()) "${s.fmt(a.views)} ${s.t("views")} · ${s.fmt(a.plays)} ${s.t("plays")}" else "${s.fmt(a.views)} ${s.t("views")}", 12.5f, FontWeight.Medium, sub(), Modifier.padding(8.dp, 0.dp, 8.dp, 6.dp))
    }
}

suspend fun likeAudio(a: A) {
    val s = Store
    if (s.me == null) { toast(s.t("need_login")); return }
    if (!s.needNet()) return
    try { s.like(a) } catch (e: Exception) { toast(s.err(e), true) }
}


suspend fun postMenu(a: A, onDeleted: (() -> Unit)? = null) {
    val s = Store; val mine = s.me?.username == a.owner
    val r = sheet<String> { done ->
        Column {
            if (mine) {
                Column(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(18.dp)).padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    HText(s.t("posted_to"), 12.5f, FontWeight.Bold, sub())
                    AudChip(a.rand, a.to)
                    HText(listOfNotNull(if (a.inRand) s.t("where_rand") else null, if (a.inHups) s.t("where_hups") else null).joinToString(" · "), 14f, FontWeight.Bold)
                }
                Spacer(Modifier.height(10.dp))
            }
            if (mine && System.currentTimeMillis() - a.created <= 600000L) { PBtn(s.t("edit_post"), { done("edit") }, ghost = true, icon = Wi.edit_outlined); Spacer(Modifier.height(10.dp)) }
            PBtn(s.t("share"), { done("share") }, ghost = true, hk = HK.share)
            Spacer(Modifier.height(10.dp))
            if (s.me != null) { PBtn(s.t("quote"), { done("quote") }, ghost = true, icon = Wi.format_quote_rounded); Spacer(Modifier.height(10.dp)) }
            if (mine) PBtn(s.t("delete"), { done("delete") }, ghost = true, icon = Wi.delete_outline_rounded, fgc = Heart)
            else if (s.me != null) PBtn(s.t("report"), { done("report") }, ghost = true, icon = Wi.flag_outlined)
        }
    }
    when (r) {
        "edit" -> go("/new?edit=${a.id}")
        "share" -> sharePost(a)
        "quote" -> go("/new?quote=" + java.net.URLEncoder.encode(postLink(a.id), "UTF-8"))
        "delete" -> {
            if (!confirm(s.t("delete"), s.t("delete_audio_q"), s.t("delete"), danger = true)) return
            try { Api.req("DELETE", "/audios/${a.id}"); onDeleted?.invoke() } catch (e: Exception) { toast(s.err(e), true) }
        }
        "report" -> reportSheet(audio = a.id)
    }
}

// ---------- kartu post (daftar Hups, profil) ----------
@Composable fun PostCard(a0: A, scope: Any? = null, onDeleted: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    val a = rememberUnlocked(a0)
    val s = Store; val sc = rememberCoroutineScope()
    LaunchedEffect(a.id) { s.countView(a) }
    val text = (a.text ?: a.desc).trim()
    val tm = rememberTextMeasurer()
    val st = TextStyle(fontSize = 15.5.sp, lineHeight = (15.5 * 1.45).sp, fontFamily = Outfit)
    Tap(modifier, .99f, onTap = { openPost(a) }) {
        Column(Modifier.padding(bottom = 12.dp).shadow(9.dp, RoundedCornerShape(28.dp), ambientColor = Color.Black.copy(.10f), spotColor = Color.Black.copy(.14f))
            .background(cardC(), RoundedCornerShape(28.dp)).border(1.dp, ink().copy(alpha = .07f), RoundedCornerShape(28.dp)).padding(16.dp, 12.dp, 8.dp, 2.dp)) {
            OwnerRow(a, more = { sc.launch { postMenu(a, onDeleted) } })
            val td = a.takedown
            if (td != null) { Box(Modifier.padding(end = 8.dp, bottom = 8.dp)) { TakedownCard(td, "post", a.id, s.me?.username == a.owner) } }
            else {
            Box(Modifier.padding(top = 4.dp, end = 8.dp)) { AudChip(a.rand, a.to) }
            // Di daftar Hups dan profil, teks post tampil penuh (pemotongan + Selengkapnya hanya di popup Acak).
            if (text.isNotEmpty()) TopicChip(a.topic)
            Box(Modifier.padding(0.dp, 6.dp, 8.dp, 0.dp)) { MentionText(text, st, hideQuote = true, ptag = a.ptag) }
            val qr = quoteRef(text)
            if (qr != null) QuoteCard(qr.id)
            MediaStrip(postMedia(text, a.media))
            LockedParts(a); GuestCover(a, text)
            PollView(a)
            if (a.files.isNotEmpty()) Box(Modifier.padding(end = 8.dp)) { PostFiles(a, scope) }
            else if (a.bgmGone) Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.volume_off_rounded, null, Modifier.size(15.dp), tint = sub().copy(alpha = .8f)); Spacer(Modifier.width(5.dp)); HText(s.t("bgm_gone"), 14f, FontWeight.Medium, sub()) }
            if (a.pinned || a.expiresAt > 0 || a.unlockAt > 0) Row(verticalAlignment = Alignment.CenterVertically) { if (a.pinned) PinTag(); UnlockChip(a); ExpiryChip(a) }
            PostActions(a)
            }
        }
    }
}

// ---------- umpan Hups ----------
@OptIn(ExperimentalMaterial3Api::class)
@Composable fun HupsFeed(filter: String) {
    val s = Store; val sc = rememberCoroutineScope()
    val top = Nav.stack.lastOrNull()
    // Cadangan hanya dipakai bila halaman Beranda yang sama masih ada (balik dari profil/post). Masuk baru → urutan baru.
    val cached = remember(filter) { HupsCache.m[filter]?.takeIf { it.scr === top } }
    val items = remember { mutableStateListOf<A>().also { l -> cached?.let { l.addAll(it.items.filter { a -> s.online || s.isOffline(a.id) }) } } }
    val pins = remember { mutableStateListOf<A>() }
    var loading by remember { mutableStateOf(cached == null) }
    var error by remember { mutableStateOf<String?>(null) }
    var next by remember { mutableIntStateOf(cached?.next ?: 0) }
    var busy by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    var newN by remember { mutableIntStateOf(0) }
    val fed = cached != null
    val owner = remember { Any() }
    val ictx = androidx.compose.ui.platform.LocalContext.current
    // Muat gambar post berikutnya lebih dulu supaya tidak abu-abu saat digulir.
    LaunchedEffect(items.size) {
        val il = coil.Coil.imageLoader(ictx)
        for (a in items.take(items.size)) for (u in postMedia((a.text ?: a.desc).trim(), a.media)) if (kindOfUrl(u) == UrlKind.Image) il.enqueue(coil.request.ImageRequest.Builder(ictx).data(if (u.startsWith("/")) Api.base + u else u).build())
    }
    val ls = rememberLazyListState(cached?.idx ?: 0, cached?.off ?: 0)
    DisposableEffect(filter) { onDispose { if (items.isNotEmpty()) HupsCache.m[filter] = HupsCache.E(System.currentTimeMillis(), items.toList(), next, ls.firstVisibleItemIndex, ls.firstVisibleItemScrollOffset, top) } }
    val screen = remember { top }

    var seed by remember(filter) { mutableStateOf(HupsCache.seeds[filter] ?: "") }
    suspend fun load() {
        seed = java.lang.Long.toString(kotlin.random.Random.nextLong(Long.MAX_VALUE), 36).take(8); HupsCache.seeds[filter] = seed
        try {
            val j = Api.req("GET", "/hups?f=$filter&seed=$seed")
            items.clear(); items.addAll((j.optJSONArray("items") ?: org.json.JSONArray()).objects().map { A(it) }); pins.clear(); pins.addAll((j.optJSONArray("pins") ?: org.json.JSONArray()).objects().map { A(it) }); next = j.optInt("next"); error = null
        } catch (e: Exception) { if (!s.online) { items.removeAll { !s.isOffline(it.id) }; pins.clear() }; error = s.err(e) }
        loading = false
    }
    val tick0 = remember { s.hupsTick }
    LaunchedEffect(s.hupsTick) { if (s.hupsTick != tick0 && !loading) { load(); ls.scrollToItem(0) } }
    LaunchedEffect(s.online) { if (!s.online) { items.removeAll { !s.isOffline(it.id) }; pins.clear() } }
    LaunchedEffect(filter) { val c = cached; if (c != null) { items.clear(); items.addAll(c.items.filter { s.online || s.isOffline(it.id) }); next = c.next; loading = false; ls.scrollToItem(c.idx, c.off) } else load() }
    // Real-time: segarkan diam-diam; di paling atas diganti utuh, di bawahnya hanya angka sorot/komentar yang diperbarui.
    LaunchedEffect(filter) {
        while (true) {
            delay(20000)
            if (Nav.stack.lastOrNull() !== screen || loading || busy || more) continue
            busy = true
            try {
                val j = Api.req("GET", "/hups?f=$filter&seed=$seed")
                val fresh = (j.optJSONArray("items") ?: org.json.JSONArray()).objects().map { A(it) }
                j.optJSONArray("pins")?.let { pa -> val np = pa.objects().map { A(it) }; if (np.map { it.id } != pins.map { it.id }) { pins.clear(); pins.addAll(np) } }
                // Daftar tidak pernah diganti sendiri (tarik ke bawah untuk konten baru); hanya angka yang diperbarui.
                var chg = false
                for (f in fresh) for (o in items) if (o.id == f.id && (o.likes != f.likes || o.comments != f.comments || o.liked != f.liked || o.saved != f.saved)) { o.likes = f.likes; o.comments = f.comments; o.liked = f.liked; o.saved = f.saved; o.poll = f.poll; chg = true }
                if (chg) s.poke()
                val top = items.maxOfOrNull { it.created } ?: 0L
                newN = fresh.count { f -> items.none { it.id == f.id } && f.created > top }
            } catch (_: Exception) {}
            busy = false
        }
    }
    // Post yang paling dekat tengah layar menjadi "fokus": bila itu backsound, otomatis diputar; bila bukan, dihentikan.
    LaunchedEffect(filter) {
        while (true) {
            delay(600)
            if (Nav.stack.lastOrNull() !== screen || items.isEmpty()) { if (s.bgmKey != null) s.leaveBgm(owner); continue }
            val li = ls.layoutInfo; val h = li.viewportEndOffset; val mid = h / 2
            val vis = li.visibleItemsInfo.filter { it.offset < h - 40 && it.offset + it.size > 40 }
            val best = vis.minByOrNull { Math.abs(it.offset + it.size / 2 - mid) }?.let { items.getOrNull(it.index) }
            if (best != null && best.bgm && best.files.isNotEmpty()) s.playBgm(best.id, bgmUrl(best), scope = owner)
            else if (s.bgmKey != null) s.leaveBgm(owner)
        }
    }
    DisposableEffect(Unit) { onDispose { s.leave(owner); s.leaveBgm(owner) } }
    LaunchedEffect(ls) {
        snapshotFlow { ls.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (!more && next != 0 && !loading && items.isNotEmpty() && last >= items.size - 3) {
                more = true
                try {
                    val j = Api.req("GET", "/hups?f=$filter&seed=$seed&next=$next")
                    val have = items.map { it.id }.toSet()
                    items.addAll((j.optJSONArray("items") ?: org.json.JSONArray()).objects().map { A(it) }.filter { it.id !in have }); next = j.optInt("next")
                } catch (_: Exception) {}
                more = false
            }
        }
    }

    if (loading) { Loader(); return }
    if (error != null) { Empty(Wi.cloud_off_rounded, error!!, action = { PBtn(s.t("retry"), { loading = true; sc.launch { load() } }, modifier = Modifier.width(160.dp)) }); return }
    LogoRefresh({ load(); ls.scrollToItem(0) }) {
        if (items.isEmpty()) LazyColumn(Modifier.fillMaxSize()) { item { Spacer(Modifier.height(80.dp)); Empty(Wi.forum_outlined, s.t("no_hups"), custom = { HIcon(HK.hups, size = 32.dp, color = sub()) }) } }
        else Box(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), state = ls, contentPadding = PaddingValues(16.dp, if (pins.isEmpty()) 6.dp else 50.dp, 16.dp, 110.dp)) {
                itemsIndexed(items, key = { _, a -> a.id }) { i, a ->
                    val del = { items.removeAll { it.id == a.id }; s.poke(); Unit }
                    if (i < 4 && !fed) In(i) { PostCard(a, scope = owner, onDeleted = del) } else PostCard(a, scope = owner, onDeleted = del)
                }
            }
            if (newN > 0) Box(Modifier.align(Alignment.TopCenter).padding(top = 8.dp).background(ink(), RoundedCornerShape(50)).clickable { newN = 0; sc.launch { load(); ls.scrollToItem(0) } }.padding(16.dp, 10.dp)) { HText(s.t("new_hups").replace("{n}", newN.toString()), 14f, FontWeight.Bold, color = cardC()) }
            PinPill(pins.size) { sc.launch { sheet<Unit>(full = true) { done -> PinSheet(pins.toList(), owner) } } }
        }
    }
}

/** Cadangan daftar Hups di memori (±15 menit): kembali dari profil/post tetap di posisi terakhir. */
object HupsCache {
    class E(val at: Long, val items: List<A>, val next: Int, val idx: Int, val off: Int, val scr: Any? = null)
    val m = HashMap<String, E>()
    val seeds = HashMap<String, String>()
}

/** Daftar post yang disematkan admin (dibuka dari tombol pin yang selalu mengikuti saat menggulir Hups). */
@Composable fun PinSheet(pins: List<A>, owner: Any) {
    Column(Modifier.heightIn(max = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * .72f).dp).verticalScroll(rememberScrollState()).padding(20.dp, 0.dp, 20.dp, 22.dp)) {
        HText(Store.t("pin_title"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 6.dp, bottom = 12.dp))
        for (a in pins) PostCard(a, scope = owner)
    }
}

/** Topik post: label kecil di atas tulisan. */
@Composable fun TopicChip(t: String) {
    if (t.isEmpty()) return
    Row(Modifier.padding(top = 6.dp, end = 8.dp).background(soft(), RoundedCornerShape(12.dp)).padding(10.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Wi.label_outline_rounded, null, Modifier.size(14.dp), tint = sub()); Spacer(Modifier.width(5.dp))
        HText(t, 12.5f, FontWeight.Bold, sub(), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
