@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.misyi.hulhup

import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

val Fire = Color(0xFFE8833A)

/**
 * Tarik untuk menyegarkan (LOADING_SPEC §2): isi ikut tertarik dengan offset karet 88*(1-exp(-dy/120)), logo 34 di celah,
 * tahan di 56 minimal 700 ms, kembali 260 ms (cubic-bezier .2,.8,.2,1). Hanya aktif saat isi sudah di paling atas.
 */
@Composable fun LogoRefresh(onRefresh: suspend () -> Unit, content: @Composable BoxScope.() -> Unit) {
    val sc = rememberCoroutineScope(); val d = androidx.compose.ui.platform.LocalDensity.current
    val off = remember { mutableFloatStateOf(0f) }
    val st = remember { floatArrayOf(0f, 0f) } // [0] = tarikan mentah (px), [1] = 1 bila sedang menyegarkan
    val maxPx = with(d) { 88.dp.toPx() }; val armPx = with(d) { 48.dp.toPx() }; val kPx = with(d) { 64.dp.toPx() }; val fadePx = with(d) { 24.dp.toPx() }
    val ease = remember { androidx.compose.animation.core.CubicBezierEasing(.2f, .8f, .2f, 1f) }
    fun rubber(dy: Float) = maxPx * (1f - kotlin.math.exp(-dy / kPx))
    fun anim(to: Float) = sc.launch { androidx.compose.animation.core.animate(off.floatValue, to, animationSpec = androidx.compose.animation.core.tween(260, easing = ease)) { v, _ -> off.floatValue = v } }
    val conn = remember {
        object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
            override fun onPreScroll(available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                if (st[1] > 0f || source != androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput) return androidx.compose.ui.geometry.Offset.Zero
                if (st[0] > 0f && available.y < 0f) { val take = kotlin.math.max(available.y, -st[0]); st[0] += take; off.floatValue = rubber(st[0]); return androidx.compose.ui.geometry.Offset(0f, take) }
                return androidx.compose.ui.geometry.Offset.Zero
            }
            override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
                if (st[1] > 0f || source != androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput) return androidx.compose.ui.geometry.Offset.Zero
                if (available.y > 0f && kotlin.math.abs(available.y) > kotlin.math.abs(available.x)) { st[0] += available.y; off.floatValue = rubber(st[0]); return androidx.compose.ui.geometry.Offset(0f, available.y) }
                return androidx.compose.ui.geometry.Offset.Zero
            }
            override suspend fun onPreFling(available: androidx.compose.ui.unit.Velocity): androidx.compose.ui.unit.Velocity {
                if (st[1] > 0f || st[0] <= 0f) return androidx.compose.ui.unit.Velocity.Zero
                val release = off.floatValue; st[0] = 0f
                if (release >= armPx) {
                    st[1] = 1f
                    sc.launch {
                        androidx.compose.animation.core.animate(release, armPx, animationSpec = androidx.compose.animation.core.tween(260, easing = ease)) { v, _ -> off.floatValue = v }
                        val t0 = System.currentTimeMillis()
                        try { onRefresh() } catch (_: Exception) {}
                        val rest = 700 - (System.currentTimeMillis() - t0); if (rest > 0) kotlinx.coroutines.delay(rest)
                        androidx.compose.animation.core.animate(armPx, 0f, animationSpec = androidx.compose.animation.core.tween(260, easing = ease)) { v, _ -> off.floatValue = v }
                        st[1] = 0f
                    }
                } else anim(0f)
                return available
            }
        }
    }
    val showLogo by remember { derivedStateOf { off.floatValue > 1f } }
    Box(Modifier.fillMaxSize().nestedScroll(conn)) {
        if (showLogo) Box(Modifier.align(Alignment.TopCenter).graphicsLayer {
            val o = off.floatValue
            translationY = o / 2f - size.height / 2f
            alpha = kotlin.math.min(1f, o / fadePx)
            val k = .6f + .4f * kotlin.math.min(1f, o / armPx); scaleX = k; scaleY = k
        }) { LogoLoop(34.dp) }
        Box(Modifier.fillMaxSize().graphicsLayer { translationY = off.floatValue }) { content() }
    }
}

