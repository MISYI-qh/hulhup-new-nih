package app.misyi.hulhup

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

private val PURPLE = Color(0xFF8B5CF6)
private fun rp(n: Long) = "Rp" + java.text.NumberFormat.getIntegerInstance(Locale("id", "ID")).format(n)
private fun planName(k: String) = when (k) { "plus" -> "Plus"; "pro" -> "Pro"; else -> "Gratis" }
private fun dtm(ms: Long) = java.text.SimpleDateFormat("d MMMM yyyy, HH.mm", Locale("id", "ID")).format(java.util.Date(ms))
private fun JSONArray.list(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

@Composable private fun PCard(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.padding(bottom = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(16.dp), content = content)

@Composable private fun PriceBlock(c: JSONObject) {
    val disc = c.optLong("discount")
    Column(Modifier.padding(top = 6.dp)) {
        if (disc > 0) androidx.compose.material3.Text(rp(c.optLong("price")), color = sub(), fontSize = 13.sp, fontFamily = Outfit, textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough)
        HText(rp(c.optLong("now")), 18f, FontWeight.ExtraBold)
        if (disc > 0) HText("Hemat ${rp(disc)} · bulan berikutnya ${rp(c.optLong("next"))}", 12.5f, color = sub())
        else if (c.optString("kind") == "plan") HText("Bulan berikutnya ${rp(c.optLong("next"))}", 12.5f, color = sub())
    }
}

/** Halaman paket: masa aktif, sisa kuota & token, daftar paket/top up, dan permintaan. Padanan web components/plan.tsx. */
@Composable fun PlanPage() {
    val s = Store; val sc = rememberCoroutineScope()
    var d by remember { mutableStateOf<JSONObject?>(null) }; var busy by remember { mutableStateOf("") }; var qr by remember { mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null) }
    suspend fun load() { try { d = Api.req("GET", "/me/plan") } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(Unit) { if (s.me != null) load() }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = "Paket")
        val o = d
        if (s.me == null) { HText(s.t("need_login"), 15f, color = sub(), modifier = Modifier.padding(22.dp)); return@Column }
        if (o == null) { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { androidx.compose.material3.CircularProgressIndicator(Modifier.size(26.dp), color = ink(), strokeWidth = 2.4.dp) }; return@Column }
        if (!o.optBoolean("beta")) { HText("Paket Plus dan Pro masih uji coba untuk beberapa akun. Nantikan ya!", 15f, color = sub(), modifier = Modifier.padding(22.dp), lh = 21f); return@Column }
        val plan = o.optString("plan"); val act = plan != "free"
        val pend = (o.optJSONArray("pending") ?: JSONArray()).list()
        fun pending(kind: String, item: String) = pend.any { it.optString("kind") == kind && it.optString("item") == item }
        fun ask(kind: String, item: String) { busy = kind + item; sc.launch { try { Api.req("POST", "/me/plan/request", JSONObject().put("kind", kind).put("item", item)); toast("Permintaan dikirim. Sedang ditinjau."); load() } catch (e: Exception) { toast(s.err(e), true) }; busy = "" } }
        @Composable fun btn(kind: String, item: String, label: String) {
            if (pending(kind, item)) Box(Modifier.background(bgOf(), RoundedCornerShape(22.dp)).padding(16.dp, 10.dp)) { HText("Sedang ditinjau", 13.5f, FontWeight.ExtraBold, sub()) }
            else PBtn(label, { if (busy.isEmpty()) ask(kind, item) }, loading = busy == kind + item)
        }
        val cat = (o.optJSONArray("catalog") ?: JSONArray()).list()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(22.dp, 0.dp, 22.dp, 40.dp)) {
            PCard {
                Row(verticalAlignment = Alignment.CenterVertically) { HText("Paket ${planName(plan)}", 20f, FontWeight.ExtraBold); if (plan == "pro") { Spacer(Modifier.width(6.dp)); Icon(Icons.Rounded.Verified, null, Modifier.size(20.dp), tint = PURPLE) } }
                if (act) {
                    val qo = o.getJSONObject("quota"); val total = qo.optInt("total"); val left = qo.optInt("left")
                    HText("Berakhir ${dtm(o.optLong("ends_at"))} (${o.optInt("days_left")} hari lagi)", 14f, color = sub(), modifier = Modifier.padding(top = 4.dp))
                    if (o.optBoolean("expiring")) Box(Modifier.padding(top = 10.dp).fillMaxWidth().background(Color(0x1FE5484D), RoundedCornerShape(14.dp)).padding(12.dp, 10.dp)) { HText("Paketmu hampir habis. Perpanjang sebelum berakhir supaya sisa kuota terbawa.", 13.5f, FontWeight.Bold, Color(0xFFE5484D)) }
                    HText("Kuota foto/video", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(top = 16.dp))
                    Box(Modifier.padding(top = 8.dp, bottom = 6.dp).fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)).background(bgOf())) { Box(Modifier.fillMaxWidth(if (total > 0) (left.toFloat() / total).coerceIn(0f, 1f) else 0f).fillMaxHeight().background(PURPLE)) }
                    HText("Sisa $left dari $total" + (if (qo.optInt("carry") > 0) " (termasuk ${qo.optInt("carry")} terbawa)" else "") + (if (qo.optInt("extra") > 0) " (+${qo.optInt("extra")} top up)" else ""), 13.5f, color = sub())
                } else HText("Paket gratis: foto/video diperebutkan 1 jatah per 14 hari, ditambah ${o.optJSONObject("tokens")?.optInt("lim", 3) ?: 3} token ddouq." + (if (o.has("expired_at")) " Paket sebelumnya berakhir ${dtm(o.optLong("expired_at"))}." else ""), 14f, color = sub(), modifier = Modifier.padding(top = 4.dp), lh = 20f)
                o.optJSONObject("tokens")?.let { t ->
                    HText("Token tag ddouq", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(top = 16.dp))
                    HText("Sisa ${t.optInt("left")} dari ${t.optInt("lim")} · direset tiap 2 hari" + (if (t.optLong("resets_at") > 0) " (berikutnya ${dtm(t.optLong("resets_at"))})" else ""), 13.5f, color = sub(), modifier = Modifier.padding(top = 4.dp))
                }
            }
            if (act) o.optJSONObject("costs")?.optJSONObject(plan)?.let { c ->
                PCard { HText("Biaya kuota", 15f, FontWeight.ExtraBold); HText("Foto: ${c.optInt("photo")} · Video ≤15 dtk: ${c.optInt("v15")} · ≤30 dtk: ${c.optInt("v30")} · ≤45 dtk: ${c.optInt("v45")}\nVideo maksimal ${o.optInt("max_video_secs")} detik. Hapus post dalam 10 hari: kuota kembali. Lewat itu, kuota hangus.", 13.5f, color = sub(), modifier = Modifier.padding(top = 6.dp), lh = 21f) }
            }
            HText("Pilih paket", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
            for (p in cat.filter { it.optString("kind") == "plan" }) PCard {
                Row(verticalAlignment = Alignment.CenterVertically) { HText(p.optString("label"), 18f, FontWeight.ExtraBold); if (p.optString("key") == "pro") { Spacer(Modifier.width(6.dp)); Icon(Icons.Rounded.Verified, null, Modifier.size(18.dp), tint = PURPLE) } }
                HText("${p.optInt("quota")} kuota foto/video per bulan · ${p.optInt("tokens")} token ddouq per 2 hari" + (if (p.optString("key") == "pro") " · centang ungu" else ""), 13.5f, color = sub(), modifier = Modifier.padding(top = 6.dp), lh = 20f)
                PriceBlock(p)
                Box(Modifier.padding(top = 12.dp)) {
                    if (plan == p.optString("key")) { if (o.optBoolean("expiring") || o.optInt("days_left") <= 15) btn("renew", p.optString("key"), "Perpanjang") else HText("Paket aktif", 14f, FontWeight.Bold, sub()) }
                    else btn("plan", p.optString("key"), if (act) "Ganti ke ${p.optString("label")}" else "Ajukan ${p.optString("label")}")
                }
            }
            if (act) {
                HText("Top up", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
                for (t in cat.filter { it.optString("kind") != "plan" }) PCard { HText(t.optString("label"), 16f, FontWeight.ExtraBold); PriceBlock(t); Box(Modifier.padding(top = 12.dp)) { btn(t.optString("kind"), t.optString("key"), "Ajukan") } }
            }
            if (o.optBoolean("qr")) PCard {
                HText("Pembayaran", 16f, FontWeight.ExtraBold)
                HText("Setelah mengajukan, bayar lewat QR lalu tunggu admin menyetujui.", 13.5f, color = sub(), modifier = Modifier.padding(top = 6.dp, bottom = 10.dp))
                val img = qr
                if (img != null) Image(img, "QR", Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)))
                else PBtn("Tampilkan QR", { sc.launch { try { val b = Api.bytes("/pay/qr"); val bm = b?.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }; if (bm != null) qr = bm.asImageBitmap() else toast("QR belum tersedia", true) } catch (_: Exception) { toast("QR belum tersedia", true) } } })
            }
            HText("Permintaan ditinjau manual oleh admin Hulhup. Fitur ini masih uji coba.", 12.5f, color = sub(), lh = 18f, modifier = Modifier.padding(horizontal = 4.dp))
        }
    }
}

