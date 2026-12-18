package app.misyi.hulhup

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private val badgeCol = mapOf("purple" to Color(0xFF8B5CF6), "blue" to Blue, "orange" to Color(0xFFFF7A1A))

/** Dasbor admin (hanya akun hulhup): Ringkasan, Laporan, Centang, ddouq. Padanan web components/admin.tsx. */
@Composable fun AdminPage() {
    val s = Store; var tab by remember { mutableIntStateOf(0) }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("adm_title"))
        if (s.me?.username != "hulhup") { HText(s.t("adm_only"), 15f, color = sub(), modifier = Modifier.padding(22.dp)); return@Column }
        Row(Modifier.padding(22.dp, 0.dp, 22.dp, 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).border(1.dp, ink().copy(alpha = .16f), RoundedCornerShape(26.dp)).horizontalScroll(rememberScrollState()).padding(4.dp)) {
            for ((i, tk) in listOf("adm_t0", "adm_t1", "adm_t2", "adm_t3", "adm_tpin", "adm_tnotif").withIndex()) Tap(Modifier, .97f, onTap = { tab = i }) {
                Box(Modifier.height(40.dp).padding(horizontal = 4.dp).background(if (tab == i) ink() else Color.Transparent, RoundedCornerShape(22.dp)), contentAlignment = Alignment.Center) {
                    HText(s.t(tk), 12.5f, FontWeight.ExtraBold, if (tab == i) bgOf() else sub(), maxLines = 1, modifier = Modifier.padding(horizontal = 12.dp))
                }
            }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(22.dp, 0.dp, 22.dp, 40.dp)) {
            when (tab) { 0 -> AdminOverview(); 1 -> { AdminReports(); ContentFinder() }; 2 -> AdminBadges(); 3 -> DdouqAccess(); 4 -> AdminPins(); else -> AdminNotify() }
        }
    }
}

@Composable private fun Card(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).border(1.dp, ink().copy(alpha = .14f), RoundedCornerShape(22.dp)).padding(14.dp), content = content)

@Composable private fun Spin() = Box(Modifier.fillMaxWidth().padding(30.dp), contentAlignment = Alignment.Center) { androidx.compose.material3.CircularProgressIndicator(Modifier.size(26.dp), color = ink(), strokeWidth = 2.4.dp) }

@Composable private fun AdminOverview() {
    val s = Store; var d by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(Unit) { try { d = Api.req("GET", "/admin/overview") } catch (e: Exception) { toast(s.err(e), true) } }
    val o = d ?: run { Spin(); return }
    @Composable fun row(k: String, v: String) = Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) { HText(k, 14.5f, color = sub(), modifier = Modifier.weight(1f)); HText(v, 15f, FontWeight.ExtraBold) }
    Card {
        row(s.t("adm_users"), "${o.optInt("users")}"); row(s.t("adm_posts"), "${o.optInt("posts")}")
    }
}

/** Take down: alasan wajib (dikirim ke pemilik lewat notifikasi), lalu konfirmasi. */
private suspend fun takedown(body: JSONObject, done: suspend () -> Unit) {
    val s = Store
    val reason = sheet<String> { fin -> var r by remember { mutableStateOf("") }; Column {
        HText(s.t("adm_reason_t"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 12.dp))
        PField(r, { r = it.take(300) }, s.t("adm_reason_ph"), min = 2, max = 5); Spacer(Modifier.height(14.dp))
        PBtn(s.t("adm_td"), if (r.isBlank()) null else ({ fin(r.trim()) }))
    } }?.trim().orEmpty()
    if (reason.isEmpty()) return
    if (!confirm(s.t("adm_td"), s.t("adm_td_q"), s.t("adm_td"), danger = true)) return
    try { Api.req("POST", "/admin/takedown", body.put("reason", reason)); toast(s.t("adm_td_done")); done() } catch (e: Exception) { toast(s.err(e), true) }
}