fun JSONObject.users(k: String): List<JSONObject> = optJSONArray(k)?.objects() ?: emptyList()

// ───────── teks ─────────
@Composable fun TextPage(title: String, body: String) = Column(Modifier.fillMaxSize()) {
    TopBar(back = true, title = title)
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(24.dp, 8.dp, 24.dp, 40.dp)) { In(0) { HText(body, 16f, lh = 27.2f) } }
}

// ───────── masuk / daftar ─────────
@Composable fun AuthPage() {
    val s = Store; val sc = rememberCoroutineScope()
    var reg by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }; var user by remember { mutableStateOf("") }; var pw by remember { mutableStateOf("") }; var age by remember { mutableStateOf("") }; var email by remember { mutableStateOf("") }
    var gTok by remember { mutableStateOf<String?>(null) }
    suspend fun fin(rj: JSONObject) { if (rj.optString("recovery").isNotEmpty()) showRecoveryCode(rj.optString("recovery")); Nav.back(); toast("${s.t("welcome")}, ${s.me!!.name}") }
    fun goG() {
        busy = true
        sc.launch {
            try {
                val tk = Plat.googleToken()
                val j = s.authG(JSONObject().put("token", tk))
                if (j.optBoolean("need_signup")) { gTok = tk; name = j.optString("name"); busy = false } else fin(j)
            } catch (e: Plat.GoogleCancel) { busy = false } catch (e: Exception) { toast(if (e is ApiErr) s.err(e) + " (" + e.code + ")" else s.t("e_bad_google") + " (" + e.javaClass.simpleName + ": " + (e.message ?: "").take(90) + ")", true); busy = false }
        }
    }
    fun goReg() {
        busy = true
        sc.launch { try { fin(s.authG(JSONObject().put("token", gTok).put("name", name).put("username", user).put("birth", age))) } catch (e: Exception) { toast(s.err(e), true); busy = false } }
    }
    fun go() {
        busy = true
        sc.launch {
            try {
                if (reg) {
                    val rj = s.auth("/register", JSONObject().put("name", name).put("username", user).put("password", pw).put("birth", age).put("email", email.trim()))
                    showRecoveryCode(rj.optString("recovery"))
                } else s.auth("/login", JSONObject().put("username", user).put("password", pw))
                Nav.back(); toast("${s.t("welcome")}, ${s.me!!.name}")
            } catch (e: Exception) { toast(s.err(e), true); busy = false }
        }
    }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, center = { HBrand() })
        if (gTok != null) Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 12.dp, 24.dp, 40.dp)) {
            HText(s.t("google_signup_note"), 15f, color = sub(), lh = 21f); Spacer(Modifier.height(16.dp))
            Field(s.t("name"), name, { name = it }, max = 40); Spacer(Modifier.height(16.dp))
            Field(s.t("username"), user, { user = it }, max = 20); Spacer(Modifier.height(16.dp))
            BirthField(s.t("age"), age) { age = it }
            Spacer(Modifier.height(28.dp)); PBtn(s.t("register"), { goReg() }, loading = busy)
            Box(Modifier.fillMaxWidth().padding(top = 14.dp), contentAlignment = Alignment.Center) { Tap(onTap = { gTok = null }) { HText(s.t("cancel"), 15f, FontWeight.Bold, acc(), Modifier.padding(8.dp)) } }
        } else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 12.dp, 24.dp, 40.dp)) {
            In(0) { Seg(listOf(false to s.t("login"), true to s.t("register")), reg) { reg = it } }
            Spacer(Modifier.height(24.dp))
            Column(Modifier.animateContentSize(tween(320, easing = FastOutSlowInEasing))) {
                if (reg) { Field(s.t("name"), name, { name = it }, max = 40); Spacer(Modifier.height(16.dp)) }
                Field(if (reg) s.t("username") else s.t("user_or_email"), user, { user = it }, max = if (reg) 20 else 254)
                Spacer(Modifier.height(16.dp))
                Field(s.t("password"), pw, { pw = it }, secret = true)
                if (reg) HText(s.t("pw_not_email"), 12.5f, FontWeight.ExtraBold, Heart, modifier = Modifier.padding(top = 6.dp))
                if (reg) { Spacer(Modifier.height(16.dp)); Field(s.t("email"), email, { email = it }, max = 120); Spacer(Modifier.height(16.dp)); BirthField(s.t("age"), age) { age = it } }
            }
            Spacer(Modifier.height(28.dp))
            PBtn(if (reg) s.t("register") else s.t("login"), { go() }, loading = busy)
            if (!reg) Box(Modifier.fillMaxWidth().padding(top = 14.dp), contentAlignment = Alignment.Center) {
                Tap(onTap = { go("/recover") }) { HText(s.t("forgot"), 15f, FontWeight.Bold, acc(), Modifier.padding(8.dp)) }
            }
            Row(Modifier.fillMaxWidth().padding(top = 22.dp, bottom = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f).height(1.dp).background(ink().copy(alpha = .15f))); HText(s.t("or"), 13f, color = sub(), modifier = Modifier.padding(horizontal = 12.dp)); Box(Modifier.weight(1f).height(1.dp).background(ink().copy(alpha = .15f)))
            }
            Tap(Modifier.fillMaxWidth(), .98f, onTap = { if (!busy) goG() }) {
                Row(Modifier.fillMaxWidth().height(52.dp).border(1.5.dp, ink().copy(alpha = .18f), RoundedCornerShape(26.dp)), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                    GoogleG(20.dp)
                    Spacer(Modifier.width(10.dp)); HText(s.t("google_continue"), 15f, FontWeight.Bold)
                }
            }
        }
    }
}