/** Iklan popup saat aplikasi dibuka: isi manfaat paket. Sehari sekali, ada tombol X. */
@Composable fun PlanPopup() {
    val s = Store; var d by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(s.me?.username) {
        if (s.me == null) return@LaunchedEffect
        val sp = Store.app.getSharedPreferences("hulhup", android.content.Context.MODE_PRIVATE)
        val today = java.text.SimpleDateFormat("yyyyMMdd", Locale.US).format(java.util.Date())
        if (sp.getString("plan_pop", "") == today) return@LaunchedEffect
        try { val j = Api.req("GET", "/me/plan"); if (j.optBoolean("beta") && (j.optString("plan") == "free" || j.optBoolean("expiring"))) { d = j; sp.edit().putString("plan_pop", today).apply() } } catch (_: Exception) {}
    }
    val o = d ?: return
    val cat = (o.optJSONArray("catalog") ?: JSONArray()).list()
    val plus = cat.find { it.optString("key") == "plus" }; val pro = cat.find { it.optString("key") == "pro" }
    Box(Modifier.fillMaxSize().background(Color(0x80000000)).padding(20.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.widthIn(max = 380.dp).fillMaxWidth().background(bgOf(), RoundedCornerShape(28.dp)).padding(22.dp)) {
            Column {
                HText(if (o.optBoolean("expiring")) "Paketmu hampir habis" else "Dapatkan lebih banyak di Hulhup", 21f, FontWeight.ExtraBold, modifier = Modifier.padding(end = 40.dp))
                Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (plus != null) HText("Plus · ${plus.optInt("quota")} kuota foto/video, ${plus.optInt("tokens")} token ddouq", 14.5f, color = sub())
                    if (pro != null) HText("Pro · ${pro.optInt("quota")} kuota, ${pro.optInt("tokens")} token, centang ungu", 14.5f, color = sub())
                    HText("Video sampai 45 detik, kuota terbawa saat diperpanjang.", 14.5f, color = sub())
                }
                Box(Modifier.padding(top = 18.dp)) { PBtn(if (o.optBoolean("expiring")) "Perpanjang" else "Lihat paket", { d = null; go("/plan") }) }
            }
            Tap(Modifier.align(Alignment.TopEnd), .9f, onTap = { d = null }) { Box(Modifier.size(36.dp).clip(RoundedCornerShape(18.dp)).background(soft()), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Close, null, Modifier.size(20.dp), tint = ink()) } }
        }
    }
}

