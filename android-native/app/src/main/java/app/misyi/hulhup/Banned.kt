package app.misyi.hulhup

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Ikon takedown: perisai dicoret. */
@Composable fun TakedownIcon(size: Dp = 44.dp) {
    Canvas(Modifier.size(size)) {
        val k = this.size.width / 48f
        val p = Path().apply {
            moveTo(24 * k, 4 * k); lineTo(8 * k, 10 * k); lineTo(8 * k, 22 * k)
            cubicTo(8 * k, 32.4f * k, 14.6f * k, 40.3f * k, 24 * k, 44 * k)
            cubicTo(33.4f * k, 40.3f * k, 40 * k, 32.4f * k, 40 * k, 22 * k)
            lineTo(40 * k, 10 * k); close()
        }
        drawPath(p, Heart.copy(alpha = .14f))
        drawPath(p, Heart, style = Stroke(2.6f * k, join = StrokeJoin.Round))
        drawLine(Heart, Offset(18 * k, 18 * k), Offset(30 * k, 30 * k), 3 * k, StrokeCap.Round)
        drawLine(Heart, Offset(30 * k, 18 * k), Offset(18 * k, 30 * k), 3 * k, StrokeCap.Round)
    }
}

private suspend fun appealSheet(kind: String, id: Int): Boolean = sheet<Boolean> { done ->
    val s = Store; val sc = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    Column {
        HText(s.t("appeal_btn"), 18f, FontWeight.ExtraBold, modifier = Modifier.padding(bottom = 12.dp))
        Box(Modifier.fillMaxWidth().heightIn(min = 120.dp).background(soft(), RoundedCornerShape(18.dp)).padding(14.dp)) {
            if (text.isEmpty()) HText(s.t("appeal_hint"), 15f, color = sub())
            BasicTextField(text, { if (it.length <= 1000) text = it }, Modifier.fillMaxWidth(), textStyle = TextStyle(fontSize = 15.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()))
        }
        Spacer(Modifier.height(12.dp))
        PBtn(s.t("send"), onTap = {
            if (text.isNotBlank() && !busy) { busy = true; sc.launch {
                try { Api.req("POST", "/appeals", JSONObject().put("kind", kind).put("id", id).put("text", text.trim())); toast(s.t("appeal_sent")); done(true) }
                catch (e: Exception) { toast(s.err(e), true); busy = false }
            } }
        }, loading = busy, modifier = Modifier.fillMaxWidth())
    }
} == true

@Composable private fun AppealButton(kind: String, id: Int, state: String) {
    val s = Store; val sc = rememberCoroutineScope()
    var local by remember(kind, id) { mutableStateOf("") }
    val st = local.ifEmpty { state }
    if (st == "open") HText(s.t("appeal_open"), 13.5f, FontWeight.ExtraBold, sub(), align = TextAlign.Center)
    else {
        if (st == "rejected") HText(s.t("appeal_rejected"), 13.5f, color = sub(), align = TextAlign.Center)
        PBtn(s.t("appeal_btn"), onTap = { sc.launch { if (appealSheet(kind, id)) local = "open" } }, ghost = true)
    }
}

@Composable private fun NoticeBox(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxWidth().padding(vertical = 10.dp).background(soft(), RoundedCornerShape(22.dp)).padding(16.dp, 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp), content = content)

/** Pengganti isi postingan/komentar yang di-takedown. */
@Composable fun TakedownCard(td: JSONObject, kind: String, id: Int, mine: Boolean) {
    val s = Store
    NoticeBox {
        TakedownIcon()
        HText(s.t(if (kind == "post") "td_post" else "td_comment"), 15.5f, FontWeight.ExtraBold, align = TextAlign.Center)
        if (mine) {
            val why = td.str("reason")
            if (why.isNotEmpty()) HText("${s.t("reason")}: $why", 13.5f, color = sub(), align = TextAlign.Center)
            val date = SimpleDateFormat("d MMMM yyyy", Locale(if (s.lang == "en") "en" else "id")).format(Date(td.optLong("at") + 30L * 86400000L))
            HText(s.t("td_delete_at").replace("{d}", date), 12.5f, color = sub(), align = TextAlign.Center)
            AppealButton(kind, id, td.str("appeal"))
        }
    }
}

/** Info akun diblokir + tombol banding. */
@Composable fun BanNotice() {
    val s = Store
    val b = s.me?.banned ?: return
    NoticeBox {
        TakedownIcon()
        HText(s.t("ban_title"), 16f, FontWeight.ExtraBold, align = TextAlign.Center)
        val why = b.str("reason")
        if (why.isNotEmpty()) HText("${s.t("reason")}: $why", 14f, align = TextAlign.Center)
        HText(s.t("ban_sub"), 13f, color = sub(), align = TextAlign.Center)
        AppealButton("account", 0, b.str("appeal"))
    }
}

/** Halaman yang tertutup untuk akun diblokir. */
@Composable fun BanPane() = Box(Modifier.fillMaxSize().padding(horizontal = 18.dp), contentAlignment = Alignment.Center) { BanNotice() }
