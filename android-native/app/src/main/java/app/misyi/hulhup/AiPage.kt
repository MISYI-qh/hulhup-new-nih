package app.misyi.hulhup

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject

private fun fmt(n: Double) = if (n == Math.floor(n)) n.toInt().toString() else String.format(java.util.Locale.US, "%.1f", n)

/** Pengaturan AI ddouq: jatah, izin akses (ajukan bila belum punya), dan kepribadian. */
@Composable fun AiPage() {
    val s = Store; val sc = rememberCoroutineScope(); @Suppress("UNUSED_EXPRESSION") s.rev
    var d by remember { mutableStateOf<JSONObject?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var why by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var custom by remember { mutableStateOf("") }
    var editCustom by remember { mutableStateOf(false) }
    suspend fun load() { try { d = Api.req("GET", "/ddouq/status"); custom = d?.optString("custom").orEmpty(); err = null } catch (e: Exception) { err = s.err(e) } }
    fun send(path: String, body: JSONObject, ok: String) = sc.launch {
        busy = true
        try { d = Api.req("POST", path, body); toast(ok) } catch (e: Exception) { toast(s.err(e), true) }
        busy = false
    }
    LaunchedEffect(Unit) { if (s.me != null) load() }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("ai_title"))
        Box(Modifier.weight(1f)) {
            val j = d
            when {
                s.me == null -> Empty(Wi.person_outline_rounded, "${s.t("guest")}\n${s.t("guest_note")}")
                err != null -> Empty(Wi.cloud_off_rounded, err ?: "", action = { PBtn(s.t("retry"), { err = null; sc.launch { load() } }, modifier = Modifier.width(160.dp)) })
                j == null -> Loader("form")
                else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp, 8.dp, 24.dp, 40.dp)) {
                    val access = j.optBoolean("has_access"); val pending = j.optBoolean("requested")
                    Box(Modifier.fillMaxWidth().padding(bottom = 16.dp), contentAlignment = Alignment.Center) { Image(painterResource(R.drawable.ddouq_logo), "ddouq", Modifier.size(72.dp).clip(CircleShape)) }
                    @Composable fun line(k: String, v: String) = Row(Modifier.fillMaxWidth().padding(vertical = 5.dp)) { HText(k, 15f, color = sub(), modifier = Modifier.weight(1f)); HText(v, 15f, FontWeight.Bold) }
                    Column(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 16.dp)) {
                        line(s.t("ai_access"), s.t(if (access) "ai_yes" else if (pending) "ai_wait" else "ai_no"))
                        if (access) {
                            val none = j.isNull("limit"); val reset = j.optLong("reset_at")
                            line(s.t("ai_quota"), if (none) s.t("ai_unlimited") else fmt(j.optDouble("limit")))
                            line(s.t("ai_used"), fmt(j.optDouble("used", 0.0)))
                            if (!none) {
                                line(s.t("ai_left"), fmt(j.optDouble("left", 0.0)))
                                line(s.t("ai_reset"), if (reset > 0) whenText(reset) else s.t("ai_reset_idle"))
                            }
                        }
                    }
                    if (access) {
                        HText(s.t("ph_persona"), 13f, FontWeight.Bold, sub(), Modifier.padding(6.dp, 14.dp, 0.dp, 10.dp))
                        listOf("normal", "ramah", "playful", "jujur", "penjilat", "negatif", "brutal", "custom").forEach { p ->
                            Tap(Modifier.fillMaxWidth(), .98f, onTap = { if (p == "custom") editCustom = true else if (!busy) { editCustom = false; send("/ddouq/persona", JSONObject().put("persona", p), s.t("saved")) } }) {
                                Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(18.dp, 16.dp), verticalAlignment = Alignment.CenterVertically) {
                                    HText(s.t("ph_p_$p"), 16f, FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                    if (j.optString("persona") == p) Icon(Wi.check_circle_rounded, null, Modifier.size(22.dp), tint = acc())
                                }
                            }
                        }
                        if (editCustom || j.optString("persona") == "custom") {
                            Field(s.t("ph_custom_hint"), custom, { custom = it }, max = 300, lines = 3)
                            Spacer(Modifier.height(12.dp))
                            PBtn(s.t("ph_custom_save"), if (custom.isBlank()) null else ({ send("/ddouq/persona", JSONObject().put("persona", "custom").put("custom", custom.trim()), s.t("saved")); Unit }), loading = busy)
                        }
                    } else if (pending) {
                        HText(s.t("ai_wait_note"), 14f, color = sub(), modifier = Modifier.padding(6.dp, 8.dp))
                    } else {
                        Spacer(Modifier.height(4.dp))
                        Field(s.t("ai_why"), why, { why = it }, max = 600, lines = 4)
                        Spacer(Modifier.height(12.dp))
                        PBtn(s.t("ai_ask"), if (why.isBlank()) null else ({ send("/ddouq/request", JSONObject().put("why", why.trim()), s.t("ai_sent")); Unit }), loading = busy)
                    }
                }
            }
        }
    }
}

/** Popup kepribadian ddouq sebuah akun (dari logo ddouq di profil). */
suspend fun ddouqPersonaSheet(user: String, mine: Boolean) {
    val s = Store
    val j = try { Api.req("GET", "/users/$user/ddouq") } catch (e: Exception) { toast(s.err(e), true); return }
    val change = sheet<Boolean> { done ->
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(R.drawable.ddouq_logo), "ddouq", Modifier.size(56.dp).clip(CircleShape))
            Spacer(Modifier.height(12.dp))
            if (!j.optBoolean("allowed")) HText(s.t("dd_denied"), 16f, FontWeight.Bold, align = TextAlign.Center)
            else {
                HText(s.t("dd_title"), 13f, FontWeight.SemiBold, sub())
                Spacer(Modifier.height(4.dp))
                if (!j.optBoolean("has")) HText(s.t("dd_none"), 16f, FontWeight.Bold, align = TextAlign.Center)
                else {
                    HText(s.t("ph_p_" + j.optString("persona")), 22f, FontWeight.ExtraBold)
                    val c = j.optString("custom")
                    if (c.isNotEmpty()) HText(c, 14.5f, color = sub(), align = TextAlign.Center, modifier = Modifier.padding(top = 8.dp))
                }
                if (mine) { Spacer(Modifier.height(16.dp)); PBtn(s.t("dd_change"), { done(true) }) }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
    if (change == true) Nav.go(Screen("/settings/ai") { AiPage() })
}

@Composable fun DdouqBtn(onTap: () -> Unit) = Tap(Modifier.size(48.dp), onTap = onTap) {
    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { Image(painterResource(R.drawable.ddouq_logo), "ddouq", Modifier.size(24.dp).clip(CircleShape)) }
}
