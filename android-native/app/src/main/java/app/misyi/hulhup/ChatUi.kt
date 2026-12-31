package app.misyi.hulhup

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.composed
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.detectTapGestures
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Ketuk + tekan lama tanpa kehilangan lambda terbaru saat tampilan dirender ulang. */
fun Modifier.tapLong(onTap: () -> Unit, onLong: () -> Unit): Modifier = composed {
    val t by rememberUpdatedState(onTap); val l by rememberUpdatedState(onLong)
    val hap = LocalHapticFeedback.current
    pointerInput(Unit) { detectTapGestures(onLongPress = { hap.performHapticFeedback(HapticFeedbackType.LongPress); l() }, onTap = { t() }) }
}

@Composable fun PeerAvatar(p: Peer, size: Dp, dot: Boolean = true) {
    Box(Modifier.size(size)) {
        Avatar(p.avatar, p.name, size)
        if (dot && p.online && Store.online) Box(Modifier.align(Alignment.BottomEnd).size(size / 4).background(Color(0xFF2FB36A), CircleShape).border(2.dp, bgOf(), CircleShape))
    }
}

/** 1 = ✓ abu (terkirim), 2 = ✓✓ abu (sampai), 3 = ✓✓ hitam (dibaca). */
@Composable fun CTick(n: Int, size: Dp = 15.dp, tint: Color? = null) {
    Icon(if (n <= 1) Wi.tick1_line else Wi.tick2_line, null, Modifier.size(size), tint = tint ?: if (n >= 3) ink() else sub())
}

/** Gerbang kunci Pesan: aktivasi (pertama kali), buka kunci (perangkat baru), atau isi bila sudah siap. */
@Composable fun KeyGate(content: @Composable () -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    val me = s.me?.username
    LaunchedEffect(me) { Chat.loadKey() }
    when (Chat.st) {
        "ready" -> content()
        "none" -> ActivateForm(false, null)
        "locked" -> UnlockForm()
        "error" -> Empty(Wi.cloud_off_rounded, Chat.err, action = { PBtn(s.t("retry"), { sc.launch { Chat.loadKey(true) } }, modifier = Modifier.width(160.dp)) })
        else -> Loader("users")
    }
}

@Composable fun ActivateForm(reset: Boolean, onCancel: (() -> Unit)?) {
    val s = Store; val sc = rememberCoroutineScope()
    var p1 by remember { mutableStateOf("") }; var p2 by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    fun submit() {
        if (busy) return
        if (p1.length < E2e.MIN_PASS) { toast(s.t("chat_e_pw_short"), true); return }
        if (p1 != p2) { toast(s.t("chat_e_pw_diff"), true); return }
        busy = true
        sc.launch { try { Chat.makeKey(p1, reset) } catch (e: Exception) { toast(Chat.cerr(e), true) }; busy = false }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 12.dp, 24.dp, 32.dp)) {
        Box(Modifier.align(Alignment.CenterHorizontally).size(76.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { HIcon(HK.chat, size = 36.dp, color = ink()) }
        Spacer(Modifier.height(16.dp))
        HText(s.t(if (reset) "chat_reset_title" else "chat_act_title"), 22f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        HText(s.t(if (reset) "chat_reset_d" else "chat_act_d"), 14f, color = sub(), align = TextAlign.Center, lh = 1.45f, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(22.dp))
        Field(s.t("chat_pass"), p1, { p1 = it }, secret = true); Spacer(Modifier.height(12.dp))
        Field(s.t("chat_pass2"), p2, { p2 = it }, secret = true)
        HText(s.t("chat_pass_note"), 12.5f, color = sub(), lh = 1.4f, modifier = Modifier.padding(6.dp, 10.dp, 6.dp, 0.dp))
        Row(Modifier.padding(top = 12.dp).fillMaxWidth().background(Heart.copy(alpha = .1f), RoundedCornerShape(18.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.info_outline_rounded, null, Modifier.size(20.dp), tint = Heart); Spacer(Modifier.width(10.dp))
            HText(s.t("chat_forget_warn"), 13f, FontWeight.SemiBold, Heart, lh = 1.35f)
        }
        Spacer(Modifier.height(20.dp))
        PBtn(s.t(if (reset) "chat_reset_btn" else "chat_act_btn"), { submit() }, loading = busy, icon = Wi.lock_rounded)
        if (busy) HText(s.t("chat_busy_key"), 13f, color = sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 12.dp))
        if (onCancel != null && !busy) Tap(Modifier.fillMaxWidth().padding(top = 8.dp), onTap = onCancel) { HText(s.t("cancel"), 14.5f, FontWeight.Bold, sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(12.dp)) }
    }
}

@Composable fun UnlockForm() {
    val s = Store; val sc = rememberCoroutineScope()
    var pass by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }; var reset by remember { mutableStateOf(false) }
    if (reset) { ActivateForm(true) { reset = false }; return }
    fun submit() {
        if (busy || pass.isEmpty()) return
        busy = true
        sc.launch { try { Chat.unlock(pass) } catch (e: Exception) { toast(Chat.cerr(e), true) }; busy = false }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 12.dp, 24.dp, 32.dp)) {
        Box(Modifier.align(Alignment.CenterHorizontally).size(76.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.lock_rounded, null, Modifier.size(34.dp), tint = ink()) }
        Spacer(Modifier.height(16.dp))
        HText(s.t("chat_unlock_title"), 22f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        HText(s.t("chat_unlock_d"), 14f, color = sub(), align = TextAlign.Center, lh = 1.45f, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(22.dp))
        Field(s.t("chat_pass"), pass, { pass = it }, secret = true)
        Spacer(Modifier.height(20.dp))
        PBtn(s.t("chat_unlock_btn"), { submit() }, loading = busy, icon = Wi.lock_open_rounded)
        if (busy) HText(s.t("chat_busy_key"), 13f, color = sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 12.dp))
        if (!busy) Tap(Modifier.fillMaxWidth().padding(top = 8.dp), onTap = {
            sc.launch { if (confirm(s.t("chat_forgot_q"), s.t("chat_forgot_d"), s.t("chat_forgot_yes"), danger = true)) reset = true }
        }) { HText(s.t("chat_forgot"), 14.5f, FontWeight.Bold, sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(12.dp)) }
    }
}