@Composable private fun AdminReports() {
    val s = Store; val sc = rememberCoroutineScope()
    var d by remember { mutableStateOf<JSONObject?>(null) }; var ref by remember { mutableStateOf("") }
    suspend fun load() { try { d = Api.req("GET", "/admin/reports") } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(Unit) { load() }
    val o = d ?: run { Spin(); return }
    Card {
        HText(s.t("adm_td_now"), 15.5f, FontWeight.ExtraBold)
        Spacer(Modifier.height(8.dp)); PField(ref, { ref = it }, s.t("adm_td_ph")); Spacer(Modifier.height(10.dp))
        PBtn(s.t("adm_td_btn"), if (ref.isBlank()) null else ({ sc.launch { takedown(JSONObject().put("ref", ref.trim())) { ref = ""; load() } } }))
    }
    val rs = o.optJSONArray("reports") ?: JSONArray()
    if (rs.length() == 0) HText(s.t("adm_no_reports"), 14f, color = sub(), modifier = Modifier.padding(vertical = 10.dp))
    for (i in 0 until rs.length()) {
        val r = rs.getJSONObject(i); val cm = r.optInt("comment"); val post = r.optInt("post")
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HText("${s.t(if (cm != 0) "adm_rep_cmt" else if (post != 0) "adm_rep_post" else "adm_rep_user")} @${r.optString("target")}", 14.5f, FontWeight.ExtraBold, modifier = Modifier.weight(1f))
                HText(s.t("adm_rep_from").replace("{u}", r.optString("reporter").ifEmpty { "?" }), 12f, color = sub())
            }
            val tx = (if (r.isNull("comment_text")) "" else r.optString("comment_text")).ifEmpty { if (r.isNull("post_text")) "" else r.optString("post_text") }
            if (tx.isNotEmpty()) HText(tx, 14.5f, modifier = Modifier.padding(top = 6.dp), maxLines = 6, lh = 20f)
            HText(s.t("adm_rep_why").replace("{r}", r.optString("reason")), 13f, color = sub(), modifier = Modifier.padding(top = 6.dp, bottom = 10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (cm != 0 || post != 0) Box(Modifier.weight(1f)) { PBtn(s.t("adm_td"), { sc.launch { takedown(if (cm != 0) JSONObject().put("comment", cm) else JSONObject().put("audio", post)) { load() } } }) }
                Box(Modifier.weight(1f)) { PBtn(s.t("adm_dismiss"), { sc.launch { try { Api.req("POST", "/admin/reports/${r.optInt("id")}/dismiss"); load() } catch (e: Exception) { toast(s.err(e), true) } } }, ghost = true) }
            }
        }
    }
}

@Composable private fun AdminBadges() {
    val s = Store; val sc = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }; var d by remember { mutableStateOf<JSONObject?>(null) }
    suspend fun load() { try { d = Api.req("GET", "/admin/users?q=${java.net.URLEncoder.encode(q, "UTF-8")}") } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(q) { kotlinx.coroutines.delay(250); load() }
    HText(s.t("adm_badge_note"), 13f, color = sub(), modifier = Modifier.padding(bottom = 10.dp), lh = 18f)
    PField(q, { q = it }, s.t("adm_search")); Spacer(Modifier.height(10.dp))
    val us = d?.optJSONArray("users") ?: run { Spin(); return }
    for (i in 0 until us.length()) {
        val u = us.getJSONObject(i); val cur = if (u.isNull("badge")) null else u.optString("badge").ifEmpty { null }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                HText(u.optString("name"), 15f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, false)); HText("  @${u.optString("username")}", 13.5f, color = sub(), maxLines = 1, modifier = Modifier.weight(1f, false))
                if (cur != null) Icon(Icons.Rounded.Verified, null, Modifier.padding(start = 6.dp).size(16.dp), tint = badgeCol[cur] ?: Blue)
            }
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for ((k, label) in listOf(null to "adm_b_none", "purple" to "adm_b_purple")) {
                    val on = cur == k
                    Tap(onTap = if (on) null else ({ sc.launch {
                        try { Api.req("PUT", "/admin/badge", JSONObject().put("username", u.optString("username")).put("badge", k ?: JSONObject.NULL)); toast(s.t("adm_badge_ok")); s.refresh(); load() } catch (e: Exception) { toast(s.err(e), true) }
                    } })) {
                        Box(Modifier.background(if (on) (badgeCol[k] ?: ink()) else ink().copy(alpha = .08f), RoundedCornerShape(50)).padding(12.dp, 8.dp)) { HText(s.t(label), 12.5f, FontWeight.ExtraBold, if (on) Color.White else ink(), maxLines = 1) }
                    }
                }
            }
            val banned = u.optBoolean("banned")
            Box(Modifier.padding(top = 10.dp)) {
                PBtn(s.t(if (banned) "adm_unban" else "adm_ban"), { sc.launch {
                    val uname = u.optString("username")
                    if (banned) { try { Api.req("POST", "/admin/ban", JSONObject().put("username", uname).put("unban", true)); toast(s.t("adm_unban_done")); load() } catch (e: Exception) { toast(s.err(e), true) }; return@launch }
                    val reason = sheet<String> { fin -> var r by remember { mutableStateOf("") }; Column {
                        HText(s.t("adm_ban") + " @" + uname, 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 12.dp))
                        PField(r, { r = it.take(300) }, s.t("adm_ban_reason"), min = 2, max = 5); Spacer(Modifier.height(14.dp))
                        PBtn(s.t("adm_ban"), if (r.isBlank()) null else ({ fin(r.trim()) }), color = Heart)
                    } }?.trim().orEmpty()
                    if (reason.isEmpty()) return@launch
                    try { Api.req("POST", "/admin/ban", JSONObject().put("username", uname).put("reason", reason)); toast(s.t("adm_ban_done")); load() } catch (e: Exception) { toast(s.err(e), true) }
                } }, ghost = true, fgc = if (banned) null else Heart)
            }
        }
    }
}

