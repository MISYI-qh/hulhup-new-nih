package app.misyi.hulhup

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

fun roundMin(x: Long): Long = (x + 59999) / 60000 * 60000
private fun loc() = if (Store.lang == "en") Locale.US else Locale("id", "ID")
fun whenFull(at: Long): String = java.text.SimpleDateFormat("d MMMM yyyy, HH.mm", loc()).format(java.util.Date(at))

/** Saat waktu buka tiba, ambil isi post lalu kembalikan versi terbaru. */
@Composable fun rememberUnlocked(a0: A): A {
    var cur by remember(a0) { mutableStateOf(a0) }
    LaunchedEffect(a0.id, a0.unlockAt, a0.hidden.size) {
        if (a0.unlockAt <= 0 || a0.hidden.isEmpty()) return@LaunchedEffect
        while (true) {
            val w = a0.unlockAt - System.currentTimeMillis()
            if (w > 0) { delay(minOf(w + 400, 30000L)); continue }
            try {
                val j = Api.req("GET", "/posts/${a0.id}")
                val p = j.optJSONObject("post")
                if (p != null) { val txt = j.optString("text", ""); if (txt.isNotEmpty() && !p.has("text")) p.put("text", txt); else if (txt.isNotEmpty()) p.put("text", txt)
                    val n = A(p); if (n.hidden.isEmpty()) { cur = n; return@LaunchedEffect } }
            } catch (_: Exception) {}
            delay(5000)
        }
    }
    return cur
}

private fun hasVisible(a: A) = (a.desc.isNotBlank() || !(a.text ?: "").isBlank() || a.files.isNotEmpty() || a.media.isNotEmpty() || a.poll != null)

@Composable fun LockedParts(a: A) {
    if (a.hidden.isEmpty() || Store.me == null) return
    val s = Store
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(a.unlockAt) { while (true) { delay(if (a.unlockAt - System.currentTimeMillis() < 86400000) 1000 else 30000); now = System.currentTimeMillis() } }
    val left = a.unlockAt - now
    @Composable fun foot() {
        HText(s.t("unlock_at").replace("{w}", whenFull(a.unlockAt)), 13f, FontWeight.Bold, sub())
        if (left > 0) HText(s.t("lock_left").replace("{t}", leftText(left, true)), 13f, FontWeight.Medium, sub())
    }
    if (!hasVisible(a)) {
        Column(Modifier.padding(top = 10.dp, end = 8.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(16.dp, 26.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(64.dp).clip(CircleShape).background(ink()), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Lock, null, Modifier.size(32.dp), tint = bgOf()) }
            HText(if (a.hidden.size > 1) s.t("lock_all") else s.t("lock_${a.hidden[0]}"), 15f, FontWeight.Bold)
            foot()
        }
        return
    }
    a.hidden.forEachIndexed { i, k ->
        val last = i == a.hidden.size - 1
        if (k == "media") Column(Modifier.padding(top = 10.dp, end = 8.dp).fillMaxWidth().height(150.dp).background(soft(), RoundedCornerShape(20.dp)), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Icon(Icons.Rounded.Lock, null, Modifier.size(28.dp), tint = ink()); HText(s.t("lock_media"), 13.5f, FontWeight.Bold, modifier = Modifier.padding(top = 6.dp)); if (last) foot()
        } else Row(Modifier.padding(top = 10.dp, end = 8.dp).fillMaxWidth().background(soft(), RoundedCornerShape(16.dp)).padding(14.dp, 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Rounded.Lock, null, Modifier.size(20.dp), tint = ink())
            Column { HText(s.t("lock_$k"), 14f, FontWeight.Bold); if (last) foot() }
        }
    }
}

@Composable fun UnlockChip(a: A) {
    if (a.unlockAt <= 0) return
    val open = a.unlockAt <= System.currentTimeMillis() && a.hidden.isEmpty()
    if (!open && a.hidden.isNotEmpty() && !hasVisible(a)) return
    Row(Modifier.padding(top = 8.dp, end = 8.dp).background(soft(), RoundedCornerShape(12.dp)).padding(9.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (open) Icons.Rounded.LockOpen else Icons.Rounded.Lock, null, Modifier.size(14.dp), tint = sub()); Spacer(Modifier.width(5.dp))
        HText(Store.t(if (open) "unlocked_at" else "unlock_at").replace("{w}", whenFull(a.unlockAt)), 12f, FontWeight.Bold, sub())
    }
}

