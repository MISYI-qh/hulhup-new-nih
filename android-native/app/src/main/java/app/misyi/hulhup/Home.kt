package app.misyi.hulhup

import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.activity.compose.BackHandler
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.pow


/** Beranda: Acak (tombol besar) dan Hups (linimasa), dengan menu samping (padanan home.dart). */
@Composable fun HomePage(mode0: Int? = null) {
    val s = Store; val sc = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    var lastHupsTap by remember { mutableLongStateOf(0L) }
    var mode by remember { mutableIntStateOf((mode0 ?: s.homeMode).let { if (it == 4 && s.me == null) 0 else it }) }
    LaunchedEffect(Unit) { if (mode0 == 4 && s.me == null) go("/login") }
    @Suppress("UNUSED_EXPRESSION") s.rev
    LaunchedEffect(mode) { s.homeMode = mode }
    BackHandler(enabled = menu || mode != 0) { if (menu) menu = false else mode = 0 }

    fun tap() {
        if (busy) return
        busy = true
        sc.launch {
            try {
                val a = s.random()
                if (a == null) { toast(s.t(if (s.fromOffline) "no_net_empty" else if (s.me != null && s.filter != "public") "nofilter" else "nobody")); return@launch }
                if (s.fromOffline) toast(s.t("no_net"))
                s.countView(a)
                if (a.files.size > 1 || a.kind == "mixed") { if (a.hasBgmFile && !s.bgmMuted && s.me != null) launch { try { s.playBgm(a.id, bgmUrl(a)) } catch (_: Exception) { toast(s.t("e_server"), true) } } } // berkas campuran: tiap audio diputar dari pemutarnya, backsound otomatis
                else if (a.url.isNotEmpty() && !(a.bgm && s.bgmMuted)) launch { try { s.play(a, force = true) } catch (_: Exception) { toast(s.t("e_server"), true) } }
                sheet<Unit> { done -> PopupBody(a) { done(null) } }
                if (s.playing == a.id) s.stop()
            } catch (e: Exception) { toast(s.err(e), true) } finally { busy = false }
        }
    }
    // Acak dan Hups punya pilihan filter masing-masing.
    fun filter(hups: Boolean) = sc.launch {
        val cur = if (s.me == null) "public" else if (hups) s.hupsFilter else s.filter
        val r = multiSheet(s.t(if (hups) "filter_title_hups" else "filter_title_acak"), withLabels(filterAud), cur, filter = true) ?: return@launch
        if (s.me == null && r != "public") { toast(s.t("filter_login")); return@launch }
        if (hups) s.setHupsFilter(r) else s.setFilter(r)
    }
    @Composable fun filterChip(hups: Boolean) {
        val f = if (s.me == null) "public" else if (hups) s.hupsFilter else s.filter
        Tap(onTap = { filter(hups) }, scale = .96f) {
            Row(Modifier.background(soft(), RoundedCornerShape(22.dp)).padding(horizontal = 14.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(audIcon(audSplit(f).first(), true), null, Modifier.size(16.dp), tint = ink()); Spacer(Modifier.width(7.dp))
                HText(audText(f, true), 13.5f, FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false)); Spacer(Modifier.width(2.dp))
                Icon(Wi.keyboard_arrow_down_rounded, null, Modifier.size(18.dp), tint = sub())
            }
        }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            TopBar(lead = { MenuBtn { menu = true } }, center = { HBrand() }, nActions = 2, leadDp = 48, actDp = 96, actions = {
                IconBtn(Wi.search_rounded) { if (s.me?.banned != null) toast(s.t("e_banned"), true) else if (s.needNet()) go("/search") }
                val me = s.me
                if (me == null) IconBtn(Wi.person_outline_rounded) { go("/me") }
                else Tap(onTap = { go("/@${me.username}") }) {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                        Avatar(me.avatar, me.name, 30.dp)
                        if (s.unread > 0) Box(Modifier.align(Alignment.TopEnd).padding(top = 8.dp, end = 8.dp).size(10.dp).background(Heart, CircleShape).border(1.5.dp, bgOf(), CircleShape))
                    }
                }
            })
            if (s.updateReady) Box(Modifier.padding(20.dp, 4.dp, 20.dp, 0.dp)) {
                Tap(scale = .98f, onTap = { sc.launch { showUpdate() } }) {
                    Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(18.dp)).padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Wi.system_update_rounded, null, Modifier.size(20.dp), tint = ink()); Spacer(Modifier.width(12.dp))
                        HText(s.t("upd_title"), 14f, FontWeight.Bold, modifier = Modifier.weight(1f)); HText(s.t("upd_btn"), 14f, FontWeight.ExtraBold)
                    }
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                AnimatedContent(mode, transitionSpec = { fadeIn(tween(260)) togetherWith fadeOut(tween(260)) }, label = "mode") { m ->
                    if (s.me?.banned != null && m != 4) BanPane()
                    else if (m == 0) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            TapButton { tap() }
                            Spacer(Modifier.height(20.dp))
                            AnimatedContent(s.taps, transitionSpec = { (fadeIn(tween(300)) + slideInVertically(tween(300)) { (it * .3f).toInt() }) togetherWith fadeOut(tween(300)) }, label = "taps") { n ->
                                HText(s.fmt(n), 38f, FontWeight.ExtraBold, ls = -1.2f)
                            }
                            Spacer(Modifier.height(16.dp))
                            filterChip(false)
                        }
                    } else if (m == 2) {
                        Box(Modifier.fillMaxSize()) {
                            JeypFeed()
                            if (s.me != null) Box(Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 14.dp)) {
                                Tap(onTap = { if (s.needNet()) Nav.go(Screen("/jeyp/new") { JeypCompose() }) }) {
                                    Box(Modifier.size(56.dp).shadow(14.dp, CircleShape, ambientColor = Color.Black, spotColor = Color.Black).background(btnBg(), CircleShape), contentAlignment = Alignment.Center) { HIcon(HK.add, size = 26.dp, color = Cream) }
                                }
                            }
                        }
                    } else if (m == 4) ChatTab()
                    else Column(Modifier.fillMaxSize()) {
                        Box(Modifier.padding(bottom = 8.dp).align(Alignment.CenterHorizontally)) { filterChip(true) }
                        val f = if (s.me == null) "public" else s.hupsFilter
                        Box(Modifier.weight(1f)) {
                            key("hf_$f${s.me?.username}") { HupsFeed(f) }
                            Box(Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 14.dp)) {
                                Tap(onTap = { if (s.needNet()) go(if (s.me == null) "/login" else "/new") }) {
                                    Box(Modifier.size(56.dp).shadow(14.dp, CircleShape, ambientColor = Color.Black, spotColor = Color.Black).background(btnBg(), CircleShape), contentAlignment = Alignment.Center) { HIcon(HK.add, size = 26.dp, color = Cream) }
                                }
                            }
                        }
                    }
                }
            }
            // pengalih Acak / Hups
            Box(Modifier.navigationBarsPadding().padding(24.dp, 6.dp, 24.dp, 12.dp)) {
                Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).padding(4.dp)) {
                    for ((i, k, label) in listOf(Triple(0, HK.acak, s.t("rand_tab")), Triple(1, HK.hups, s.t("hups")), Triple(4, HK.chat, s.t("chat_tab")), Triple(2, HK.jeyp, s.t("jeyp")))) {
                        val on = mode == i
                        val bg by animateColorAsState(if (on) ink() else Color.Transparent, tween(260), label = "seg")
                        val wt by animateFloatAsState(if (on) 2.3f else 1f, tween(260), label = "segw")
                        Tap(Modifier.weight(wt), .97f, onTap = {
                            
                            if (i == 4) { if (s.me == null) { go("/login"); return@Tap } }
                            if (mode != i) { mode = i; lastHupsTap = 0L } else if (i == 1) { val n = System.currentTimeMillis(); if (n - lastHupsTap < 450) { s.hupsTick++; lastHupsTap = 0L } else lastHupsTap = n }
                        }) {
                            Row(Modifier.fillMaxWidth().height(44.dp).background(bg, RoundedCornerShape(22.dp)), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                                Box {
                                    HIcon(k, size = 19.dp, color = if (on) bgOf() else sub())
                                    if (i == 4 && s.unreadChat > 0) Box(Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-6).dp).defaultMinSize(15.dp, 15.dp).background(Heart, CircleShape).padding(horizontal = 3.dp), contentAlignment = Alignment.Center) {
                                        HText(if (s.unreadChat > 99) "99+" else "${s.unreadChat}", 9f, FontWeight.ExtraBold, Color.White, maxLines = 1)
                                    }
                                }
                                if (on) { Spacer(Modifier.width(8.dp)); HText(label, 14f, FontWeight.ExtraBold, bgOf(), maxLines = 1) }
                            }
                        }
                    }
                }
            }
        }
        SideMenu(menu) { menu = false }
    }
}

