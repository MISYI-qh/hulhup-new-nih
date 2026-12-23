package app.misyi.hulhup

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CropFree
import androidx.compose.material.icons.rounded.FlipCameraAndroid
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MicOff
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material.icons.rounded.VideocamOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack
import kotlin.math.roundToInt

private val CallBg = Color(0xFF0B0B10)
private val CallRed = Color(0xFFEF4444)
private val CallGreen = Color(0xFF22C55E)

/** Dipasang sekali di MainActivity: layar panggilan + polling panggilan masuk selama aplikasi tampil. */
@Composable fun CallHost() {
    val s = Store
    @Suppress("UNUSED_EXPRESSION") s.rev
    val me = s.me?.username
    val c = Calls.st
    val ctx = LocalContext.current
    val act = remember { ctxActivity(ctx) }
    LaunchedEffect(me) { if (me != null) Chat.loadKey() }
    val ready = me != null && Chat.st == "ready"
    LaunchedEffect(ready) {
        if (!ready) return@LaunchedEffect
        whileResumed(act) {
            while (true) { Calls.checkIncoming(); delay(Calls.INCOMING_MS) }
        }
    }
    val pend = Calls.pendingId
    LaunchedEffect(pend, Chat.st) {
        if (pend == null) return@LaunchedEffect
        when (Chat.st) {
            "ready" -> Calls.consumePending()
            "locked", "none", "error" -> { Calls.dropPending(); toast(Store.t("chat_e_call_nokey"), true) }
            else -> {}
        }
    }
    if (c != null) CallScreen(c)
}

/** Satu tampilan video WebRTC. [overlay] = di atas SurfaceView lain (layar kecil). */
@Composable private fun Rend(track: VideoTrack?, mirror: Boolean, overlay: Boolean, modifier: Modifier) {
    val egl = remember { Calls.eglBase().eglBaseContext }
    var view by remember { mutableStateOf<SurfaceViewRenderer?>(null) }
    AndroidView(
        factory = { c ->
            val v = SurfaceViewRenderer(c)
            v.init(egl, null)
            v.setEnableHardwareScaler(true)
            v.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL)
            v.setZOrderMediaOverlay(overlay)
            view = v
            v
        },
        modifier = modifier,
        update = { it.setMirror(mirror) })
    DisposableEffect(track, view) {
        val v = view
        if (track != null && v != null) { try { track.addSink(v) } catch (_: Exception) {} }
        onDispose { try { if (track != null && v != null) track.removeSink(v) } catch (_: Exception) {} }
    }
    DisposableEffect(Unit) { onDispose { try { view?.release() } catch (_: Exception) {} } }
}

/** Layar kecil: ketuk = tukar, seret = pindah (menempel ke tepi kiri/kanan). */
@Composable private fun Pip(track: VideoTrack?, mirror: Boolean, off: Boolean, label: String, onTap: () -> Unit) {
    val dn = LocalDensity.current.density
    val cfg = LocalConfiguration.current
    val w = 104f * dn; val h = 148f * dn; val m = 12f * dn
    val sw = cfg.screenWidthDp * dn; val sh = cfg.screenHeightDp * dn
    var x by remember { mutableFloatStateOf(Math.max(m, sw - w - m)) }
    var y by remember { mutableFloatStateOf(84f * dn) }
    var drag by remember { mutableStateOf(false) }
    val tap by rememberUpdatedState(onTap)
    val ax by animateFloatAsState(x, if (drag) snap() else tween(180), label = "pipx")
    val shape = RoundedCornerShape(18.dp)
    Box(Modifier.offset { IntOffset(ax.roundToInt(), y.roundToInt()) }.size(104.dp, 148.dp).clip(shape).background(Color(0xFF1C1C24))
        .pointerInput(Unit) { detectTapGestures { tap() } }
        .pointerInput(Unit) {
            detectDragGestures(
                onDragStart = { drag = true },
                onDragEnd = { drag = false; x = if (x + w / 2 < sw / 2) m else sw - w - m },
                onDragCancel = { drag = false; x = if (x + w / 2 < sw / 2) m else sw - w - m },
                onDrag = { ch, a: Offset ->
                    ch.consume()
                    x = Math.min(Math.max(m, x + a.x), sw - w - m)
                    y = Math.min(Math.max(m, y + a.y), sh - h - m)
                })
        }
        .border(1.5.dp, Color.White.copy(alpha = .25f), shape), contentAlignment = Alignment.Center) {
        if (off || track == null) Icon(Icons.Rounded.VideocamOff, label, Modifier.size(26.dp), tint = Color.White.copy(alpha = .7f))
        else Rend(track, mirror, true, Modifier.fillMaxSize())
    }
}

/** Tombol bundar + label kecil. [on] = tombol sakelar yang menyala (putih); [color] = tombol berwarna (tolak/terima/akhiri). */
@Composable private fun CBtn(label: String, big: Boolean = false, on: Boolean = false, color: Color? = null, onTap: () -> Unit, icon: @Composable (Color) -> Unit) {
    val z = if (big) 64.dp else 56.dp
    val bg = color ?: if (on) Color.White else Color.White.copy(alpha = .16f)
    val fg = if (color == null && on) Color(0xFF111111) else Color.White
    Tap(onTap = onTap) {
        Column(Modifier.widthIn(min = 64.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(z).background(bg, CircleShape), contentAlignment = Alignment.Center) { icon(fg) }
            Spacer(Modifier.height(6.dp))
            HText(label, 11.5f, FontWeight.Bold, Color.White, maxLines = 1, align = TextAlign.Center)
        }
    }
}