/** Cari konten (post/komentar) untuk take down. */
@Composable private fun ContentFinder() {
    val s = Store; val sc = rememberCoroutineScope()
    var kind by remember { mutableStateOf("post") }; var q by remember { mutableStateOf("") }; var items by remember { mutableStateOf<List<JSONObject>?>(null) }
    suspend fun load() { try { val j = Api.req("GET", "/admin/content?kind=$kind&q=${java.net.URLEncoder.encode(q, "UTF-8")}"); items = (j.optJSONArray("items") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } } } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(kind, q) { kotlinx.coroutines.delay(250); load() }
    HText(s.t("adm_find"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(top = 18.dp, bottom = 10.dp))
    Row(Modifier.padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for ((k, l) in listOf("post" to "adm_k_post", "comment" to "adm_k_cmt")) Tap(onTap = { kind = k }) {
            Box(Modifier.background(if (kind == k) ink() else ink().copy(alpha = .08f), RoundedCornerShape(50)).padding(14.dp, 8.dp)) { HText(s.t(l), 13f, FontWeight.ExtraBold, if (kind == k) bgOf() else ink()) }
        }
    }
    PField(q, { q = it }, s.t("adm_find_ph")); Spacer(Modifier.height(10.dp))
    val list = items ?: run { Spin(); return }
    list.forEach { it0 ->
        Card {
            HText("@${it0.optString("user")}", 13.5f, FontWeight.ExtraBold)
            HText(it0.optString("text"), 14.5f, modifier = Modifier.padding(top = 4.dp, bottom = 10.dp), maxLines = 5, lh = 20f)
            if (it0.optBoolean("taken_down")) HText(s.t("adm_taken"), 12.5f, color = sub())
            else PBtn(s.t("adm_td"), { sc.launch { takedown(JSONObject().put(if (kind == "post") "audio" else "comment", it0.optInt("id"))) { load() } } })
        }
    }
}

/** Sematkan post publik di Hups dengan lama bebas; daftar pin aktif + lepas pin. Padanan web Pins(). */
@Composable private fun AdminPins() {
    val sc = rememberCoroutineScope(); val s = Store
    var ref by remember { mutableStateOf("") }; val dur = remember { ExpDraft().also { it.custom = true; it.n = "1"; it.unit = "day" } }
    var items by remember { mutableStateOf<List<JSONObject>?>(null) }
    suspend fun load() { try { items = (Api.req("GET", "/admin/pins").optJSONArray("items") ?: JSONArray()).objects() } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(Unit) { load() }
    Card {
        HText("Sematkan post di Hups", 16f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 8.dp))
        PField(ref, { ref = it }, "Tempel link atau kode post publik", caps = androidx.compose.ui.text.input.KeyboardCapitalization.None); Spacer(Modifier.height(10.dp))
        DurPick(dur); Spacer(Modifier.height(12.dp))
        PBtn("Sematkan", { sc.launch {
            val m = dur.ms() / 60000
            if (ref.isBlank() || m <= 0) { toast("Isi link/kode post dan lama pin", true); return@launch }
            try { Api.req("POST", "/admin/pin", JSONObject().put("ref", ref.trim()).put("minutes", m)); ref = ""; load(); toast("Post disematkan") } catch (e: Exception) { toast(s.err(e), true) }
        } })
    }
    val list = items ?: run { Spin(); return }
    if (list.isEmpty()) HText("Belum ada post yang disematkan.", 14f, color = sub(), modifier = Modifier.padding(vertical = 10.dp))
    list.forEach { x ->
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) { HText("@${x.optString("owner")}", 14.5f, FontWeight.ExtraBold, modifier = Modifier.weight(1f)); HText("sisa " + leftText(x.optLong("pin_until") - System.currentTimeMillis()), 12.5f, color = sub()) }
            HText(x.optString("desc").ifEmpty { "(audio)" }, 14f, color = sub(), modifier = Modifier.padding(top = 6.dp, bottom = 10.dp), maxLines = 4)
            PBtn("Lepas pin", { sc.launch { try { Api.req("POST", "/admin/pin", JSONObject().put("audio", x.optInt("id")).put("unpin", true)); load(); toast("Pin dilepas") } catch (e: Exception) { toast(s.err(e), true) } } }, ghost = true)
        }
    }
}