// ───────── daftar chat (tab Pesan di beranda) ─────────
private class CRow(val peer: Peer, val unread: Int, val blocked: Boolean, val preview: String, val mine: Boolean, val tick: Int, val time: Long)

private fun previewOf(last: JSONObject?, now: Long): String {
    if (last == null) return Store.t("chat_none_yet")
    if (last.bool("gone")) return Store.t("chat_deleted")
    if (last.optLong("lock_until") > now) return Store.t("chat_locked")
    if (last.bool("once")) return Store.t("chat_once_p")
    val b = Chat.open1(last.str("env"), last.int("id")) ?: return Store.t("chat_cant_short")
    return Chat.snippet(b).replace('\n', ' ')
}

private suspend fun buildRows(): List<CRow> {
    val items = Api.req("GET", "/chats").users("items")
    return withContext(Dispatchers.Default) {
        val now = System.currentTimeMillis()
        items.map { x ->
            val last = x.optJSONObject("last")
            val vis = last?.optLong("vis") ?: 0L
            CRow(Peer.of(x), x.int("unread"), x.bool("blocked"), previewOf(last, now), last?.bool("mine") == true,
                Chat.tickOf(vis, x.optLong("peer_delivered"), x.optLong("peer_read")), vis)
        }
    }
}

@Composable fun ChatTab() { KeyGate { ChatList() } }