// ───────── lupa kata sandi ─────────
@Composable fun RecoverPage() {
    val s = Store; val sc = rememberCoroutineScope()
    var mode by remember { mutableIntStateOf(0) }; var step by remember { mutableIntStateOf(0) }
    var user by remember { mutableStateOf("") }; var code by remember { mutableStateOf("") }; var pw by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("recover_title"))
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(24.dp, 8.dp, 24.dp, 40.dp)) {
            Seg(listOf(0 to "Email", 1 to s.t("recovery_code")), mode) { mode = it }
            Spacer(Modifier.height(16.dp))
            if (mode == 0) {
                Field(s.t("forgot_id"), user, { user = it }, max = 120)
                if (step == 1) {
                    Spacer(Modifier.height(16.dp)); Field(s.t("forgot_code"), code, { code = it }, max = 6)
                    Spacer(Modifier.height(16.dp)); Field(s.t("forgot_new"), pw, { pw = it }, secret = true)
                    HText(s.t("pw_not_email"), 12.5f, FontWeight.ExtraBold, Heart, modifier = Modifier.padding(top = 6.dp))
                }
                Spacer(Modifier.height(24.dp))
                if (step == 0) PBtn(s.t("forgot_send"), {
                    busy = true
                    sc.launch { try { Api.req("POST", "/password/forgot", JSONObject().put("id", user)); toast(s.t("forgot_sent")); step = 1 } catch (e: Exception) { toast(s.err(e), true) }; busy = false }
                }, loading = busy) else {
                    PBtn(s.t("forgot_reset"), {
                        busy = true
                        sc.launch { try { Api.req("POST", "/password/reset", JSONObject().put("id", user).put("code", code).put("new", pw)); toast(s.t("forgot_done")); Nav.back() } catch (e: Exception) { toast(s.err(e), true); busy = false } }
                    }, loading = busy)
                    Spacer(Modifier.height(10.dp))
                    PBtn(s.t("forgot_send"), {
                        sc.launch { try { Api.req("POST", "/password/forgot", JSONObject().put("id", user)); toast(s.t("forgot_sent")) } catch (e: Exception) { toast(s.err(e), true) } }
                    }, ghost = true)
                }
            } else {
                HText(s.t("recover_hint"), 15f, color = sub(), lh = 21.7f)
                Spacer(Modifier.height(20.dp)); Field(s.t("username"), user, { user = it }, max = 20)
                Spacer(Modifier.height(16.dp)); Field(s.t("recovery_code"), code, { code = it }, max = 14)
                Spacer(Modifier.height(16.dp)); Field(s.t("new_password"), pw, { pw = it }, secret = true)
                Spacer(Modifier.height(28.dp))
                PBtn(s.t("recover_do"), {
                    busy = true
                    sc.launch {
                        try {
                            val j = Api.req("POST", "/recover", JSONObject().put("username", user).put("code", code).put("password", pw))
                            showRecoveryCode(j.optString("recovery"), fresh = true); Nav.back(); toast(s.t("recover_ok"))
                        } catch (e: Exception) { toast(s.err(e), true); busy = false }
                    }
                }, loading = busy)
            }
        }
    }
}