@Composable private fun EndIcon(tint: Color, size: Int = 26) = Icon(Icons.Rounded.Call, null, Modifier.size(size.dp).rotate(135f), tint = tint)

@Composable fun CallScreen(c: CallSt) {
    val s = Store
    @Suppress("UNUSED_EXPRESSION") s.rev
    val t = s::t
    val now = rememberNow(1000)
    val ctx = LocalContext.current
    val ended = !c.live
    val ring = c.phase == "ringing"
    val active = c.phase == "active"
    val focus = c.focus && active && c.video
    val status = when {
        ended -> t(when (c.reason) {
            "rejected" -> if (c.mine) "call_rejected" else "call_ended"
            "busy" -> "call_busy"
            "missed" -> if (c.mine) "call_no_answer" else "call_missed"
            "network" -> "call_lost"
            else -> "call_ended"
        })
        ring -> t(if (c.video) "call_in_vc" else "call_in_voice")
        c.phase == "calling" -> t("call_calling")
        c.phase == "connecting" -> t("call_connecting")
        else -> mmss(Math.max(0L, (now - c.since) / 1000L).toInt())
    }
    val showVid = c.video && !ended && !ring
    val main = if (c.swapped) c.local else c.remote
    val mainOff = if (c.swapped) c.camOff else false
    val mainVideo = showVid && !mainOff && main != null
    val pipTrack = if (c.swapped) c.remote else c.local
    val pipOff = if (c.swapped) false else c.camOff

    BackHandler(true) {
        if (ended) Calls.closeEnded() else ctxActivity(ctx)?.moveTaskToBack(true)
    }

    Box(Modifier.fillMaxSize().background(CallBg).pointerInput(ended) { detectTapGestures { if (ended) Calls.closeEnded() } }) {
        if (mainVideo) Rend(main, c.swapped && c.front, false, Modifier.fillMaxSize())
        else Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(Color(0xFF26263A), CallBg), center = Offset(540f, 760f), radius = 1400f)), contentAlignment = Alignment.Center) {
            Box(Modifier.padding(bottom = 60.dp)) { Avatar(c.avatar, c.name, 132.dp) }
        }
        if (focus) Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { Calls.toggleFocus() } }) {
            HText(t("call_focus_hint"), 12f, FontWeight.Bold, Color.White.copy(alpha = .6f), align = TextAlign.Center,
                modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 18.dp))
        }
        if (!focus) Row(Modifier.fillMaxWidth().statusBarsPadding().padding(16.dp, 18.dp, 16.dp, 0.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f).padding(start = if (mainVideo) 0.dp else 40.dp), horizontalAlignment = if (mainVideo) Alignment.Start else Alignment.CenterHorizontally) {
                HText(c.name.ifEmpty { c.user }, 22f, FontWeight.ExtraBold, Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                HText(status, 15f, FontWeight.SemiBold, Color.White.copy(alpha = .85f))
            }
            if (active && c.video) Tap(Modifier.width(40.dp), onTap = { Calls.toggleFocus() }) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Rounded.CropFree, t("call_focus"), Modifier.size(22.dp), tint = Color.White)
                    HText(t("call_focus"), 10f, FontWeight.Bold, Color.White, maxLines = 1)
                }
            } else Spacer(Modifier.width(40.dp))
        }
        if (showVid && c.local != null) Pip(pipTrack, if (!c.swapped) c.front else false, pipOff, t("call_swap")) { Calls.toggleSwap() }
        if (!focus && !ended) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()
            .background(if (mainVideo) Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = .55f))) else Brush.verticalGradient(listOf(Color.Transparent, Color.Transparent)))
            .navigationBarsPadding().padding(12.dp, 16.dp, 12.dp, 28.dp)) {
            if (ring) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                CBtn(t("call_decline"), big = true, color = CallRed, onTap = { Calls.reject() }) { EndIcon(it) }
                CBtn(t("call_answer"), big = true, color = CallGreen, onTap = { Calls.answer() }) {
                    if (c.video) Icon(Icons.Rounded.Videocam, null, Modifier.size(28.dp), tint = it) else Icon(Icons.Rounded.Call, null, Modifier.size(26.dp), tint = it)
                }
            } else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                CBtn(t(if (c.muted) "call_unmute" else "call_mute"), on = c.muted, onTap = { Calls.toggleMute() }) { Icon(if (c.muted) Icons.Rounded.MicOff else Icons.Rounded.Mic, null, Modifier.size(24.dp), tint = it) }
                if (c.video) CBtn(t(if (c.camOff) "call_cam_on" else "call_cam_off"), on = c.camOff, onTap = { Calls.toggleCam() }) { Icon(if (c.camOff) Icons.Rounded.VideocamOff else Icons.Rounded.Videocam, null, Modifier.size(24.dp), tint = it) }
                if (c.video) CBtn(t("call_flip"), onTap = { Calls.flip() }) { Icon(Icons.Rounded.FlipCameraAndroid, null, Modifier.size(24.dp), tint = it) }
                CBtn(t("call_speaker"), on = c.speaker, onTap = { Calls.toggleSpeaker() }) { Icon(Icons.Rounded.VolumeUp, null, Modifier.size(24.dp), tint = it) }
                CBtn(t("call_end"), color = CallRed, onTap = { Calls.hangup("ended") }) { EndIcon(it) }
            }
        }
    }
}