@Composable fun TapButton(onTap: () -> Unit) {
    val ring = ink(); val burst = remember { Animatable(0f) }; val ctl = remember { AnimMarkCtl() }
    var down by remember { mutableStateOf(false) }; val sc = rememberCoroutineScope(); val hap = LocalHapticFeedback.current
    val scale by animateFloatAsState(if (down) .94f else 1f, tween(150), label = "s")
    val shadow by animateFloatAsState(if (down) 24f else 52f, tween(150), label = "sh")
    val cfg = androidx.compose.ui.platform.LocalConfiguration.current
    val k = minOf(1f, (cfg.screenWidthDp - 32) / 330f, cfg.screenHeightDp * .44f / 330f).coerceAtLeast(.55f) // menyesuaikan layar kecil/pendek
    Box(Modifier.size((330 * k).dp).drawBehind {
        val b = burst.value
        if (b > 0f && b < 1f) for (i in 0 until 3) {
            val p = (b * 1.4f - i * .18f).coerceIn(0f, 1f); if (p <= 0f || p >= 1f) continue
            val e = 1 - (1 - p).pow(3)
            drawCircle(ring.copy(alpha = ((1 - p) * (.6f - i * .14f)).coerceIn(0f, 1f)), (104f * (1f + .58f * e) * k).dp.toPx(), center, style = Stroke((3.2f - i * .6f).dp.toPx()))
        }
    }, contentAlignment = Alignment.Center) {
        Box(Modifier.size((204 * k).dp).graphicsLayer { scaleX = scale; scaleY = scale }.shadow(shadow.dp, CircleShape, ambientColor = Brand, spotColor = Brand).background(Brand, CircleShape)
            .pointerInput(Unit) { detectTapGestures(onPress = { down = true; tryAwaitRelease(); down = false }, onTap = { hap.performHapticFeedback(HapticFeedbackType.LongPress); sc.launch { burst.snapTo(0f); burst.animateTo(1f, tween(1000, easing = LinearEasing)) }; ctl.play?.invoke(null); onTap() }) },
            contentAlignment = Alignment.Center) {
            AnimMark((122 * k).dp, auto = true, ms = 1500, first = 0, colors = listOf(Color.White, Brand, BrandDeep), ctl = ctl)
        }
    }
}

