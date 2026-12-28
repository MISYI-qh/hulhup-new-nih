package app.misyi.hulhup

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Tombol Telepon / VC di header (tahap 2: panggilan aktif). */
const val CALLS_ENABLED = true

private class CItem(val key: String, val sep: Long, val m: Msg?) { var tail = true }

private fun merge(old: List<Msg>, add: List<Msg>): List<Msg> {
    val m = LinkedHashMap<Int, Msg>()
    for (x in old) m[x.id] = x
    for (x in add) m[x.id] = x
    return m.values.sortedWith(compareBy<Msg>({ it.vis }, { it.id }))
}

private fun realMsg(j: JSONObject, kind: String, body: JSONObject, media: String, once: Boolean): Msg {
    val created = j.optLong("created")
    return Msg(j.int("id"), true, kind, created, j.optLong("vis", created), false, 0L, once, false, 0L, j.optLong("expires"), media, CBody(body), true)
}

@Composable fun ChatPage(user: String) {
    val s = Store
    @Suppress("UNUSED_EXPRESSION") s.rev
    LaunchedEffect(s.me?.username) { if (s.me == null) pageFor("/login")?.let { Nav.replace(it) } }
    if (s.me == null) return
    if (Chat.st == "ready") ChatConv(user)
    else Column(Modifier.fillMaxSize()) { TopBar(back = true, title = user); Box(Modifier.weight(1f)) { KeyGate { } } }
}

