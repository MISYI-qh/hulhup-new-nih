package app.misyi.hulhup

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Pengaturan satu chat: hapus otomatis, laporan dibaca, kode keamanan, blokir, hapus, bersihkan. */
@Composable fun ChatSettingsPage(user: String) {
    val s = Store; val sc = rememberCoroutineScope()
    @Suppress("UNUSED_EXPRESSION") s.rev
    var peer by remember { mutableStateOf(Peer(user, user, null, false, false)) }
    var loaded by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var ttl by remember { mutableLongStateOf(0L) }
    var receipts by remember { mutableStateOf(true) }
    var byMe by remember { mutableStateOf(false) }
    val path = "/chats/${Chat.enc(user)}"

    suspend fun load() {
        try {
            val j = Api.req("GET", "$path/messages?since=${System.currentTimeMillis()}")
            peer = Peer.of(j.optJSONObject("peer")); byMe = j.bool("blocked_by_me")
            val st = j.optJSONObject("settings")
            ttl = st?.optLong("ttl") ?: 0L; receipts = st?.optBoolean("receipts", true) ?: true
            err = null; loaded = true
        } catch (e: Exception) { err = Chat.cerr(e) }
    }
    LaunchedEffect(user) { load() }

    @Composable fun label(t: String) = HText(t, 13f, FontWeight.Bold, sub(), Modifier.padding(6.dp, 20.dp, 0.dp, 10.dp))
    @Composable fun row(i: androidx.compose.ui.graphics.vector.ImageVector, t: String, c: Color? = null, desc: String? = null, chevron: Boolean = false, f: () -> Unit) = Tap(Modifier.fillMaxWidth(), .98f, onTap = f) {
        Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(22.dp), tint = c ?: ink()); Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) { HText(t, 16f, FontWeight.SemiBold, c ?: ink()); if (desc != null) HText(desc, 12.5f, color = sub()) }
            if (chevron) Icon(Wi.chevron_right_rounded, null, Modifier.size(22.dp), tint = c ?: ink())
        }
    }
    @Composable fun radio(i: androidx.compose.ui.graphics.vector.ImageVector, title: String, desc: String, on: Boolean, f: () -> Unit) = Tap(Modifier.fillMaxWidth(), .98f, onTap = f) {
        Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(22.dp), tint = ink()); Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) { HText(title, 16f, FontWeight.SemiBold); if (desc.isNotEmpty()) HText(desc, 12.5f, color = sub()) }
            Box(Modifier.size(22.dp).border(2.dp, if (on) Brand else sub(), CircleShape), contentAlignment = Alignment.Center) { if (on) Box(Modifier.size(10.dp).background(Brand, CircleShape)) }
        }
    }

    suspend fun setSettings(b: JSONObject) {
        try {
            val j = Api.req("POST", "$path/settings", b)
            val st = j.optJSONObject("settings")
            if (st != null) { ttl = st.optLong("ttl"); receipts = st.optBoolean("receipts", true) }
            toast(s.t("saved"))
        } catch (e: Exception) { toast(Chat.cerr(e), true) }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("chat_settings"))
        if (!loaded) { if (err != null) Empty(Wi.cloud_off_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { load() } }, modifier = Modifier.width(160.dp)) }) else Loader("users") }
        else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(24.dp, 0.dp, 24.dp, 40.dp)) {
            Row(Modifier.padding(top = 4.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                PeerAvatar(peer, 56.dp, dot = false); Spacer(Modifier.width(14.dp))
                Column { HText(s.t("chat_settings"), 18f, FontWeight.ExtraBold); HText(peer.name, 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            label(s.t("chat_auto"))
            radio(Wi.ttl_line, s.t("chat_auto_custom"), if (ttl > 0) s.t("chat_auto_now").replace("{t}", leftText(ttl)) else s.t("chat_auto_custom_d"), ttl > 0) {
                sc.launch {
                    val at = pickWhen(s.t("chat_auto"), s.t("chat_auto_note")) ?: return@launch
                    setSettings(JSONObject().put("ttl", (at - System.currentTimeMillis()).coerceIn(10000L, 30L * 86400000L)))
                }
            }
            radio(Wi.close_rounded, s.t("chat_auto_off"), "", ttl == 0L) { sc.launch { setSettings(JSONObject().put("ttl", 0)) } }
            label(s.t("chat_receipts"))
            Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 14.dp, 16.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Wi.visibility_outlined, null, Modifier.size(22.dp), tint = ink()); Spacer(Modifier.width(14.dp))
                HText(s.t("chat_receipts_d"), 15f, FontWeight.SemiBold, modifier = Modifier.weight(1f)); Spacer(Modifier.width(10.dp))
                Toggle(receipts) { v -> sc.launch { setSettings(JSONObject().put("receipts", v)) } }
            }
            label(s.t("chat_safety"))
            row(Wi.shield_rounded, s.t("chat_safety"), desc = s.t("chat_safety_sub")) {
                sc.launch {
                    try {
                        val pb = Chat.pubOf(user, true).first
                        val code = E2e.safety(E2e.b64(pb), Chat.pub)
                        sheet<Unit> { done -> SafetyBody(peer.name, code) { done(null) } }
                    } catch (e: Exception) { toast(if ((e as? ApiErr)?.code == "no_key") s.t("chat_peer_nokey").replace("{n}", peer.name) else Chat.cerr(e), true) }
                }
            }
            Spacer(Modifier.height(14.dp))
            row(Wi.block_line, s.t(if (byMe) "chat_unblock_n" else "chat_block_n").replace("{n}", peer.name), if (byMe) null else Heart, chevron = true) {
                sc.launch {
                    if (!byMe && !confirm(s.t("chat_block_q").replace("{n}", peer.name), s.t("chat_block_d"), s.t("chat_block_yes"), danger = true)) return@launch
                    try { Api.req(if (byMe) "DELETE" else "POST", "/users/${Chat.enc(user)}/block", if (byMe) null else JSONObject()); byMe = !byMe; toast(s.t(if (byMe) "chat_blocked_done" else "chat_unblocked")) }
                    catch (e: Exception) { toast(Chat.cerr(e), true) }
                }
            }
            row(Wi.trash_line, s.t("chat_delete_chat"), Heart) {
                sc.launch {
                    if (!confirm(s.t("chat_delete_chat"), s.t("chat_delete_chat_q"), s.t("delete"), danger = true)) return@launch
                    try { Api.req("POST", "$path/hide", JSONObject()); Store.me?.username?.let { ChatStore.forgetPeer(it, user) }; Nav.back(); Nav.back() } catch (e: Exception) { toast(Chat.cerr(e), true) }
                }
            }
            row(Wi.refresh_rounded, s.t("chat_clear_chat")) {
                sc.launch {
                    if (!confirm(s.t("chat_clear_chat"), s.t("chat_clear_chat_q"), s.t("chat_clear_yes"), danger = true)) return@launch
                    try { Api.req("POST", "$path/clear", JSONObject()); Store.me?.username?.let { ChatStore.forgetPeer(it, user) }; toast(s.t("chat_cleared")) } catch (e: Exception) { toast(Chat.cerr(e), true) }
                }
            }
        }
    }
}