@Composable fun SideMenu(open: Boolean, close: () -> Unit) {
    val s = Store; val sc = rememberCoroutineScope(); var more by remember { mutableStateOf(false) }
    val dw = minOf(300f, androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp * .82f)
    val x by animateDpAsState(if (open) 0.dp else (-(dw + 24)).dp, tween(380, easing = FastOutSlowInEasing), label = "menu")
    val fade by animateFloatAsState(if (open) 1f else 0f, tween(300), label = "fade")
    @Suppress("UNUSED_EXPRESSION") s.rev
    @Composable fun item(i: androidx.compose.ui.graphics.vector.ImageVector, k: String, net: Boolean = false, on: () -> Unit) =
        Tap(Modifier.fillMaxWidth(), onTap = { if (net && !s.needNet()) return@Tap; close(); on() }) {
            Row(Modifier.padding(vertical = 14.dp, horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(i, null, Modifier.size(24.dp), tint = ink()); Spacer(Modifier.width(16.dp)); HText(s.t(k), 16f, FontWeight.SemiBold) }
        }
    if (open || fade > 0f) Box(Modifier.fillMaxSize().alpha(fade).background(Color.Black.copy(alpha = .45f)).pointerInput(open) { if (open) detectTapGestures { close() } })
    Column(Modifier.graphicsLayer { translationX = x.toPx() }.width(dw.dp).fillMaxHeight().shadow(20.dp, RoundedCornerShape(topEnd = 36.dp, bottomEnd = 36.dp)).background(bgOf(), RoundedCornerShape(topEnd = 36.dp, bottomEnd = 36.dp))
        .statusBarsPadding().navigationBarsPadding().padding(20.dp, 18.dp)) {
        HBrand()
        Spacer(Modifier.height(28.dp))
        Box(Modifier.padding(bottom = 8.dp)) { PBtn(s.t("create"), { if (s.needNet()) { close(); go(if (s.me == null) "/login" else "/new") } }, icon = Wi.add_rounded) }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            item(Wi.tune_rounded, "settings", net = true) { go("/settings") }
            if (s.me != null) item(Wi.send_outlined, "sent_title") { go("/sent") }
            if (s.me != null) item(Wi.event_rounded, "sched_wait") { go("/scheduled") }
            Tap(Modifier.fillMaxWidth(), onTap = { close(); appScope.launch { if (s.checkUpdate(true)) showUpdate() else toast(s.t("upd_none")) } }) {
                Row(Modifier.padding(vertical = 14.dp, horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.system_update_rounded, null, Modifier.size(24.dp), tint = ink()); Spacer(Modifier.width(16.dp)); HText(s.t("upd_menu"), 16f, FontWeight.SemiBold) }
            }
            Tap(Modifier.fillMaxWidth(), onTap = { more = !more }) {
                Row(Modifier.padding(vertical = 14.dp, horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Wi.more_horiz_rounded, null, Modifier.size(24.dp), tint = ink()); Spacer(Modifier.width(16.dp)); HText(s.t("more"), 16f, FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    val r by animateFloatAsState(if (more) 180f else 0f, tween(200), label = "r"); Icon(Wi.expand_more_rounded, null, Modifier.size(24.dp).rotate(r), tint = sub())
                }
            }
            AnimatedVisibility(more, enter = expandVertically(tween(220)) + fadeIn(), exit = shrinkVertically(tween(220)) + fadeOut()) {
                Column(Modifier.padding(start = 16.dp)) {
                    item(Wi.info_outline_rounded, "about") { go("/about") }
                    item(Wi.help_outline_rounded, "faq") { go("/faq") }
                    item(Wi.rule_rounded, "policy") { go("/policy") }
                    item(Wi.lock_rounded, "privacy") { go("/privacy") }
                    item(Wi.mail_outline_rounded, "contact") { go("/contact") }
                    item(Wi.language_rounded, "website") { Plat.openExternal("https://hulhup.my.id") }
                }
            }
        }
        if (s.me == null) PBtn(s.t("login"), { close(); go("/login") }, icon = Wi.login_rounded)
        else PBtn(s.t("logout"), { sc.launch { if (confirm(s.t("logout_q"), s.t("logout_b"), s.t("logout"), danger = true)) { close(); s.logout() } } }, icon = Wi.logout_rounded, ghost = true, fgc = Heart)
        Spacer(Modifier.height(14.dp))
        Tap(onTap = { close(); openLink("https://misyi.my.id") }) { HText("Misyi · misyi.my.id · v2.0.0", 12f, FontWeight.Bold, sub(), ls = 1.2f, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) }
    }
}

@Composable fun PopupBody(a: A, close: () -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    @Suppress("UNUSED_EXPRESSION") s.rev
    Column(Modifier.heightIn(max = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * 0.8f).dp).verticalScroll(rememberScrollState())) {
        if (a.pprof) Tap(Modifier.fillMaxWidth(), onTap = { close(); go("/@${a.owner}") }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(a.ownerAvatar, a.ownerName, 46.dp); Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) { HText(a.ownerName, 16f, FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false)); if (a.ownerVerified) Icon(Wi.verified_rounded, null, Modifier.padding(start = 4.dp).size(16.dp), tint = badgeTint(a.owner)) }
                    HText(if (a.created > 0) "${a.owner} · ${s.`when`(a.created)}" else a.owner, 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Icon(Wi.chevron_right_rounded, null, tint = sub())
            }
        }
        if (!a.pprof && a.created > 0) HText(s.`when`(a.created), 13f, color = sub(), modifier = Modifier.padding(bottom = 6.dp))
        val d = a.desc.trim(); val qr = quoteRef(d); val hr = hiddenRanges(d)
        val dShown = hr.sortedByDescending { it.at }.fold(d) { acc, r -> acc.substring(0, r.at).trimEnd() + acc.substring(r.at + r.len).trimStart().let { if (it.isEmpty()) "" else "\n$it" } }.trim()
        if (dShown.isNotEmpty()) Tap(Modifier.fillMaxWidth(), .99f, onTap = { close(); openPost(a) }) {
            val t = buildAnnotatedString { append(dShown); if (a.long) withStyle(SpanStyle(color = acc(), fontWeight = FontWeight.Bold)) { append(" …  ${s.t("read_more")}") } }
            androidx.compose.material3.Text(t, Modifier.padding(top = if (a.pprof) 12.dp else 0.dp), fontSize = 15.sp, lineHeight = 21.sp, maxLines = 6, overflow = TextOverflow.Ellipsis, color = ink(), fontFamily = Outfit)
        }
        if (qr != null) QuoteCard(qr.id)
        MediaStrip(postMedia(d, a.media)); GuestCover(a, d)
        Spacer(Modifier.height(if (a.pprof || d.isNotEmpty()) 14.dp else 4.dp))
        if (s.me == null) Unit else if (a.files.size > 1 || a.kind == "mixed") PostFiles(a, null) else if (a.kind != "audio") PostMediaFile(a) else if (a.url.isNotEmpty()) {
            val on = s.playing == a.id
            Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(26.dp)).padding(8.dp, 8.dp, 6.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
                val bg by animateColorAsState(if (on) Brand else btnBg(), tween(250), label = "pb")
                Tap(onTap = { sc.launch { try { s.play(a) } catch (_: Exception) { toast(s.t("e_server"), true) } } }) {
                    Box(Modifier.size(44.dp).background(bg, CircleShape), contentAlignment = Alignment.Center) { Icon(if (on) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.size(26.dp), tint = if (on) Color.White else Cream) }
                }
                val ms = if (on) s.posMs else 0
                val total = (if (s.dur > 0) s.dur else a.secs * 1000).coerceAtLeast(1)
                val frac = rememberPlayFrac(on) { if (s.dur > 0) s.dur else total }; val bar = ink()
                Box(Modifier.weight(1f).padding(horizontal = 12.dp).height(6.dp).clip(RoundedCornerShape(4.dp)).background(ink().copy(alpha = .12f)).drawBehind { drawRect(bar, size = androidx.compose.ui.geometry.Size(size.width * frac(), size.height)) })
                HText("${mmss(ms / 1000)} / ${mmss(a.secs)}", 13f, FontWeight.Bold, if (on) ink() else sub())
            }
            Spacer(Modifier.height(10.dp)); SpeedRow()
        }
        Spacer(Modifier.height(6.dp))
        PostActions(a, onComments = { close(); openPost(a) })
        if (s.me != null && s.me!!.username != a.owner) Tap(Modifier.fillMaxWidth(), onTap = { sc.launch { reportSheet(audio = a.id) } }) {
            Row(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 2.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) { Icon(Wi.flag_outlined, null, Modifier.size(16.dp), tint = sub()); Spacer(Modifier.width(6.dp)); HText(s.t("report"), 13f, FontWeight.SemiBold, sub()) }
        }
    }
}