/** Izin ddouq: hanya akun berizin yang bisa tag @ddouq. Memberi/mencabut izin mengirim notifikasi ke pemilik akun (padanan DdouqAccess di web admin.tsx). */
@Composable private fun DdouqAccess() {
    val s = Store; val sc = rememberCoroutineScope()
    var h by remember { mutableStateOf<JSONObject?>(null) }; var r by remember { mutableStateOf<JSONObject?>(null) }; var q by remember { mutableStateOf("") }
    suspend fun loadH() { try { h = Api.req("GET", "/ddouq/admin") } catch (e: Exception) { toast(s.err(e), true) } }
    suspend fun loadR() { try { r = Api.req("GET", "/admin/users?q=${java.net.URLEncoder.encode(q, "UTF-8")}") } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(Unit) { loadH() }
    LaunchedEffect(q) { kotlinx.coroutines.delay(250); loadR() }
    fun call(body: JSONObject, ok: String) { sc.launch { try { Api.req("POST", "/ddouq/admin/grant", body); toast(ok); loadH(); loadR() } catch (e: Exception) { toast(s.err(e), true) } } }
    @Composable fun chip(label: String, on: Boolean = false, danger: Boolean = false, tap: () -> Unit) = Tap(onTap = tap) {
        Box(Modifier.background(if (on) ink() else if (danger) Heart.copy(alpha = .13f) else bgOf(), RoundedCornerShape(50)).padding(14.dp, 9.dp)) { HText(label, 13f, FontWeight.ExtraBold, if (on) bgOf() else if (danger) Heart else ink(), maxLines = 1) }
    }
    val dl = h?.optDouble("default_limit", 10.0) ?: 10.0; val win = h?.optDouble("window_hours", 24.0) ?: 24.0
    Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(Brush.linearGradient(listOf(Color(0x244C1D95), Color(0x248B5CF6))), RoundedCornerShape(22.dp)).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
        DdouqLogo(56.dp); Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) { HText(s.t("pz_title"), 19f, FontWeight.ExtraBold); HText(s.t("pz_sub"), 13f, color = sub(), modifier = Modifier.padding(top = 3.dp), lh = 18f) }
    }
    HText(s.t("pz_quota").replace("{l}", fmtH(dl)).replace("{w}", fmtH(win)) + " · " + s.t("pz_note"), 12.5f, color = sub(), modifier = Modifier.padding(start = 4.dp, end = 4.dp, bottom = 14.dp), lh = 18f)
    val acc = h?.optJSONArray("access")
    HText(s.t("pz_holders") + (if (acc != null) " · ${acc.length()}" else ""), 16f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 10.dp))
    if (acc == null) Spin() else if (acc.length() == 0) Card { HText(s.t("pz_none"), 14.5f, color = sub(), modifier = Modifier.fillMaxWidth(), align = androidx.compose.ui.text.style.TextAlign.Center) }
    else for (i in 0 until acc.length()) {
        val a = acc.getJSONObject(i); val u = a.optString("username"); val exempt = a.optBoolean("exempt"); val used = a.optDouble("used"); val lim = if (a.isNull("lim")) dl else a.optDouble("lim")
        val pct = if (exempt) 1f else (used / lim).toFloat().coerceIn(0f, 1f)
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) { HText(a.optString("name"), 15f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, false)); HText("  @$u", 13.5f, color = sub(), maxLines = 1, modifier = Modifier.weight(1f, false)) }
            Box(Modifier.padding(top = 10.dp, bottom = 6.dp).fillMaxWidth().height(8.dp).background(bgOf(), RoundedCornerShape(4.dp))) { Box(Modifier.fillMaxWidth(pct).fillMaxHeight().background((if (!exempt && pct > .85f) Heart else Brand).copy(alpha = if (exempt) .45f else 1f), RoundedCornerShape(4.dp))) }
            HText(if (exempt) s.t("pz_used_unl").replace("{u}", fmtH(used)) else s.t("pz_used").replace("{u}", fmtH(used)).replace("{l}", fmtH(lim)), 12.5f, color = sub())
            Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                chip(s.t("pz_unl"), on = exempt) { call(JSONObject().put("username", u).put("exempt", !exempt).put("lim", if (a.isNull("lim")) JSONObject.NULL else a.optInt("lim")), s.t("pz_saved")) }
                chip(s.t("pz_limit")) { sc.launch {
                    val v = sheet<String> { fin -> var t by remember { mutableStateOf(if (a.isNull("lim")) "" else a.optInt("lim").toString()) }; Column {
                        HText(s.t("pz_limit") + " @" + u, 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 12.dp))
                        PField(t, { t = it.filter { c -> c.isDigit() }.take(4) }, s.t("pz_limit_ph")); Spacer(Modifier.height(14.dp))
                        PBtn(s.t("pa_save"), { fin(t) })
                    } } ?: return@launch
                    call(JSONObject().put("username", u).put("exempt", exempt).put("lim", if (v.isBlank()) JSONObject.NULL else v.toInt()), s.t("pz_saved"))
                } }
                chip(s.t("pz_revoke"), danger = true) { sc.launch { if (confirm(s.t("pz_revoke"), s.t("pz_revoke_q").replace("{u}", u), s.t("pz_revoke"), true)) call(JSONObject().put("username", u).put("revoke", true), s.t("pz_ok_revoke")) } }
            }
        }
    }
    HText(s.t("pz_grant"), 16f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, top = 18.dp, bottom = 10.dp))
    PField(q, { q = it }, s.t("pz_search")); Spacer(Modifier.height(10.dp))
    val us = r?.optJSONArray("users") ?: run { Spin(); return }
    for (i in 0 until us.length()) {
        val x = us.getJSONObject(i); if (x.optBoolean("ai") || x.optString("username") == "ddouq" || x.optBoolean("banned") || x.optString("status") != "active") continue
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f)) { HText(x.optString("name"), 15f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, false)); HText("  @${x.optString("username")}", 13.5f, color = sub(), maxLines = 1, modifier = Modifier.weight(1f, false)) }
                chip(s.t("pz_grant"), on = true) { call(JSONObject().put("username", x.optString("username")).put("exempt", false).put("lim", JSONObject.NULL), s.t("pz_ok_grant")) }
            }
        }
    }
}