@Composable private fun SafetyBody(name: String, code: String, close: () -> Unit) {
    val s = Store
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Wi.shield_rounded, null, Modifier.size(36.dp), tint = ink())
        Spacer(Modifier.height(10.dp))
        HText(s.t("chat_safety"), 19f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        HText(s.t("chat_safety_d").replace("{n}", name), 13.5f, color = sub(), align = TextAlign.Center, lh = 1.45f, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(16.dp))
        HText(code, 21f, FontWeight.ExtraBold, align = TextAlign.Center, ls = 1.5f, modifier = Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(20.dp)).padding(16.dp))
        Spacer(Modifier.height(16.dp))
        PBtn(s.t("done"), close)
    }
}

/** Akun yang diblokir (GET /me/blocks) dengan tombol Buka blokir. */
@Composable fun BlockedPage() {
    val s = Store; val sc = rememberCoroutineScope()
    @Suppress("UNUSED_EXPRESSION") s.rev
    var items by remember { mutableStateOf<List<Peer>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        try {
            val j = Api.req("GET", "/me/blocks")
            val a = if (j.has("users")) j.users("users") else j.users("items")
            items = a.map { Peer.of(it) }; err = null
        } catch (e: Exception) { err = Chat.cerr(e) }
    }
    LaunchedEffect(Unit) { if (s.me != null) load() }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("chat_blocked_title"))
        val l = items
        Box(Modifier.weight(1f)) {
            when {
                s.me == null -> Empty(Wi.person_outline_rounded, "${s.t("guest")}\n${s.t("guest_note")}")
                err != null -> Empty(Wi.cloud_off_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { load() } }, modifier = Modifier.width(160.dp)) })
                l == null -> Loader("users")
                l.isEmpty() -> Empty(Wi.block_line, s.t("chat_blocked_none"))
                else -> Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp, 4.dp, 20.dp, 40.dp)) {
                    for (p in l) Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(p.avatar, p.name, 46.dp); Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) { HText(p.name, 16f, FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis); HText(p.username, 13f, color = sub()) }
                        Tap(onTap = { sc.launch { try { Api.req("DELETE", "/users/${Chat.enc(p.username)}/block"); items = items?.filter { it.username != p.username }; toast(s.t("chat_unblocked")) } catch (e: Exception) { toast(Chat.cerr(e), true) } } }) {
                            Box(Modifier.background(ink(), RoundedCornerShape(18.dp)).padding(14.dp, 8.dp)) { HText(s.t("chat_unblock"), 13f, FontWeight.ExtraBold, bgOf()) }
                        }
                    }
                }
            }
        }
    }
}

/** Ganti kata sandi chat: buka dengan yang lama, bungkus ulang dengan yang baru. */
@Composable fun ChatPassPage() {
    val s = Store; val sc = rememberCoroutineScope()
    var o by remember { mutableStateOf("") }; var n by remember { mutableStateOf("") }; var n2 by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("chat_change_pass"))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 8.dp, 24.dp, 40.dp)) {
            Field(s.t("chat_pass_old"), o, { o = it }, secret = true); Spacer(Modifier.height(14.dp))
            Field(s.t("chat_pass_new"), n, { n = it }, secret = true); Spacer(Modifier.height(14.dp))
            Field(s.t("chat_pass2"), n2, { n2 = it }, secret = true)
            HText(s.t("chat_pass_note"), 12.5f, color = sub(), lh = 1.4f, modifier = Modifier.padding(6.dp, 10.dp, 6.dp, 0.dp))
            Spacer(Modifier.height(20.dp))
            PBtn(s.t("save"), {
                if (busy) return@PBtn
                if (n.length < E2e.MIN_PASS) { toast(s.t("chat_e_pw_short"), true); return@PBtn }
                if (n != n2) { toast(s.t("chat_e_pw_diff"), true); return@PBtn }
                busy = true
                sc.launch { try { Chat.changePass(o, n); Nav.back(); toast(s.t("saved")) } catch (e: Exception) { toast(Chat.cerr(e), true); busy = false } }
            }, loading = busy)
            if (busy) HText(s.t("chat_busy_key"), 13f, color = sub(), align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(top = 12.dp))
        }
    }
}