/** Tampilkan kode pemulihan (hanya sekali) dengan tombol salin. */
suspend fun showRecoveryCode(code: String, fresh: Boolean = false) {
    val s = Store
    sheet<Unit> { done ->
        Column {
            HText(s.t(if (fresh) "rec_new" else "rec_show_title"), 18f, FontWeight.ExtraBold)
            Spacer(Modifier.height(8.dp)); HText(s.t("rec_show_note"), 15f, color = sub(), lh = 21f)
            Spacer(Modifier.height(16.dp))
            Box(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(vertical = 18.dp), contentAlignment = Alignment.Center) {
                androidx.compose.foundation.text.selection.SelectionContainer { HText(code, 24f, FontWeight.ExtraBold, ls = 2f) }
            }
            Spacer(Modifier.height(14.dp))
            PBtn(s.t("rec_copy"), { Plat.copy(code); toast(s.t("link_copied")) }, ghost = true, icon = Icons.Rounded.ContentCopy)
            Spacer(Modifier.height(10.dp))
            PBtn(s.t("rec_saved"), { done(null) }, icon = Icons.Rounded.Check)
        }
    }
}

/** Buat kode pemulihan baru (kode lama hangus) setelah memasukkan kata sandi. */
suspend fun newRecovery() {
    val s = Store
    val pw = sheet<String> { done ->
        var p by remember { mutableStateOf("") }
        Column {
            HText(s.t("rec_new"), 18f, FontWeight.ExtraBold); Spacer(Modifier.height(8.dp))
            HText(s.t("rec_new_note"), 15f, color = sub(), lh = 21f); Spacer(Modifier.height(14.dp))
            Field(s.t("password"), p, { p = it }, secret = true); Spacer(Modifier.height(16.dp))
            PBtn(s.t("rec_new"), { done(p) })
        }
    } ?: return
    try { val j = Api.req("POST", "/me/recovery", JSONObject().put("password", pw)); showRecoveryCode(j.optString("recovery"), fresh = true) } catch (e: Exception) { toast(s.err(e), true) }
}

// ───────── FAQ ─────────
@Composable fun FaqPage() {
    val s = Store; val qa = if (s.lang == "id") FaqData.id else FaqData.en
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = "FAQ")
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(18.dp, 4.dp, 18.dp, 40.dp)) {
            for ((q, a) in qa) {
                var open by remember { mutableStateOf(false) }
                Column(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).animateContentSize(tween(220)).padding(horizontal = 18.dp)) {
                    Tap(Modifier.fillMaxWidth(), 1f, onTap = { open = !open }) {
                        Row(Modifier.padding(vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) { HText(q, 15.5f, FontWeight.Bold, modifier = Modifier.weight(1f)); Icon(if (open) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null, tint = sub()) }
                    }
                    if (open) HText(a, 14.5f, color = sub(), lh = 21.75f, modifier = Modifier.padding(bottom = 16.dp))
                }
            }
        }
    }
}