/** Kirim notifikasi dari admin ke semua akun atau akun tertentu: teks dan/atau media (tautan foto/video). */
@Composable private fun AdminNotify() {
    val s = Store; val sc = rememberCoroutineScope()
    var days by remember { mutableStateOf("") }; var hist by remember { mutableStateOf<JSONArray?>(null) }
    suspend fun loadH() { try { hist = Api.req("GET", "/admin/notify").optJSONArray("items") } catch (_: Exception) {} }
    LaunchedEffect(Unit) { loadH() }
    var all by remember { mutableStateOf(false) }; var to by remember { mutableStateOf("") }; var text by remember { mutableStateOf("") }; var media by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    Card {
        HText("Kirim notifikasi", 15f, FontWeight.ExtraBold)
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((v, l) in listOf(false to "Akun tertentu", true to "Semua akun")) Tap(onTap = { all = v }) { Box(Modifier.background(if (all == v) ink() else bgOf(), RoundedCornerShape(20.dp)).padding(14.dp, 8.dp)) { HText(l, 13.5f, FontWeight.ExtraBold, if (all == v) bgOf() else sub()) } }
        }
        if (!all) { Spacer(Modifier.height(10.dp)); Field("Username (pisahkan koma)", to, { to = it }, max = 600) }
        Spacer(Modifier.height(10.dp)); Field("Teks", text, { text = it }, max = 600, lines = 4)
        Spacer(Modifier.height(10.dp)); Field("Tautan foto/video (satu per baris, opsional)", media, { media = it }, max = 1200, lines = 3)
        Spacer(Modifier.height(10.dp)); Field("Hilang otomatis setelah (hari, kosong = tetap)", days, { days = it.filter { c -> c.isDigit() }.take(3) }, max = 3)
        Spacer(Modifier.height(8.dp))
        PBtn("Unggah foto (maks 4 MB)", {
            sc.launch {
                try {
                    val u = Plat.pickGallery(false) ?: return@launch
                    val b = Store.app.contentResolver.openInputStream(u)?.use { it.readBytes() } ?: return@launch
                    if (b.size > 4 * 1024 * 1024) { toast("Berkas terlalu besar (maks 4 MB)", true); return@launch }
                    val j = Api.raw("/admin/notify/media", b, "application/octet-stream")
                    media = (media.trim() + "\n" + j.optString("url")).trim(); toast("Berkas terunggah")
                } catch (e: Exception) { toast(s.err(e), true) }
            }
        })
        Spacer(Modifier.height(14.dp))
        PBtn("Kirim", {
            busy = true
            sc.launch {
                try {
                    val body = JSONObject().put("text", text.trim()).put("media", JSONArray(media.split(Regex("[\\s,]+")).filter { it.startsWith("http") }))
                    if (days.isNotEmpty()) body.put("days", days.toInt())
                    body.put("to", if (all) "all" else JSONArray(to.split(Regex("[ ,@]+")).filter { it.isNotBlank() }))
                    val j = Api.req("POST", "/admin/notify", body); toast("Terkirim ke ${j.optInt("sent")} akun"); text = ""; media = ""; loadH()
                } catch (e: Exception) { toast(s.err(e), true) }
                busy = false
            }
        }, loading = busy)
    }
    val hs = hist
    if (hs != null && hs.length() > 0) {
        HText("Terkirim", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 8.dp))
        for (i in 0 until hs.length()) {
            val h = hs.getJSONObject(i); val exp = h.optLong("exp")
            Card {
                HText(h.optString("text").ifEmpty { "(media)" }, 14f, maxLines = 3)
                HText("${h.optInt("n")} akun · " + (if (exp > 0) "hilang " + java.text.SimpleDateFormat("d MMM yyyy HH.mm", java.util.Locale("id", "ID")).format(java.util.Date(exp)) else "tidak hilang otomatis"), 12.5f, color = sub(), modifier = Modifier.padding(top = 4.dp, bottom = 10.dp))
                PBtn("Hapus dari semua akun", { sc.launch { try { Api.req("DELETE", "/admin/notify/" + h.optString("batch")); toast("Dihapus"); loadH() } catch (e: Exception) { toast(s.err(e), true) } } })
            }
        }
    }
}