@Composable private fun AInput(label: String, value: String, num: Boolean = false, onChange: (String) -> Unit) {
    Column(Modifier.padding(top = 8.dp)) {
        HText(label, 12.5f, color = sub())
        BasicTextField(value, onChange, textStyle = TextStyle(color = ink(), fontSize = 15.sp), cursorBrush = SolidColor(ink()), singleLine = true,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = if (num) androidx.compose.ui.text.input.KeyboardType.Number else androidx.compose.ui.text.input.KeyboardType.Text),
            modifier = Modifier.padding(top = 4.dp).fillMaxWidth().background(bgOf(), RoundedCornerShape(14.dp)).padding(12.dp, 11.dp))
    }
}

/** Tab admin Paket: tinjau permintaan, harga/diskon, akun uji coba, beri paket, tombol QR (unggah gambar QR lewat web). */
@Composable fun PlansAdmin() {
    val s = Store; val sc = rememberCoroutineScope()
    var d by remember { mutableStateOf<JSONObject?>(null) }; var beta by remember { mutableStateOf("") }
    var gu by remember { mutableStateOf("") }; var gp by remember { mutableStateOf("plus") }
    suspend fun load() { try { val j = Api.req("GET", "/admin/plans"); d = j; beta = (j.optJSONArray("beta") ?: JSONArray()).let { a -> (0 until a.length()).joinToString(", ") { a.getString(it) } } } catch (e: Exception) { toast(s.err(e), true) } }
    LaunchedEffect(Unit) { load() }
    fun run(ok: String, fn: suspend () -> Unit) { sc.launch { try { fn(); toast(ok); load() } catch (e: Exception) { toast(s.err(e), true) } } }
    val o = d ?: run { Box(Modifier.fillMaxWidth().padding(30.dp), contentAlignment = Alignment.Center) { androidx.compose.material3.CircularProgressIndicator(Modifier.size(26.dp), color = ink(), strokeWidth = 2.4.dp) }; return }
    val cat = (o.optJSONArray("catalog") ?: JSONArray()).list(); val reqs = (o.optJSONArray("requests") ?: JSONArray()).list()
    HText("Permintaan masuk (${reqs.size})", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 4.dp, 4.dp, 8.dp))
    if (reqs.isEmpty()) PCard { HText("Tidak ada permintaan.", 14f, color = sub()) }
    for (r in reqs) PCard {
        val lbl = cat.find { it.optString("key") == r.optString("item") }?.optString("label") ?: r.optString("item")
        val kind = when (r.optString("kind")) { "plan" -> "Ajukan"; "renew" -> "Perpanjang"; else -> "Top up" }
        HText("${r.optString("name")} @${r.optString("user")}", 15f, FontWeight.ExtraBold)
        HText("$kind $lbl · ${rp(r.optLong("price"))}", 14f, modifier = Modifier.padding(top = 4.dp)); HText(dtm(r.optLong("created")), 12.5f, color = sub())
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PBtn("Setujui", { run("Disetujui") { Api.req("POST", "/admin/plans/requests/${r.optLong("id")}/approve") } })
            PBtn("Tolak", { run("Ditolak") { Api.req("POST", "/admin/plans/requests/${r.optLong("id")}/reject") } }, ghost = true)
        }
    }
    HText("Harga & diskon", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
    for (c in cat) key(c.optString("key"), c.optLong("price"), c.optLong("discount"), c.optString("label")) {
        var label by remember { mutableStateOf(c.optString("label")) }; var price by remember { mutableStateOf(c.optLong("price").toString()) }
        var disc by remember { mutableStateOf(c.optLong("discount").toString()) }; var next by remember { mutableStateOf(if (c.isNull("next")) "" else c.optLong("next").toString()) }
        var quota by remember { mutableStateOf(c.optInt("quota").toString()) }; var tok by remember { mutableStateOf(c.optInt("tokens").toString()) }
        var amt by remember { mutableStateOf(c.optInt("amount").toString()) }; var on by remember { mutableStateOf(c.optBoolean("active")) }
        PCard {
            Row(verticalAlignment = Alignment.CenterVertically) { HText(c.optString("key"), 15f, FontWeight.ExtraBold, modifier = Modifier.weight(1f)); Tap(onTap = { on = !on }) { HText(if (on) "Aktif" else "Nonaktif", 13.5f, FontWeight.ExtraBold, if (on) PURPLE else sub()) } }
            AInput("Nama", label) { label = it }; AInput("Harga asli (Rp)", price, true) { price = it }; AInput("Diskon (Rp)", disc, true) { disc = it }; AInput("Harga bulan berikutnya (Rp)", next, true) { next = it }
            if (c.optString("kind") == "plan") { AInput("Kuota per bulan", quota, true) { quota = it }; AInput("Token ddouq per 2 hari", tok, true) { tok = it } } else AInput("Jumlah yang ditambah", amt, true) { amt = it }
            HText("Tampil ke pengguna: ${rp(((price.toLongOrNull() ?: 0) - (disc.toLongOrNull() ?: 0)).coerceAtLeast(0))}", 12.5f, color = sub(), modifier = Modifier.padding(top = 8.dp))
            Box(Modifier.padding(top = 10.dp)) { PBtn("Simpan", { run("Tersimpan") { Api.req("PUT", "/admin/plans/catalog/${c.optString("key")}", JSONObject().put("label", label).put("price", price.toLongOrNull() ?: 0).put("discount", disc.toLongOrNull() ?: 0).put("next_price", if (next.isBlank()) JSONObject.NULL else (next.toLongOrNull() ?: 0)).put("quota", quota.toIntOrNull() ?: 0).put("tokens", tok.toIntOrNull() ?: 0).put("amount", amt.toIntOrNull() ?: 0).put("active", on)) } }) }
        }
    }
    HText("Akun uji coba", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
    PCard {
        HText("Hanya akun ini yang melihat paket. Pisahkan dengan koma.", 13f, color = sub()); AInput("Akun", beta) { beta = it }
        Box(Modifier.padding(top = 10.dp)) { PBtn("Simpan", { run("Tersimpan") { Api.req("PUT", "/admin/plans/beta", JSONObject().put("users", JSONArray(beta.split(Regex("[ ,]+")).filter { it.isNotBlank() }))) } }) }
    }
    HText("Beri paket langsung", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
    PCard {
        AInput("Username", gu) { gu = it }
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) { for (k in listOf("free", "plus", "pro")) Tap(onTap = { gp = k }) { Box(Modifier.background(if (gp == k) ink() else bgOf(), RoundedCornerShape(20.dp)).padding(14.dp, 8.dp)) { HText(planName(k), 13.5f, FontWeight.ExtraBold, if (gp == k) bgOf() else ink()) } } }
        Box(Modifier.padding(top = 10.dp)) { PBtn("Berikan 30 hari", { run("Paket diberikan") { Api.req("POST", "/admin/plans/grant", JSONObject().put("username", gu.trim().removePrefix("@")).put("plan", gp)) } }) }
    }
    HText("QR pembayaran", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
    PCard {
        HText((if (o.optBoolean("qr_has")) "Gambar QR tersimpan." else "Belum ada gambar (unggah lewat web admin).") + " Tampil ke pengguna hanya kalau dinyalakan.", 13f, color = sub())
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (o.optBoolean("qr_has")) PBtn(if (o.optBoolean("qr_on")) "Sembunyikan" else "Tampilkan", { run(if (o.optBoolean("qr_on")) "QR disembunyikan" else "QR ditampilkan") { Api.req("PUT", "/admin/plans/qr", JSONObject().put("on", !o.optBoolean("qr_on"))) } })
        }
    }
    HText("Paket aktif", 15f, FontWeight.ExtraBold, modifier = Modifier.padding(4.dp, 18.dp, 4.dp, 8.dp))
    for (x in (o.optJSONArray("subs") ?: JSONArray()).list()) PCard { HText("@${x.optString("user")} · ${planName(x.optString("plan"))} · " + (if (x.optBoolean("active")) "sampai " else "habis ") + dtm(x.optLong("end_at")), 13.5f) }
}