/** Pemilih kecepatan putar buatan sendiri. */
@Composable fun SpeedRow() {
    val s = Store; @Suppress("UNUSED_EXPRESSION") s.rev
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Wi.speed_rounded, null, Modifier.size(18.dp), tint = sub()); Spacer(Modifier.width(8.dp))
        Row(Modifier.weight(1f).background(soft(), RoundedCornerShape(18.dp)).padding(3.dp)) {
            for (r in listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f)) {
                val on = s.rate == r; val bg by animateColorAsState(if (on) ink() else Color.Transparent, tween(200), label = "sp")
                Tap(Modifier.weight(1f), .94f, onTap = { s.setRate(r) }) { Box(Modifier.fillMaxWidth().height(32.dp).background(bg, RoundedCornerShape(15.dp)), contentAlignment = Alignment.Center) { HText(rateText(r), 12.5f, FontWeight.ExtraBold, if (on) bgOf() else sub()) } }
            }
        }
    }
}

// ───────── Pembaruan ─────────
/** Lingkup tingkat aplikasi: tidak ikut batal saat sheet/menu yang memulainya tertutup. */
val appScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main.immediate)

suspend fun showUpdate() { sheet<Unit> { done -> UpdateBody { done(null) } } }

@Composable private fun UpdateBody(close: () -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    @Composable fun step(n: Int, k: String) = Row(Modifier.padding(bottom = 10.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(24.dp).background(ink(), CircleShape), contentAlignment = Alignment.Center) { HText("$n", 12f, FontWeight.ExtraBold, bgOf()) }
        Spacer(Modifier.width(12.dp)); HText(s.t(k), 14f, modifier = Modifier.padding(top = 2.dp), lh = 18.9f)
    }
    Column {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Icon(Wi.system_update_rounded, null, Modifier.size(40.dp), tint = ink()) }
        Spacer(Modifier.height(12.dp)); HText(s.t("upd_title"), 20f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp)); HText(s.t("upd_note"), 14f, color = sub(), align = TextAlign.Center, lh = 19.6f, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(18.dp))
        step(1, "upd_s1"); step(2, "upd_s2"); step(3, "upd_s3"); step(4, "upd_s4")
        HText(s.t("upd_fail"), 12.5f, color = sub(), lh = 17.5f)
        Spacer(Modifier.height(16.dp))
        PBtn(s.t("upd_dl"), { close(); appScope.launch { downloadApk(s.kApkUrl) } }, icon = Wi.download_rounded)
    }
}