@Composable private fun ChatList() {
    val s = Store; val sc = rememberCoroutineScope()
    val ctx = LocalContext.current; val actv = remember { ctxActivity(ctx) }
    var rows by remember { mutableStateOf<List<CRow>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var sel by remember { mutableStateOf<Set<String>>(emptySet()) }
    var selMode by remember { mutableStateOf(false) }
    @Suppress("UNUSED_EXPRESSION") s.rev

    suspend fun load() {
        try { val r = buildRows(); rows = r; err = null; s.unreadChat = r.sumOf { it.unread } }
        catch (e: Exception) { if (rows == null) err = Chat.cerr(e) }
    }
    LaunchedEffect(Unit) {
        whileResumed(actv) {
            while (true) { load(); delay(12000) }
        }
    }
    BackHandler(enabled = selMode) { selMode = false; sel = emptySet() }
    fun delSel() = sc.launch {
        if (!confirm(s.t("chat_del_title"), s.t("chat_del_chats_q").replace("{n}", "${sel.size}"), s.t("delete"), danger = true)) return@launch
        for (u in sel.toList()) { try { Api.req("POST", "/chats/${Chat.enc(u)}/hide", JSONObject()); s.me?.username?.let { ChatStore.forgetPeer(it, u) } } catch (e: Exception) { toast(Chat.cerr(e), true) } }
        sel = emptySet(); selMode = false; load()
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (selMode) Row(Modifier.fillMaxWidth().height(52.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconBtn(Wi.close_rounded) { selMode = false; sel = emptySet() }
                HText(s.t("chat_n_sel").replace("{n}", "${sel.size}"), 17f, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                IconBtn(Wi.trash_line, color = Heart) { if (sel.isNotEmpty()) delSel() }
            } else Row(Modifier.padding(20.dp, 0.dp, 20.dp, 8.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).height(48.dp).background(soft(), RoundedCornerShape(24.dp)).padding(start = 16.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Wi.search_rounded, null, Modifier.size(20.dp), tint = sub()); Spacer(Modifier.width(10.dp))
                Box(Modifier.weight(1f)) {
                    if (q.isEmpty()) HText(s.t("chat_search"), 15f, color = sub())
                    BasicTextField(q, { q = it }, Modifier.fillMaxWidth(), textStyle = TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), singleLine = true)
                }
                if (q.isNotEmpty()) Tap(onTap = { q = "" }) { Icon(Wi.close_rounded, null, Modifier.size(18.dp), tint = sub()) }
            }
                Spacer(Modifier.width(10.dp))
                Tap(onTap = { go("/calls") }) { Box(Modifier.size(46.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.history_rounded, s.t("call_history"), Modifier.size(22.dp), tint = ink()) } }
            }
            val r = rows
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (r == null) {
                    if (err != null) Empty(Wi.cloud_off_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { load() } }, modifier = Modifier.width(160.dp)) })
                    else Loader("users")
                } else {
                    val shown = if (q.isBlank()) r else r.filter { it.peer.name.contains(q.trim(), true) || it.peer.username.contains(q.trim(), true) || it.preview.contains(q.trim(), true) }
                    if (shown.isEmpty()) Empty(null, s.t(if (r.isEmpty()) "chat_empty" else "chat_no_result"), custom = { HIcon(HK.chat, size = 30.dp, color = sub()) })
                    else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 90.dp)) {
                        items(shown, key = { it.peer.username }) { row ->
                            val on = row.peer.username in sel
                            ChatRowView(row, selMode, on,
                                onTap = {
                                    if (selMode) { sel = if (on) sel - row.peer.username else sel + row.peer.username; if (sel.isEmpty()) selMode = false }
                                    else go("/chat/${row.peer.username}")
                                },
                                onLong = { selMode = true; sel = sel + row.peer.username })
                        }
                    }
                }
            }
        }
        if (!selMode) Box(Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 14.dp)) {
            Tap(onTap = { sc.launch { val u = pickChatUser(); if (u != null) go("/chat/$u") } }) {
                Box(Modifier.size(56.dp).background(btnBg(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.edit_outlined, null, Modifier.size(24.dp), tint = Cream) }
            }
        }
    }
}