// ───────── Terkirim ─────────
@Composable fun SentPage(to: String?) {
    val s = Store; var people by remember { mutableStateOf<List<JSONObject>?>(null) }; var posts by remember { mutableStateOf<List<A>>(emptyList()) }; var error by remember { mutableStateOf<String?>(null) }
    val owner = remember { Any() }; DisposableEffect(Unit) { onDispose { s.leave(owner) } }
    LaunchedEffect(to) {
        try {
            if (to == null) people = Api.req("GET", "/me/sent").users("people")
            else { posts = Api.req("GET", "/me/sent?to=${java.net.URLEncoder.encode(to, "UTF-8")}").users("audios").map { A(it) }; people = emptyList() }
        } catch (e: Exception) { error = s.err(e) }
    }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = if (to == null) s.t("sent_title") else "${s.t("sent_title")} · $to")
        Box(Modifier.weight(1f)) {
            val p = people
            when {
                error != null -> Empty(Icons.Rounded.CloudOff, error!!)
                p == null -> Loader("post")
                to == null -> if (p.isEmpty()) Empty(Icons.Outlined.Send, s.t("sent_none")) else Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp, 4.dp, 20.dp, 40.dp)) {
                    HText(s.t("sent_hint"), 13f, color = sub(), modifier = Modifier.padding(start = 6.dp, bottom = 10.dp))
                    p.forEachIndexed { i, u ->
                        In(i) {
                            Tap(Modifier.fillMaxWidth(), .98f, onTap = { go("/sent/${u.optString("username")}") }) {
                                Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(24.dp)).padding(12.dp, 10.dp, 16.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Avatar(u.strN("avatar"), u.optString("name"), 44.dp); Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) { HText(u.optString("name"), 15.5f, FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis); HText(s.t("sent_n").replace("{n}", "${u.optInt("n")}"), 13f, color = sub()) }
                                    Icon(Icons.Rounded.ChevronRight, null, tint = sub())
                                }
                            }
                        }
                    }
                }
                posts.isEmpty() -> Empty(Icons.Outlined.Send, s.t("sent_none"))
                else -> LazyColumn(contentPadding = PaddingValues(20.dp, 4.dp, 20.dp, 40.dp)) { itemsIndexed(posts, key = { _, a -> a.id }) { _, a -> PostCard(a, scope = owner) } }
            }
        }
    }
}

@Composable fun ScheduledPage() {
    val s = Store; var items by remember { mutableStateOf<List<JSONObject>?>(null) }; var error by remember { mutableStateOf<String?>(null) }; val sc = rememberCoroutineScope()
    suspend fun load() { try { items = Api.req("GET", "/me/scheduled").users("items") } catch (e: Exception) { error = s.err(e) } }
    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("sched_wait"))
        Box(Modifier.weight(1f)) {
            val l = items
            when {
                error != null -> Empty(Icons.Rounded.CloudOff, error!!)
                l == null -> Loader("post")
                l.isEmpty() -> Empty(Icons.Rounded.Event, s.t("sched_none"))
                else -> LazyColumn(contentPadding = PaddingValues(20.dp, 4.dp, 20.dp, 40.dp)) { itemsIndexed(l, key = { _, e -> e.optInt("id") }) { _, e ->
                    val at = maxOf(e.optLong("sched_at"), e.optLong("unlock_at")); val id = e.optInt("id")
                    Column(Modifier.padding(bottom = 12.dp).fillMaxWidth().background(soft(), RoundedCornerShape(20.dp)).padding(14.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.Event, null, Modifier.size(18.dp), tint = sub()); Spacer(Modifier.width(8.dp))
                            HText(s.t("unlock_at").replace("{w}", whenFull(at)), 13f, FontWeight.Bold, sub(), modifier = Modifier.weight(1f))
                            HText(s.t("sched_in").replace("{t}", leftText((at - System.currentTimeMillis()).coerceAtLeast(60000))), 12.5f, FontWeight.Bold, sub())
                        }
                        HText(e.strN("text") ?: e.optString("desc"), 15f, maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp))
                        Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            PBtn(s.t("sched_now_btn"), { sc.launch { try { Api.req("POST", "/posts/$id/publish-now"); toast(s.t("posted")); load() } catch (x: Exception) { toast(s.err(x), true) } } })
                            Tap(onTap = { sc.launch { if (confirm(s.t("delete"), s.t("sched_del_q"), s.t("delete"), true)) { try { Api.req("DELETE", "/audios/$id"); load() } catch (x: Exception) { toast(s.err(x), true) } } } }) { HText(s.t("delete"), 14.5f, FontWeight.Bold, Color(0xFFE0524A), modifier = Modifier.padding(12.dp, 10.dp)) }
                        }
                    }
                } }
            }
        }
    }
}

