package app.misyi.hulhup

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Riwayat telepon (disimpan server 90 hari): arah, hasil, waktu, dan lama bicara. Sama dengan web/components/callhistory.tsx. */
private class HRow(val id: String, val mine: Boolean, val reason: String, val created: Long, val rang: Boolean, val secs: Long, val peer: Peer)

private fun hrow(j: JSONObject) = HRow(j.str("id"), j.optBoolean("mine"), j.str("reason"), j.optLong("created"), j.optBoolean("rang"), j.optLong("secs"), Peer.of(j.optJSONObject("peer")))

@Composable fun CallHistoryPage(user: String? = null) {
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = Store.t("call_history"))
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (Store.me == null) Empty(Wi.person_outline_rounded, "${Store.t("guest")}\n${Store.t("guest_note")}") else KeyGate { HistoryList(user) }
        }
    }
}

@Composable private fun HistoryList(user: String?) {
    val s = Store; val sc = rememberCoroutineScope()
    var items by remember(user) { mutableStateOf<List<HRow>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var more by remember { mutableStateOf(false) }
    suspend fun load(before: Long = 0L) {
        try {
            val q = listOfNotNull(user?.let { "user=${Chat.enc(it)}" }, if (before > 0) "before=$before" else null).joinToString("&")
            val j = Api.req("GET", "/calls/history" + if (q.isEmpty()) "" else "?$q")
            val l = j.optJSONArray("items").objects().map { hrow(it) }
            items = if (before > 0) (items ?: emptyList()) + l else l
            more = l.size >= 50; err = null
        } catch (e: Exception) { err = Chat.cerr(e) }
    }
    LaunchedEffect(user) { load() }

    fun del(id: String?) = sc.launch {
        if (!confirm(s.t(if (id != null) "call_h_del" else "call_h_del_all"), s.t(if (id != null) "call_h_del_q" else "call_h_del_all_q"), s.t("delete"), danger = true)) return@launch
        try {
            val body = if (id != null) JSONObject().put("ids", org.json.JSONArray().put(id)) else JSONObject().put("all", true).put("user", user ?: "")
            Api.req("POST", "/calls/history/delete", body); load()
        } catch (e: Exception) { toast(Chat.cerr(e), true) }
    }
    val l = items
    if (l == null) {
        if (err != null) Empty(Wi.history_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { load() } }, modifier = Modifier.width(160.dp)) }) else Loader("users")
        return
    }
    if (l.isEmpty()) { Empty(Wi.history_rounded, s.t("call_history_empty")); return }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 40.dp)) {
        item(key = "del-all") {
            Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp), contentAlignment = Alignment.CenterEnd) {
                Tap(onTap = { del(null) }) { HText(s.t("call_h_del_all"), 13.5f, FontWeight.Bold, Heart, modifier = Modifier.padding(4.dp, 8.dp)) }
            }
        }
        items(l, key = { it.id }) { r -> HistoryRow(r) { del(r.id) } }
        if (more) item {
            Tap(Modifier.fillMaxWidth(), onTap = { sc.launch { load(l.last().created) } }) {
                HText(s.t("call_h_more"), 14.5f, FontWeight.Bold, align = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(14.dp))
            }
        }
    }
}

@Composable private fun HistoryRow(r: HRow, onDelete: () -> Unit) {
    val s = Store
    val label = when (r.reason) {
        "rejected" -> s.t("call_h_rejected")
        "busy" -> s.t("call_busy")
        "missed" -> s.t(if (!r.mine) "call_h_missed" else if (r.rang) "call_h_noanswer" else "call_h_unreach")
        else -> s.t(if (r.mine) "call_h_out" else "call_h_in")
    }
    val bad = r.reason == "missed" || r.reason == "rejected" || r.reason == "busy"
    val red = androidx.compose.ui.graphics.Color(0xFFEF4444)
    val time = java.text.SimpleDateFormat("d MMM HH.mm", if (s.lang == "en") java.util.Locale.US else java.util.Locale("id", "ID")).format(java.util.Date(r.created))
    Row(Modifier.fillMaxWidth().padding(20.dp, 10.dp, 12.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Tap(Modifier.weight(1f), .98f, onTap = { go("/chat/${r.peer.username}") }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(r.peer.avatar, r.peer.name, 48.dp); Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    HText(r.peer.name, 16f, FontWeight.Bold, if (r.reason == "missed" && !r.mine) red else ink(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    HText((if (r.mine) "↗ " else "↙ ") + label + if (r.secs > 0) " · ${mmss(r.secs.toInt())}" else "", 13f, color = if (bad) red else sub())
                    HText(time, 12f, color = sub())
                }
            }
        }
        Tap(onTap = { Calls.dial(r.peer.username, r.peer.name, r.peer.avatar) }) {
            Box(Modifier.size(44.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.call_rounded, s.t("call_again"), Modifier.size(22.dp), tint = ink()) }
        }
        Tap(onTap = onDelete) {
            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Icon(Wi.trash_line, s.t("call_h_del"), Modifier.size(21.dp), tint = sub()) }
        }
    }
}
