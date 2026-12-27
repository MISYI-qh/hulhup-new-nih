package app.misyi.hulhup

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MicOff
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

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

@Composable private fun EndIcon(tint: Color, size: Int = 26) = Icon(Wi.call_rounded, null, Modifier.size(size.dp).rotate(135f), tint = tint)

@Composable fun CallScreen(c: CallSt) {
    val s = Store
    @Suppress("UNUSED_EXPRESSION") s.rev
    val t = s::t
    val now = rememberNow(1000)
    val ctx = LocalContext.current
    val ended = !c.live
    val ring = c.phase == "ringing"
    val retry = ended && c.mine && c.reason in Calls.RETRY
    val status = when {
        ended -> t(when (c.reason) {
            "rejected" -> if (c.mine) "call_rejected" else "call_ended"
            "busy" -> "call_busy"
            "missed" -> if (!c.mine) "call_missed" else if (c.rang) "call_no_answer" else "call_unreachable"
            "network" -> "call_lost"
            else -> "call_ended"
        })
        ring -> t("call_in_voice")
        c.phase == "calling" -> t(if (c.rang) "call_ringing" else "call_calling")
        c.phase == "connecting" -> t("call_connecting")
        else -> mmss(Math.max(0L, (now - c.since) / 1000L).toInt())
    }

    BackHandler(true) {
        if (ended) Calls.closeEnded() else ctxActivity(ctx)?.moveTaskToBack(true)
    }

    Box(Modifier.fillMaxSize().background(CallBg).pointerInput(Unit) { detectTapGestures { } }) {
        Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(Color(0xFF26263A), CallBg), center = Offset(540f, 760f), radius = 1400f)), contentAlignment = Alignment.Center) {
            Box(Modifier.padding(bottom = 60.dp)) { Avatar(c.avatar, c.name, 132.dp) }
        }
        Column(Modifier.fillMaxWidth().statusBarsPadding().padding(24.dp, 18.dp, 24.dp, 0.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            HText(c.name.ifEmpty { c.user }, 22f, FontWeight.ExtraBold, Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            HText(status, 15f, FontWeight.SemiBold, Color.White.copy(alpha = .85f))
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().navigationBarsPadding().padding(12.dp, 16.dp, 12.dp, 28.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                when {
                    retry -> {
                        CBtn(t("call_close"), onTap = { Calls.closeEnded() }) { Icon(Wi.close_rounded, null, Modifier.size(24.dp), tint = it) }
                        CBtn(t("call_again"), color = CallGreen, onTap = { Calls.redial() }) { Icon(Wi.call_rounded, null, Modifier.size(26.dp), tint = it) }
                    }
                    ended -> Spacer(Modifier.height(78.dp))
                    ring -> {
                        CBtn(t("call_decline"), big = true, color = CallRed, onTap = { Calls.reject() }) { EndIcon(it) }
                        CBtn(t("call_answer"), big = true, color = CallGreen, onTap = { Calls.answer() }) { Icon(Wi.call_rounded, null, Modifier.size(26.dp), tint = it) }
                    }
                    else -> {
                        CBtn(t(if (c.muted) "call_unmute" else "call_mute"), on = c.muted, onTap = { Calls.toggleMute() }) { Icon(if (c.muted) Wi.mic_off_rounded else Wi.mic_rounded, null, Modifier.size(24.dp), tint = it) }
                        CBtn(t("call_speaker"), on = c.speaker, onTap = { Calls.toggleSpeaker() }) { Icon(Wi.volume_up_rounded, null, Modifier.size(24.dp), tint = it) }
                        CBtn(t("call_end"), color = CallRed, onTap = { Calls.hangup("ended") }) { EndIcon(it) }
                    }
                }
            }
        }
    }
}