// ───────── pengguna & streak ─────────
@Composable fun UserTile(u: JSONObject, i: Int, trailing: (@Composable () -> Unit)? = null) {
    In(i) {
        Tap(Modifier.fillMaxWidth(), onTap = { go("/@${u.optString("username")}") }) {
            Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(u.strN("avatar"), u.optString("name"), 46.dp); Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) { HText(u.optString("name"), 16f, FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis); HText(u.optString("username"), 13f, color = sub()) }
                if (trailing != null) trailing() else Icon(Icons.Rounded.ChevronRight, null, tint = sub())
            }
        }
    }
}

@Composable fun StreakChip(streak: Int, days: Int, open: Boolean = false) {
    val s = Store
    val box: @Composable () -> Unit = {
        Row(Modifier.background(soft(), RoundedCornerShape(24.dp)).padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.LocalFireDepartment, null, Modifier.size(28.dp), tint = if (streak > 0) Fire else sub()); Spacer(Modifier.width(10.dp))
            Column { HText(s.t("streak_t").replace("{n}", "$streak"), 15f, FontWeight.ExtraBold); if (days > 0) HText(s.t("days_total").replace("{n}", "$days"), 12.5f, color = sub()) }
            if (open) { Spacer(Modifier.width(10.dp)); Icon(Icons.Rounded.CalendarMonth, null, Modifier.size(20.dp), tint = sub()) }
        }
    }
    if (open) Tap(scale = .97f, onTap = { go("/streak") }) { box() } else box()
}