/** Unduh APK di tampilan sendiri: progres, status, dan ulangi jika gagal. */
suspend fun downloadApk(url: String) { sheet<Unit> { done -> ApkDl(url) { done(null) } } }

@Composable private fun ApkDl(url: String, close: () -> Unit) {
    val s = Store; var p by remember { mutableFloatStateOf(0f) }; var done by remember { mutableStateOf(false) }; var failed by remember { mutableStateOf(false) }
    var run by remember { mutableIntStateOf(0) }
    LaunchedEffect(run) {
        p = 0f; done = false; failed = false
        try {
            val f = java.io.File(s.app.cacheDir, "hulhup.apk")
            Api.download(url, f) { v -> p = v }
            done = true; p = 1f; Plat.installApk(f)
        } catch (_: Exception) { failed = true }
    }
    val msg = if (failed) s.t("upd_fail") else if (done) s.t("upd_inst") else "${s.t("apk_pct")} ${(p * 100).toInt()}%"
    Column {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Icon(if (failed) Wi.error_outline_rounded else if (done) Wi.check_circle_rounded else Wi.download_rounded, null, Modifier.size(40.dp), tint = if (failed) Heart else ink()) }
        Spacer(Modifier.height(12.dp)); HText(s.t("ga_title"), 18f, FontWeight.ExtraBold, align = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(16.dp))
        if (!failed && !done && p <= 0f) LinearProgressIndicator(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(8.dp)), color = Brand, trackColor = soft())
        else LinearProgressIndicator(progress = { if (failed) 0f else if (done) 1f else p }, modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(8.dp)), color = Brand, trackColor = soft())
        Spacer(Modifier.height(12.dp)); HText(msg, 14f, color = if (failed) Heart else sub(), align = TextAlign.Center, lh = 19.6f, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(16.dp))
        if (failed) PBtn(s.t("retry"), { run++ }, icon = Wi.refresh_rounded) else if (done) { PBtn(s.t("upd_btn"), { Plat.installApk(java.io.File(s.app.cacheDir, "hulhup.apk")) }, icon = Wi.system_update_rounded); Spacer(Modifier.height(8.dp)); PBtn(s.t("done"), close, ghost = true) }
    }
}