@Composable private fun ChatRowView(r: CRow, selMode: Boolean, selected: Boolean, onTap: () -> Unit, onLong: () -> Unit) {
    val s = Store
    val b = r.unread > 0
    // tata letak sama dengan web: jam di pojok kanan, angka belum dibaca di bawahnya
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp).clip(RoundedCornerShape(24.dp)).background(if (b) Brand.copy(alpha = .09f) else Color.Transparent).tapLong(onTap, onLong).padding(horizontal = 12.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
        if (selMode) {
            Box(Modifier.padding(end = 12.dp).size(24.dp).background(if (selected) Brand else Color.Transparent, CircleShape).border(2.dp, if (selected) Brand else sub(), CircleShape), contentAlignment = Alignment.Center) {
                if (selected) Icon(Wi.check_rounded, null, Modifier.size(16.dp), tint = Color.White)
            }
        }
        PeerAvatar(r.peer, 52.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HText(r.peer.name, 16f, if (b) FontWeight.ExtraBold else FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false))
                if (r.peer.verified) Icon(Wi.verified_rounded, null, Modifier.padding(start = 6.dp).size(15.dp), tint = badgeTint(r.peer.username))
            }
            Spacer(Modifier.height(3.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (r.mine) { CTick(r.tick, 15.dp); Spacer(Modifier.width(5.dp)) }
                HText(r.preview, 14f, if (b) FontWeight.Bold else FontWeight.Normal, if (b) ink() else sub(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(horizontalAlignment = Alignment.End) {
            HText(s.`when`(r.time), 12f, if (b) FontWeight.Bold else FontWeight.Medium, if (b) ink() else sub(), maxLines = 1)
            Spacer(Modifier.height(6.dp))
            if (b) Box(Modifier.defaultMinSize(22.dp, 22.dp).background(Brand, CircleShape).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                HText(if (r.unread > 99) "99+" else "${r.unread}", 12f, FontWeight.ExtraBold, Color.White, maxLines = 1)
            } else Spacer(Modifier.height(22.dp))
        }
    }
}

/** Pemilih akun untuk pesan baru (pencarian pengguna seperti halaman Cari). */
suspend fun pickChatUser(): String? = sheet<String> { done -> NewChatBody(done) }

@Composable private fun NewChatBody(done: (String?) -> Unit) {
    val s = Store
    var q by remember { mutableStateOf("") }; var res by remember { mutableStateOf<List<JSONObject>>(emptyList()) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(q) {
        if (q.trim().isEmpty()) { res = emptyList(); return@LaunchedEffect }
        delay(350); busy = true
        try { res = Api.req("GET", "/search?q=" + Chat.enc(q.trim())).users("users").filter { it.str("username") != s.me?.username } } catch (_: Exception) {}
        busy = false
    }
    Column {
        HText(s.t("chat_new"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 10.dp))
        Row(Modifier.fillMaxWidth().height(50.dp).background(soft(), RoundedCornerShape(25.dp)).padding(start = 16.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.search_rounded, null, Modifier.size(20.dp), tint = sub()); Spacer(Modifier.width(10.dp))
            Box(Modifier.weight(1f)) {
                if (q.isEmpty()) HText(s.t("search_hint"), 15f, color = sub())
                BasicTextField(q, { q = it }, Modifier.fillMaxWidth(), textStyle = TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), singleLine = true)
            }
            if (busy) androidx.compose.material3.CircularProgressIndicator(Modifier.size(18.dp), color = ink(), strokeWidth = 2.dp)
        }
        Spacer(Modifier.height(10.dp))
        Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
            for (u in res) Tap(Modifier.fillMaxWidth(), .98f, onTap = { done(u.str("username")) }) {
                Row(Modifier.padding(vertical = 6.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Avatar(u.strN("avatar"), u.str("name"), 44.dp); Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) { HText(u.str("name"), 15.5f, FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis); HText(u.str("username"), 13f, color = sub()) }
                    Icon(Wi.chevron_right_rounded, null, tint = sub())
                }
            }
            if (res.isEmpty() && q.isNotBlank() && !busy) HText(s.t("empty_search"), 14f, color = sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(20.dp))
        }
    }
}

/** Bagikan: kirim ke chat di Hulhup, atau ke aplikasi lain. Tamu / belum ada chat → langsung ke luar. */
suspend fun shareText(text: String) {
    if (Store.me == null) { Plat.share(text); return }
    val chats = try { Api.req("GET", "/chats").users("items").filter { !it.optBoolean("blocked") } } catch (_: Exception) { emptyList() }
    if (chats.isEmpty()) { Plat.share(text); return }
    val out = sheet<Boolean> { done -> ShareBody(text, chats) { done(true) } }
    if (out == true) Plat.share(text)
}

@Composable private fun ShareBody(text: String, chats: List<JSONObject>, outside: () -> Unit) {
    val s = Store
    val sc = rememberCoroutineScope()
    val state = remember { mutableStateMapOf<String, Int>() }
    Column {
        HText(s.t("share_chat"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 10.dp))
        Column(Modifier.heightIn(max = 340.dp).verticalScroll(rememberScrollState())) {
            for (u in chats) {
                val name = u.str("username"); val st = state[name] ?: 0
                Row(Modifier.fillMaxWidth().padding(vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                    Avatar(u.strN("avatar"), u.str("name"), 44.dp); Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) { HText(u.str("name"), 15.5f, FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis); HText(name, 13f, color = sub()) }
                    Tap(onTap = {
                        if (st == 0) { state[name] = 1; sc.launch {
                            try { Outbox.add(name, "text", JSONObject().put("t", "text").put("text", text), JSONObject(), null); state[name] = 2 }
                            catch (e: Exception) { state[name] = 0; toast(s.err(e), bad = true) }
                        } }
                    }) {
                        Box(Modifier.background(if (st == 0) Brand else soft(), RoundedCornerShape(20.dp)).padding(horizontal = 18.dp, vertical = 9.dp)) {
                            HText(s.t(if (st == 2) "sent_title" else if (st == 1) "chat_sending" else "send"), 13.5f, FontWeight.Bold, if (st == 0) Color.White else ink())
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Tap(Modifier.fillMaxWidth(), .98f, onTap = outside) {
            Box(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(14.dp), contentAlignment = Alignment.Center) { HText(s.t("share_outside"), 14.5f, FontWeight.Bold) }
        }
    }
}