@Composable private fun MsgActions(m: Msg, mineReact: String, done: (String?) -> Unit) {
    val s = Store
    @Composable fun item(i: androidx.compose.ui.graphics.vector.ImageVector, k: String, id: String) = Tap(Modifier.fillMaxWidth(), .98f, onTap = { done(id) }) {
        Row(Modifier.padding(bottom = 8.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(18.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(22.dp), tint = ink()); Spacer(Modifier.width(14.dp)); HText(s.t(k), 15.5f, FontWeight.SemiBold)
        }
    }
    Column {
        Row(Modifier.fillMaxWidth().padding(bottom = 14.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            for (e in listOf("❤️", "😂", "👍", "😮", "😢", "🙏")) Tap(onTap = { done("r:$e") }) {
                Box(Modifier.size(46.dp).background(if (e == mineReact) Brand.copy(alpha = .22f) else soft(), CircleShape), contentAlignment = Alignment.Center) { HText(e, 24f) }
            }
        }
        item(Wi.reply_line, "chat_reply", "reply")
        if (m.body?.t == "text") item(Wi.content_copy_rounded, "chat_copy", "copy")
    }
}

@Composable private fun ChatMenu(username: String, done: (String?) -> Unit) {
    @Composable fun item(i: androidx.compose.ui.graphics.vector.ImageVector, t: String, id: String) = Tap(Modifier.fillMaxWidth(), .98f, onTap = { done(id) }) {
        Row(Modifier.padding(bottom = 8.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(18.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(22.dp), tint = ink()); Spacer(Modifier.width(14.dp)); HText(t, 15.5f, FontWeight.SemiBold)
        }
    }
    Column {
        HText("@$username", 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 12.dp))
        item(Wi.history_rounded, Store.t("call_history"), "log")
        item(Wi.tune_rounded, Store.t("chat_m_settings"), "set")
        item(Wi.trash_line, Store.t("delete"), "del")
    }
}

@Composable private fun DeleteChoice(canAll: Boolean, done: (String?) -> Unit) {
    val s = Store
    Column {
        HText(s.t("chat_del_title"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 12.dp))
        PBtn(s.t("chat_del_me"), { done("me") }, icon = Wi.trash_line, color = Heart)
        if (canAll) { Spacer(Modifier.height(10.dp)); PBtn(s.t("chat_del_all"), { done("all") }, icon = Wi.trash_line, color = Heart) }
        Spacer(Modifier.height(10.dp))
        PBtn(s.t("cancel"), { done(null) }, ghost = true)
    }
}

@Composable private fun ChatConv(user: String) {
    val s = Store; val sc = rememberCoroutineScope()
    val ctx = LocalContext.current; val act = remember { ctxActivity(ctx) }
    var peer by remember { mutableStateOf(Peer(user, user, null, false, false)) }
    var loaded by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var msgs by remember { mutableStateOf<List<Msg>>(emptyList()) }
    var local by remember { mutableStateOf<List<Msg>>(emptyList()) }
    var pending by remember { mutableStateOf<List<Msg>>(emptyList()) }
    var peerRead by remember { mutableLongStateOf(0L) }
    var peerDel by remember { mutableLongStateOf(0L) }
    var since by remember { mutableLongStateOf(0L) }
    var more by remember { mutableStateOf(false) }
    var loadingOld by remember { mutableStateOf(false) }
    var synced by remember { mutableStateOf(false) }
    var srvMore by remember { mutableStateOf(false) }
    val me = remember { s.me?.username ?: "" }
    var blockedByMe by remember { mutableStateOf(false) }
    var canSend by remember { mutableStateOf(true) }
    var noKey by remember { mutableStateOf(false) }
    var reply by remember { mutableStateOf<Msg?>(null) }
    var selMode by remember { mutableStateOf(false) }
    var sel by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var readMark by remember { mutableLongStateOf(0L) }
    val seq = remember { intArrayOf(0) }
    val opts = remember { ChatOpts() }
    val now = rememberNow(5000)
    val listState = rememberLazyListState()

    suspend fun apply(j: JSONObject, replace: Boolean) {
        peer = Peer.of(j.optJSONObject("peer"))
        blockedByMe = j.bool("blocked_by_me"); canSend = j.bool("can_send")
        val srv = j.users("items")
        Chat.archive(user, srv)
        val items = Chat.mkMsgs(srv)
        if (replace) {
            // 5 terbaru selalu ada di server; yang hilang dari zona itu berarti dihapus. Yang lebih lama bisa jadi cuma sudah dipangkas.
            val vs = items.map { it.vis }.sortedDescending()
            val edge = if (vs.size >= 5) vs[4] else Long.MAX_VALUE
            val ids = items.map { it.id }.toHashSet()
            val lost = msgs.filter { it.vis > edge && it.id !in ids }.map { it.id }
            if (lost.isNotEmpty()) ChatStore.forget(me, user, lost)
            msgs = merge(msgs.filter { it.vis <= edge }, items)
        } else msgs = merge(msgs, items)
        pending = Chat.mkMsgs(j.users("pending"))
        peerRead = j.optLong("peer_read"); peerDel = j.optLong("peer_delivered")
        since = j.optLong("now", System.currentTimeMillis())
        if (synced || replace) ChatStore.setSince(me, user, since)
        loaded = true
    }
    suspend fun markRead() {
        val newest = msgs.filter { !it.mine && it.kind != "react" }.maxOfOrNull { it.vis } ?: return
        if (newest > readMark) {
            readMark = newest
            try { Api.req("POST", "/chats/${Chat.enc(user)}/read", JSONObject()) } catch (_: Exception) { readMark = 0L }
        }
    }
    suspend fun checkKey() {
        try { Chat.pubOf(user, true); noKey = false }
        catch (e: ApiErr) { if (e.code == "no_key") noKey = true }
        catch (_: Exception) {}
    }
    /** Riwayat di HP sebelum [before]: 60 terakhir, dan apakah masih ada yang lebih lama. */
    suspend fun localBefore(before: Long): Pair<List<JSONObject>, Boolean> {
        val all = try { ChatStore.history(me, user).filter { it.optLong("vis") < before } } catch (_: Exception) { emptyList() }
        return Pair(all.takeLast(60), all.size > 60)
    }
    suspend fun loadFirst() {
        val local0 = localBefore(Long.MAX_VALUE)
        if (!loaded && local0.first.isNotEmpty()) { msgs = Chat.mkMsgs(local0.first); more = local0.second; loaded = true }
        try {
            val last = ChatStore.since(me, user)
            val j = Api.req("GET", "/chats/${Chat.enc(user)}/messages")
            srvMore = j.bool("more")
            if (srvMore) msgs = emptyList() // antrean panjang: isi dari server dulu supaya tidak bolong
            apply(j, true); more = srvMore || local0.second; synced = true; err = null
            // hapus-untuk-semua yang terjadi selagi chat tertutup
            if (last > 0) try { apply(Api.req("GET", "/chats/${Chat.enc(user)}/messages?since=${maxOf(1L, last - 2000)}"), false) } catch (_: Exception) {}
            markRead(); checkKey()
        } catch (e: Exception) {
            OfflineSync.cachedPeer(user)?.let { peer = it }
            if (!loaded) err = Chat.cerr(e)
        }
    }
    suspend fun poll() {
        if (!loaded || !synced) { loadFirst(); return }
        if (local.any { it.st == "sending" }) return
        var q = since - 2000L
        val t = System.currentTimeMillis()
        val lk = msgs.filter { it.lockUntil in 1L..t && !it.hasEnv }
        if (lk.isNotEmpty()) q = minOf(q, lk.minOf { it.vis } - 1L)
        try {
            val j = Api.req("GET", "/chats/${Chat.enc(user)}/messages?since=${maxOf(1L, q)}")
            apply(j, false); markRead()
            if (noKey) checkKey()
        } catch (_: Exception) {}
    }
    suspend fun loadOlder() {
        if (loadingOld || !more) return
        val first = msgs.firstOrNull() ?: return
        loadingOld = true
        try {
            var srv = emptyList<JSONObject>()
            if (srvMore || msgs.size < 60) try {
                val j = Api.req("GET", "/chats/${Chat.enc(user)}/messages?before=${first.id}")
                srv = j.users("items"); srvMore = j.bool("more"); Chat.archive(user, srv)
            } catch (_: Exception) {}
            val local1 = localBefore(first.vis)
            val lo = if (srvMore && srv.isNotEmpty()) srv.minOf { it.optLong("vis") } else 0L
            val rows = LinkedHashMap<Int, JSONObject>()
            for (x in local1.first) if (x.optLong("vis") >= lo) rows[x.int("id")] = x
            for (x in srv) rows[x.int("id")] = x
            msgs = merge(msgs, Chat.mkMsgs(rows.values.toList())); more = srvMore || local1.second
        } catch (_: Exception) {}
        loadingOld = false
    }

    LaunchedEffect(user) {
        whileResumed(act) {
            if (!loaded) loadFirst() else poll()
            while (true) { delay(3000); poll() }
        }
    }
    BackHandler(enabled = selMode) { selMode = false; sel = emptySet() }

    // ── kirim ──
    fun enqueue(kind: String, meta: JSONObject, bytes: ByteArray?, prev: Bitmap?, o: JSONObject) {
        val cid = E2e.newCid(); seq[0] = seq[0] + 1; val lid = -seq[0]
        val once = o.optBoolean("once"); val sched = o.has("at")
        val t0 = System.currentTimeMillis()
        var up: Pair<String, String>? = null
        fun put(st: String, retry: (() -> Unit)?) {
            local = local.filter { it.id != lid } + Msg(lid, true, kind, t0, t0, false, 0L, once, false, 0L, 0L, "", CBody(meta), true, st, retry, prev)
        }
        var attempt: () -> Unit = {}
        attempt = {
            put("sending", null)
            sc.launch {
                try {
                    var body = meta; var mid: String? = null
                    if (bytes != null) {
                        val u = up ?: Chat.uploadMedia(user, bytes).also { up = it }
                        mid = u.first; body = JSONObject(meta.toString()).put("media", u.first).put("key", u.second)
                    }
                    val j = Chat.send(user, kind, body, cid, o, mid)
                    Chat.rememberOwn(j.int("id"), body)
                    local = local.filter { it.id != lid }
                    if (!sched) msgs = merge(msgs, listOf(realMsg(j, kind, body, mid ?: "", once))) else poll()
                } catch (e: Exception) {
                    val code = (e as? ApiErr)?.code ?: ""
                    if (code == "no_key") noKey = true
                    toast(Chat.cerr(e), true)
                    if (code == "blocked_by_me" || code == "cant_message" || code == "no_key") { local = local.filter { it.id != lid }; poll() }
                    else put("failed", { attempt() })
                }
            }
        }
        attempt()
    }
    fun optsJson(kind: String): JSONObject {
        val o = JSONObject(); val t = System.currentTimeMillis()
        if (opts.once && (kind == "image" || kind == "audio" || kind == "voice")) o.put("once", true)
        if (opts.lockAt > t) o.put("lock_until", opts.lockAt)
        if (opts.schedAt > t) o.put("at", opts.schedAt)
        if (opts.ttlAt > t) o.put("ttl", (opts.ttlAt - t).coerceIn(10000L, 30L * 86400000L))
        return o
    }
    fun withReply(meta: JSONObject): JSONObject {
        val r = reply
        if (r != null) meta.put("reply", JSONObject().put("id", r.id).put("text", Chat.snippet(r.body).take(140)).put("mine", r.mine)) else meta.put("reply", JSONObject.NULL)
        return meta
    }
    fun sendText(t: String) {
        if (t.isEmpty()) return
        enqueue("text", withReply(JSONObject().put("t", "text").put("text", t)), null, null, optsJson("text"))
        reply = null; opts.clear()
    }
    fun sendMedia(kind: String, meta: JSONObject, bytes: ByteArray, prev: Bitmap?) {
        enqueue(kind, withReply(meta), bytes, prev, optsJson(kind))
        reply = null; opts.clear()
    }

    // ── tampilan ──
    val visible = (msgs.filter { it.kind != "react" && !(it.expires in 1L..now) } + local).sortedWith(compareBy<Msg>({ it.vis }, { it.id }))
    val reacts = remember(msgs) {
        val r = HashMap<Int, HashMap<Boolean, String>>()
        for (m in msgs) {
            val b = m.body
            if (m.kind == "react" && b != null && b.t == "react" && !m.gone) {
                val h = r.getOrPut(b.target) { HashMap() }
                if (b.emoji.isEmpty()) h.remove(m.mine) else h[m.mine] = b.emoji
            }
        }
        r
    }
    val items = ArrayList<CItem>()
    var prevT = 0L
    for (m in visible) {
        if (prevT == 0L || !sameDay(prevT, m.vis)) items.add(CItem("d${m.vis}", m.vis, null))
        items.add(CItem("m${m.id}", 0L, m)); prevT = m.vis
    }
    // jam hanya di pesan terakhir tiap kelompok (ganti pengirim, ganti hari, atau jeda > 5 menit), seperti web
    for (i in items.indices) {
        val m = items[i].m ?: continue
        val nx = items.getOrNull(i + 1)?.m
        items[i].tail = nx == null || nx.mine != m.mine || nx.vis - m.vis > 300000L
    }
    val rev = items.reversed()
    val newestKey = items.lastOrNull()?.key
    val lastMine = visible.lastOrNull()?.mine == true
    LaunchedEffect(newestKey) { if (newestKey != null && (listState.firstVisibleItemIndex <= 2 || lastMine)) listState.animateScrollToItem(0) }

    fun toggle(m: Msg) { sel = if (m.id in sel) sel - m.id else sel + m.id; if (sel.isEmpty()) selMode = false }
    fun react(m: Msg, emoji: String) = sc.launch {
        val cur = reacts[m.id]?.get(true) ?: ""
        val em = if (cur == emoji) "" else emoji
        val body = JSONObject().put("t", "react").put("target", m.id).put("emoji", em)
        try {
            val j = Chat.send(user, "react", body, E2e.newCid())
            Chat.rememberOwn(j.int("id"), body)
            msgs = merge(msgs, listOf(realMsg(j, "react", body, "", false)))
        } catch (ex: Exception) { toast(Chat.cerr(ex), true) }
    }
    fun tapMsg(m: Msg) {
        if (selMode) { toggle(m); return }
        if (m.st.isNotEmpty() || m.gone || m.id <= 0) return
        sc.launch {
            val k = sheet<String> { done -> MsgActions(m, reacts[m.id]?.get(true) ?: "", done) } ?: return@launch
            if (k == "reply") reply = m
            else if (k == "copy") { Plat.copy(m.body?.text ?: ""); toast(s.t("chat_copied")) }
            else if (k.startsWith("r:")) react(m, k.substring(2))
        }
    }
    fun longMsg(m: Msg) { if (!selMode) { selMode = true; sel = setOf(m.id) } else toggle(m) }
    fun delSel() = sc.launch {
        val chosen = visible.filter { it.id in sel }
        if (chosen.isEmpty()) return@launch
        val canAll = chosen.all { it.mine && it.id > 0 && !it.gone && it.st.isEmpty() }
        val k = sheet<String> { done -> DeleteChoice(canAll, done) } ?: return@launch
        val ids = chosen.filter { it.id > 0 }.map { it.id }
        local = local.filter { it.id !in sel }
        if (ids.isNotEmpty()) {
            try {
                Api.req("POST", "/chats/messages/delete", JSONObject().put("ids", JSONArray(ids)).put("scope", k))
                if (k != "all") ChatStore.forget(me, user, ids)
                msgs = if (k == "all") msgs.map { if (it.id in ids) it.copy(gone = true, goneAt = System.currentTimeMillis(), body = null, hasEnv = false) else it } else msgs.filter { it.id !in ids }
            } catch (ex: Exception) { toast(Chat.cerr(ex), true) }
        }
        selMode = false; sel = emptySet()
    }
    fun openImage(m: Msg) = sc.launch {
        val b = m.body ?: return@launch
        val bm = m.prev ?: try { Chat.bitmap(m.media, b.key) } catch (_: Exception) { null }
        if (bm != null) Nav.go(Screen("chat-photo") { ChatPhotoViewer(bm) })
    }
    fun openOnce(m: Msg) { Nav.go(Screen("chat-once") { ChatOnceViewer(m) }) }

    Column(Modifier.fillMaxSize().imePadding()) {
        // header
        if (selMode) Row(Modifier.fillMaxWidth().statusBarsPadding().height(60.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Wi.close_rounded) { selMode = false; sel = emptySet() }
            HText(s.t("chat_n_sel").replace("{n}", "${sel.size}"), 17f, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
            IconBtn(Wi.trash_line, color = Heart) { if (sel.isNotEmpty()) delSel() }
        } else Row(Modifier.fillMaxWidth().statusBarsPadding().height(64.dp), verticalAlignment = Alignment.CenterVertically) {
            IconBtn(Wi.arrow_back_ios_new_rounded) { Nav.back() }
            Tap(Modifier.weight(1f), .98f, onTap = { go("/@$user") }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    PeerAvatar(peer, 40.dp, dot = false); Spacer(Modifier.width(10.dp))
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            HText(peer.name, 17f, FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false))
                            if (peer.verified) Icon(Wi.verified_rounded, null, Modifier.padding(start = 4.dp).size(15.dp), tint = badgeTint(peer.username))
                        }
                        if (peer.online && s.online) HText(s.t("chat_online"), 12.5f, FontWeight.SemiBold, Color(0xFF2FB36A))
                    }
                }
            }
            if (CALLS_ENABLED) {
                Tap(onTap = { Calls.dial(user, peer.name, peer.avatar) }) {
                    Column(Modifier.padding(horizontal = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) { Icon(Wi.phone_line, null, Modifier.size(22.dp), tint = ink()); HText(s.t("chat_call"), 10f, FontWeight.Bold) }
                }
            }
            IconBtn(Wi.more_vert_rounded) {
                sc.launch {
                    when (sheet<String> { done -> ChatMenu(peer.username, done) }) {
                        "log" -> go("/calls/${peer.username}")
                        "set" -> go("/chat/$user/settings")
                        "del" -> { selMode = true; sel = emptySet() }
                    }
                }
            }
        }
        if (pending.isNotEmpty()) Column(Modifier.fillMaxWidth().background(soft()).heightIn(max = 190.dp).verticalScroll(rememberScrollState()).padding(16.dp, 8.dp)) {
            HText(s.t("chat_scheduled"), 12.5f, FontWeight.ExtraBold, sub())
            for (p in pending) Row(Modifier.padding(top = 6.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(Wi.schedule_rounded, null, Modifier.size(18.dp), tint = ink()); Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    HText(Chat.snippet(p.body).ifEmpty { "…" }, 14f, FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    HText(s.t("chat_sched_at").replace("{w}", whenFull(p.vis)), 12f, color = sub())
                }
                Tap(onTap = { sc.launch { try { Api.req("DELETE", "/chats/scheduled/${p.id}"); toast(s.t("chat_sched_cancelled")); poll() } catch (ex: Exception) { toast(Chat.cerr(ex), true) } } }) {
                    HText(s.t("cancel"), 13.5f, FontWeight.ExtraBold, Heart, modifier = Modifier.padding(10.dp))
                }
            }
        }
        // isi
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (!loaded) {
                if (err != null) Empty(Wi.cloud_off_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { loadFirst() } }, modifier = Modifier.width(160.dp)) })
                else Loader("users")
            } else if (visible.isEmpty()) Empty(null, s.t("chat_start"), custom = { HIcon(HK.chat, size = 30.dp, color = sub()) })
            else LazyColumn(Modifier.fillMaxSize(), state = listState, reverseLayout = true, verticalArrangement = Arrangement.Top, contentPadding = PaddingValues(vertical = 8.dp)) {
                items(rev, key = { it.key }) { ci ->
                    val m = ci.m
                    if (m == null) Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) { HText(chatDaySep(ci.sep), 12f, FontWeight.Bold, sub(), Modifier.background(soft(), RoundedCornerShape(14.dp)).padding(12.dp, 5.dp)) }
                    else MsgRow(m, (reacts[m.id]?.values?.toList() ?: emptyList()).filter { it.isNotEmpty() }.distinct(), selMode, m.id in sel,
                        if (m.mine) Chat.tickOf(m.vis, peerDel, peerRead) else 1, now,
                        tail = ci.tail, onTap = { tapMsg(m) }, onLong = { longMsg(m) }, onImage = { openImage(it) }, onOnce = { openOnce(it) })
                }
                if (more) item(key = "more") {
                    LaunchedEffect(msgs.firstOrNull()?.id) { loadOlder() }
                    Box(Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.Center) { androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = ink(), strokeWidth = 2.dp) }
                }
            }
        }
        // bawah
        if (!selMode) when {
            blockedByMe -> Row(Modifier.fillMaxWidth().background(soft()).padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                HText(s.t("chat_you_blocked"), 14f, FontWeight.SemiBold, sub(), modifier = Modifier.weight(1f))
                Tap(onTap = { sc.launch { try { Api.req("DELETE", "/users/${Chat.enc(user)}/block"); poll() } catch (ex: Exception) { toast(Chat.cerr(ex), true) } } }) {
                    Box(Modifier.background(ink(), RoundedCornerShape(18.dp)).padding(16.dp, 9.dp)) { HText(s.t("chat_unblock"), 13.5f, FontWeight.ExtraBold, bgOf()) }
                }
            }
            !canSend -> HText(s.t("chat_cant_send"), 14f, FontWeight.SemiBold, sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().background(soft()).padding(16.dp, 14.dp))
            noKey -> HText(s.t("chat_peer_nokey").replace("{n}", peer.name), 14f, FontWeight.SemiBold, sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().background(soft()).padding(16.dp, 14.dp))
            else -> ChatComposer(opts, reply, { reply = null }, { sendText(it) }, { k, meta, bytes, prev -> sendMedia(k, meta, bytes, prev) })
        }
    }
}