/** Pilih tanggal, bulan, tahun, jam, dan menit satu per satu. */
@Composable fun DateTimePick(value: Long, onChange: (Long) -> Unit) {
    val s = Store; val c = Calendar.getInstance().also { it.timeInMillis = value }
    val y = c.get(Calendar.YEAR); val mo = c.get(Calendar.MONTH); val d = c.get(Calendar.DAY_OF_MONTH); val h = c.get(Calendar.HOUR_OF_DAY); val mi = c.get(Calendar.MINUTE)
    fun set(ny: Int = y, nm: Int = mo, nd: Int = d, nh: Int = h, nmi: Int = mi) {
        val k = Calendar.getInstance(); k.clear(); k.set(ny, nm, 1, nh, nmi, 0)
        k.set(Calendar.DAY_OF_MONTH, minOf(nd, k.getActualMaximum(Calendar.DAY_OF_MONTH))); onChange(k.timeInMillis)
    }
    val dim = Calendar.getInstance().also { it.clear(); it.set(y, mo, 1) }.getActualMaximum(Calendar.DAY_OF_MONTH)
    val months = (0 until 12).map { m -> m to java.text.SimpleDateFormat("MMMM", loc()).format(Calendar.getInstance().also { it.clear(); it.set(2000, m, 1) }.time) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DtField(s.t("dt_day"), "$d", 1f, (1..dim).map { it to "$it" }) { set(nd = it) }
            DtField(s.t("dt_month"), months[mo].second, 2.2f, months) { set(nm = it) }
            YearField(s.t("dt_year"), y, 1.3f) { set(ny = it) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DtField(s.t("dt_hour"), "%02d".format(h), 1f, (0..23).map { it to "%02d".format(it) }) { set(nh = it) }
            DtField(s.t("dt_min"), "%02d".format(mi), 1f, (0..59).map { it to "%02d".format(it) }) { set(nmi = it) }
            Spacer(Modifier.weight(2.3f))
        }
    }
}
/** Tahun diketik bebas (4 angka); tidak ada batas atas dari daftar pilihan. */
@Composable private fun RowScope.YearField(label: String, y: Int, w: Float, onPick: (Int) -> Unit) {
    var t by remember(y) { mutableStateOf("$y") }
    Column(Modifier.weight(w)) {
        HText(label, 11.5f, FontWeight.Bold, sub(), modifier = Modifier.padding(start = 6.dp, bottom = 4.dp))
        Box(Modifier.fillMaxWidth().height(46.dp).background(bgOf(), RoundedCornerShape(14.dp)).border(1.6.dp, ink(), RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
            androidx.compose.foundation.text.BasicTextField(t, { v -> val d = v.filter { it.isDigit() }.take(4); t = d; if (d.length == 4 && d.toInt() >= 1970) onPick(d.toInt()) },
                singleLine = true, keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number),
                textStyle = androidx.compose.ui.text.TextStyle(color = ink(), fontSize = 14.5.sp, fontWeight = FontWeight.Bold, textAlign = androidx.compose.ui.text.style.TextAlign.Center, fontFamily = Outfit),
                cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()), modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp))
        }
    }
}
@Composable private fun RowScope.DtField(label: String, value: String, w: Float, items: List<Pair<Int, String>>, onPick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.weight(w)) {
        HText(label, 11.5f, FontWeight.Bold, sub(), modifier = Modifier.padding(start = 6.dp, bottom = 4.dp))
        Box {
            Tap(onTap = { open = true }) {
                Row(Modifier.fillMaxWidth().height(46.dp).background(bgOf(), RoundedCornerShape(14.dp)).border(1.6.dp, ink(), RoundedCornerShape(14.dp)).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                    HText(value, 14.5f, FontWeight.Bold, maxLines = 1); Spacer(Modifier.width(4.dp)); Icon(Icons.Rounded.KeyboardArrowDown, null, Modifier.size(18.dp), tint = ink())
                }
            }
            DropdownMenu(open, { open = false }, Modifier.heightIn(max = 280.dp)) {
                for ((k, l) in items) { val sel = l == value
                    DropdownMenuItem({ HText(l, 14.5f, if (sel) FontWeight.ExtraBold else FontWeight.Normal, if (sel) bgOf() else ink()) }, { open = false; onPick(k) }, Modifier.background(if (sel) ink() else Color.Transparent)) }
            }
        }
    }
}

/** Pilih bagian post yang digembok. */
@Composable fun LockPicker(parts: List<String>, off: androidx.compose.runtime.snapshots.SnapshotStateList<String>) {
    val s = Store
    HText(s.t("lock_title"), 12.5f, FontWeight.Bold, sub(), modifier = Modifier.padding(top = 14.dp, bottom = 6.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        for (k in parts) { val on = k !in off
            Tap(onTap = { if (on) off.add(k) else off.remove(k) }) {
                Row(Modifier.background(if (on) ink() else bgOf(), RoundedCornerShape(17.dp)).padding(11.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (on) Icons.Rounded.Lock else Icons.Rounded.LockOpen, null, Modifier.size(15.dp), tint = if (on) bgOf() else sub()); Spacer(Modifier.width(5.dp)); HText(s.t("lock_p_$k"), 13f, FontWeight.Bold, if (on) bgOf() else sub())
                }
            }
        }
    }
}