/** Kalender hari masuk: hari masuk, hari yang tidak masuk, dan hari ini. */
@Composable fun StreakPage() {
    val s = Store; var days by remember { mutableStateOf(setOf<String>()) }; var streak by remember { mutableIntStateOf(0) }; var total by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }; var error by remember { mutableStateOf<String?>(null) }
    val now = java.util.Calendar.getInstance()
    var my by remember { mutableIntStateOf(now.get(java.util.Calendar.YEAR) * 12 + now.get(java.util.Calendar.MONTH)) }
    LaunchedEffect(Unit) {
        try { val j = Api.req("GET", "/me/log"); days = (0 until (j.optJSONArray("days")?.length() ?: 0)).map { j.optJSONArray("days")!!.getString(it) }.toSet(); streak = j.optInt("streak"); total = j.optInt("total") } catch (e: Exception) { error = s.err(e) }
        loading = false
    }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("streak_cal"))
        if (loading) Loader("streak") else if (error != null) Empty(Icons.Rounded.CloudOff, error!!) else {
            fun iso(y: Int, m: Int, d: Int) = "%04d-%02d-%02d".format(y, m + 1, d)
            val ty = now.get(java.util.Calendar.YEAR); val tm = now.get(java.util.Calendar.MONTH); val td = now.get(java.util.Calendar.DAY_OF_MONTH)
            val todayKey = ty * 372 + tm * 31 + td
            val sorted = days.sorted(); val first = sorted.firstOrNull()?.split("-")?.let { Triple(it[0].toInt(), it[1].toInt() - 1, it[2].toInt()) }
            val firstKey = first?.let { it.first * 372 + it.second * 31 + it.third }
            val y = my / 12; val m = my % 12
            val wd = if (s.lang == "id") listOf("Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min") else listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
            val n = daysIn(y, m + 1); val lead = (java.util.Calendar.getInstance().apply { clear(); set(y, m, 1) }.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7
            val canPrev = first != null && my > first.first * 12 + first.second; val canNext = my < ty * 12 + tm
            val missed = mutableListOf<Int>(); var inCount = 0
            val mn = monthNames(s.lang)[m]
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(20.dp, 4.dp, 20.dp, 40.dp)) {
                In(0) { StreakChip(streak, total) }
                Spacer(Modifier.height(18.dp))
                In(1) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBtn(Icons.Rounded.ChevronLeft, color = if (canPrev) null else sub().copy(alpha = .3f)) { if (canPrev) my-- }
                        HText("$mn $y", 18f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.weight(1f))
                        IconBtn(Icons.Rounded.ChevronRight, color = if (canNext) null else sub().copy(alpha = .3f)) { if (canNext) my++ }
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row { for (w in wd) HText(w, 12.5f, FontWeight.SemiBold, sub(), Modifier.weight(1f), align = TextAlign.Center) }
                Spacer(Modifier.height(6.dp))
                val cells = lead + n; val rows = (cells + 6) / 7
                for (r in 0 until rows) Row(Modifier.fillMaxWidth()) {
                    for (c in 0 until 7) {
                        val d = r * 7 + c - lead + 1
                        Box(Modifier.weight(1f).aspectRatio(1f).padding(3.dp), contentAlignment = Alignment.Center) {
                            if (d in 1..n) {
                                val k = y * 372 + m * 31 + d; val inn = iso(y, m, d) in days; val isToday = k == todayKey
                                val past = firstKey != null && k >= firstKey && k < todayKey; val miss = past && !inn
                                if (inn) inCount++; if (miss) missed.add(d)
                                val bg = if (inn) Brand else if (miss) Heart.copy(alpha = .16f) else Color.Transparent
                                val fg = if (inn) Cream else if (miss) Heart else if (k > todayKey || firstKey == null || k < firstKey) sub().copy(alpha = .5f) else ink()
                                Box(Modifier.fillMaxSize().background(bg, CircleShape).then(if (isToday) Modifier.border(2.dp, ink(), CircleShape) else Modifier), contentAlignment = Alignment.Center) {
                                    HText("$d", 14f, if (inn || isToday) FontWeight.ExtraBold else FontWeight.Medium, fg)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                @Composable fun legend(c: Color, t: String, ring: Boolean = false) = Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(14.dp).then(if (ring) Modifier.border(2.dp, c, CircleShape) else Modifier.background(c, CircleShape))); Spacer(Modifier.width(6.dp)); HText(t, 12.5f, color = sub())
                }
                androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { legend(Brand, s.t("cal_in")); legend(Heart, s.t("cal_miss")); legend(ink(), s.t("cal_today"), true) }
                Spacer(Modifier.height(18.dp))
                HText(s.t("cal_month").replace("{a}", "$inCount").replace("{b}", "${missed.size}"), 15f, FontWeight.Bold)
                Spacer(Modifier.height(14.dp)); HText(s.t("cal_missed_list"), 13f, FontWeight.Bold, sub()); Spacer(Modifier.height(8.dp))
                if (missed.isEmpty()) HText(s.t("cal_none"), 14f, color = sub())
                else androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (d in missed) { val dow = (java.util.Calendar.getInstance().apply { clear(); set(y, m, d) }.get(java.util.Calendar.DAY_OF_WEEK) + 5) % 7
                        HText("${wd[dow]}, $d ${monthNames(s.lang)[m]}", 13f, FontWeight.SemiBold, Heart, Modifier.background(Heart.copy(alpha = .12f), RoundedCornerShape(16.dp)).padding(12.dp, 8.dp)) }
                }
                Spacer(Modifier.height(18.dp)); HText(s.t("cal_note"), 12.5f, color = sub(), lh = 17.5f)
            }
        }
    }
}

// ───────── foto layar penuh ─────────
@Composable fun ImageViewer(url: String, name: String) {
    var scale by remember { mutableFloatStateOf(1f) }; var off by remember { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { Nav.back() } }
            .pointerInput(Unit) { detectTransformGestures { _, pan, z, _ -> scale = (scale * z).coerceIn(1f, 5f); off = if (scale == 1f) androidx.compose.ui.geometry.Offset.Zero else off + pan } }
            .graphicsLayer(scaleX = scale, scaleY = scale, translationX = off.x, translationY = off.y), contentAlignment = Alignment.Center) { Img(url, Modifier.fillMaxSize(), ContentScale.Fit) }
        Box(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(8.dp)) { IconBtn(Icons.Rounded.Close, color = Color.White) { Nav.back() } }
        HText(name, 16f, FontWeight.Bold, Color.White, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(20.dp), align = TextAlign.Center)
    }
}

