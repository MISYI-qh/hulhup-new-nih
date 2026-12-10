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
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Search
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun jeypDate(ms: Long): String = try { SimpleDateFormat("d MMM yyyy · HH.mm", Locale(if (Store.lang == "en") "en" else "id")).format(Date(ms)) } catch (_: Exception) { "" }

class JeypItem(j: org.json.JSONObject) {
    val id = j.optInt("id"); val title = j.optString("title"); val secs = j.optInt("secs"); val created = j.optLong("created"); val owner = j.optString("owner"); val name = j.optString("name"); val mine = j.optBoolean("mine")
}

/** Muat daftar Jeyp (semua, atau milik satu akun lewat [by]); pasangan (item, offset berikutnya). */
suspend fun loadJeyp(by: String?, q: String, off: Int): Pair<List<JeypItem>, Int> {
    val j = Api.req("GET", "/jeyp?off=$off" + (if (!by.isNullOrBlank()) "&by=" + java.net.URLEncoder.encode(by, "UTF-8") else "") + (if (q.isNotBlank()) "&q=" + java.net.URLEncoder.encode(q.trim(), "UTF-8") else ""))
    return Pair((j.optJSONArray("items") ?: org.json.JSONArray()).objects().map { JeypItem(it) }, j.optInt("next", 0))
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
    DisposableEffect(Unit) { onDispose { Store.stop() } }
    val body: @Composable BoxScope.() -> Unit = {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(20.dp, 6.dp, 20.dp, 110.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item {
                Column(Modifier.padding(bottom = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { HIcon(HK.jeyp, size = 26.dp, color = ink()); Spacer(Modifier.width(10.dp)); HText(s.t("jeyp"), 26f, FontWeight.ExtraBold, ls = -.6f) }
                    HText(s.t("jeyp_sub"), 13.5f, color = sub(), modifier = Modifier.padding(top = 4.dp), lh = 19f)
                }
            }
            item {
                Row(Modifier.fillMaxWidth().padding(bottom = 4.dp).background(soft(), RoundedCornerShape(24.dp)).padding(14.dp, 11.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Search, null, Modifier.size(19.dp), tint = sub()); Spacer(Modifier.width(8.dp))
                    Box(Modifier.weight(1f)) {
                        if (query.isEmpty()) HText(s.t("jeyp_search"), 15f, color = ink().copy(alpha = .35f), maxLines = 1)
                        androidx.compose.foundation.text.BasicTextField(query, { if (it.length <= 60) query = it }, Modifier.fillMaxWidth(), textStyle = androidx.compose.ui.text.TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()), singleLine = true)
                    }
                    if (query.isNotEmpty()) Tap(onTap = { query = "" }) { Icon(Icons.Rounded.Close, null, Modifier.size(18.dp), tint = sub()) }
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

@Composable fun JeypRow(a: JeypItem, onPick: ((JeypItem) -> Unit)?, onDelete: (() -> Unit)? = null) {
    val s = Store
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).border(1.dp, ink().copy(alpha = .1f), RoundedCornerShape(20.dp)).padding(14.dp, 12.dp, 14.dp, 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                HText(a.title, 16f, FontWeight.ExtraBold, maxLines = 2)
                HText("${s.t("jeyp_by")} @${a.owner} · #${a.id}", 12.5f, color = sub(), maxLines = 1, modifier = Modifier.padding(top = 2.dp))
                HText("${s.t("jeyp_in")} ${jeypDate(a.created)}", 12f, color = sub(), maxLines = 1)
            }
            if (onDelete != null && a.mine) Tap(onTap = { onDelete() }) { Icon(Icons.Rounded.Close, null, Modifier.padding(8.dp).size(20.dp), tint = sub()) }
        }
        FileBar(-a.id, "/jeyp/${a.id}/file", a.secs)
        Tap(onTap = { if (onPick != null) onPick(a) else useJeyp(a) }) { Box(Modifier.padding(top = 10.dp).background(ink(), RoundedCornerShape(50)).padding(16.dp, 8.dp)) { HText(s.t(if (onPick != null) "jeyp_use" else "jeyp_use2"), 13.5f, FontWeight.ExtraBold, color = bgOf()) } }
    }
}

/** Pemilih audio dari Jeyp untuk dipakai sebagai backsound. */
suspend fun pickJeyp(): JeypItem? = sheet<JeypItem>(full = true) { done ->
    Column(Modifier.fillMaxWidth().heightIn(min = 420.dp, max = 640.dp)) { JeypFeed { done(it) } }
}