// ───────── baris audio (offline, hasil cari) ─────────
@Composable fun AudioRow(a: A, mine: Boolean = false, onDelete: (() -> Unit)? = null, showOwner: Boolean = false, scope: Any? = null) {
    val s = Store; val sc = rememberCoroutineScope(); @Suppress("UNUSED_EXPRESSION") s.rev
    val on = s.playing == a.id
    Tap(Modifier.fillMaxWidth(), .99f, onTap = { openPost(a) }) {
        Row(Modifier.padding(bottom = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).padding(12.dp, 12.dp, 6.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (a.url.isEmpty()) Box(Modifier.size(46.dp).background(ink().copy(alpha = .1f), CircleShape), contentAlignment = Alignment.Center) { HIcon(HK.hups, size = 22.dp, color = ink()) }
            else {
                val bg by animateColorAsState(if (on) ink() else Brand, tween(250), label = "ar")
                Tap(onTap = { sc.launch { try { s.play(a, scope = scope) } catch (_: Exception) { toast(s.t("e_server"), true) } } }) {
                    Box(Modifier.size(46.dp).background(bg, CircleShape), contentAlignment = Alignment.Center) { Icon(if (on) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, null, Modifier.size(26.dp), tint = if (on) bgOf() else Color.White) }
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                val d = a.desc.trim()
                HText(if (d.isEmpty()) s.t("untitled") else d, 15f, FontWeight.Bold, if (d.isEmpty()) sub() else ink(), maxLines = 3, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                if (a.created > 0) HText(s.`when`(a.created), 12.5f, color = sub(), modifier = Modifier.padding(bottom = 3.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (a.url.isNotEmpty()) HText(if (on) "${mmss(s.posMs / 1000)} / ${mmss(a.secs)}" else mmss(a.secs), 13f, FontWeight.Bold, if (on) ink() else sub())
                    Spacer(Modifier.width(10.dp)); Box(Modifier.weight(1f, false)) { AudChip(a.rand, a.to) }
                    if (showOwner) { Spacer(Modifier.width(10.dp)); HText(a.ownerName, 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false)) }
                }
            }
            if (!mine && s.me != null && s.me!!.username != a.owner) Tap(onTap = { sc.launch { reportSheet(audio = a.id) } }) { Icon(Icons.Outlined.Flag, null, Modifier.padding(6.dp).size(19.dp), tint = sub()) }
            LikeBtn(a.liked, a.likes) { sc.launch { likeAudio(a) } }
            if (onDelete != null) IconBtn(Icons.Outlined.DeleteOutline, color = sub()) { onDelete() }
        }
    }
}

@Composable fun OfflinePage() {
    val s = Store; @Suppress("UNUSED_EXPRESSION") s.rev
    val owner = remember { Any() }; DisposableEffect(Unit) { onDispose { s.leave(owner) } }
    Column(Modifier.fillMaxSize()) {
        TopBar(back = true, title = s.t("offline_t"))
        if (s.offline.isEmpty()) Empty(Icons.Outlined.DownloadForOffline, s.t("empty_offline"))
        else LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(20.dp, 4.dp, 20.dp, 40.dp)) {
            itemsIndexed(s.offline.toList(), key = { _, a -> "o${a.id}" }) { i, a -> In(i) { AudioRow(a, showOwner = true, scope = owner) } }
        }
    }
}

@Composable fun GoogleG(size: androidx.compose.ui.unit.Dp) {
    val parts = remember { listOf(
        "M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" to Color(0xFFEA4335),
        "M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" to Color(0xFF4285F4),
        "M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z" to Color(0xFFFBBC05),
        "M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" to Color(0xFF34A853)
    ).map { (d, c) -> androidx.compose.ui.graphics.vector.PathParser().parsePathString(d).toPath() to c } }
    androidx.compose.foundation.Canvas(Modifier.size(size)) {
        val k = this.size.width / 48f
        withTransform({ scale(k, k, pivot = androidx.compose.ui.geometry.Offset.Zero) }) { for ((p, c) in parts) drawPath(p, c) }
    }
}
