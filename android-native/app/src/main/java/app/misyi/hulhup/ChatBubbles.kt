package app.misyi.hulhup

import androidx.compose.animation.core.animateFloat
import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

private fun bubbleShape(mine: Boolean) =
    if (mine) RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 6.dp, bottomStart = 20.dp)
    else RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 6.dp)

/** Teks yang hanya berisi emoji ditampilkan besar tanpa gelembung. */
fun emojiOnly(t: String): Boolean {
    if (t.isBlank() || t.length > 16) return false
    var any = false
    var i = 0
    while (i < t.length) {
        val cp = t.codePointAt(i); i += Character.charCount(cp)
        if (cp == 32) continue
        val ty = Character.getType(cp)
        if (ty == Character.OTHER_SYMBOL.toInt()) { any = true; continue }
        val ok = ty == Character.MODIFIER_SYMBOL.toInt() || ty == Character.FORMAT.toInt() || ty == Character.NON_SPACING_MARK.toInt() || ty == Character.ENCLOSING_MARK.toInt()
        if (!ok) return false
    }
    return any
}

/** Warna gelembung: milikku = ink (teks bg), lawan = abu muda. */
@Composable private fun bubbleBg(mine: Boolean): Color = if (mine) ink() else soft()
@Composable private fun bubbleFg(mine: Boolean): Color = if (mine) bgOf() else ink()

/** Satu baris pesan (gelembung + waktu + centang + reaksi). */
@Composable fun MsgRow(m: Msg, reacts: List<String>, selMode: Boolean, selected: Boolean, tick: Int, now: Long, tail: Boolean,
                       onTap: () -> Unit, onLong: () -> Unit, onImage: (Msg) -> Unit, onOnce: (Msg) -> Unit) {
    val s = Store
    Row(Modifier.fillMaxWidth().tapLong(onTap, onLong).padding(horizontal = 14.dp, vertical = if (tail) 3.dp else 1.dp), verticalAlignment = Alignment.CenterVertically) {
        if (selMode) Box(Modifier.padding(end = 10.dp).size(24.dp).background(if (selected) Brand else Color.Transparent, CircleShape).border(2.dp, if (selected) Brand else sub(), CircleShape), contentAlignment = Alignment.Center) {
            if (selected) Icon(Wi.check_rounded, null, Modifier.size(16.dp), tint = Color.White)
        }
        Box(Modifier.weight(1f), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
            Column(horizontalAlignment = if (m.mine) Alignment.End else Alignment.Start) {
                val b = m.body
                val locked = !m.mine && m.lockUntil > now
                val bare = !m.gone && !locked && !m.once && b != null && ((b.t == "text" && emojiOnly(b.text) && b.reply == null) || b.t == "image" || b.t == "video")
                Box(Modifier.padding(bottom = if (reacts.isNotEmpty()) 12.dp else 0.dp)) {
                    when {
                        m.gone -> DeletedBubble(m)
                        locked -> LockedBubble(m)
                        m.once -> OnceCard(m, selMode, onLong, onOnce)
                        b == null -> Plain(m.mine, s.t("chat_cant"), italic = true)
                        b.t == "text" -> if (bare) HText(b.text, 40f) else Column(horizontalAlignment = if (m.mine) Alignment.End else Alignment.Start) { Quoted(m.mine, b) { Text1(m.mine, b.text) }; ChatEmbed(b.text) }
                        b.t == "image" -> ImageBubble(m, b, selMode, onLong, onImage)
                        b.t == "video" -> VideoBubble(m, b, selMode, onLong)
                        b.t == "audio" || b.t == "voice" -> AudioBubble(m, b, selMode, onLong)
                        else -> Plain(m.mine, s.t("chat_cant"), italic = true)
                    }
                    if (reacts.isNotEmpty()) Row(Modifier.align(if (m.mine) Alignment.BottomStart else Alignment.BottomEnd).offset(y = 12.dp).background(Color.White, CircleShape).border(1.dp, Color(0x22000000), CircleShape).padding(horizontal = 6.dp, vertical = 2.dp)) {
                        HText(reacts.joinToString(""), 14f, color = Color.Black)
                    }
                }
                if (tail || m.st.isNotEmpty()) Row(Modifier.padding(top = 3.dp, start = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    HText(chatHm(m.vis), 11.5f, FontWeight.SemiBold, sub())
                    if (m.mine) {
                        Spacer(Modifier.width(6.dp))
                        when (m.st) {
                            "sending" -> Icon(Wi.schedule_rounded, null, Modifier.size(13.dp), tint = sub())
                            "failed" -> Icon(Wi.error_outline_rounded, null, Modifier.size(14.dp), tint = Heart)
                            else -> if (!m.gone) CTick(tick, 14.dp)
                        }
                    }
                }
                if (m.st == "failed") Tap(onTap = m.retry) { HText(s.t("chat_failed_retry"), 11.5f, FontWeight.Bold, Heart) }
                if (!m.gone && m.expires > 0) {
                    val left = m.expires - now
                    ChatChip(Wi.schedule_rounded, s.t("chat_expires_in").replace("{t}", leftText(left.coerceAtLeast(1000L))))
                }
                if (locked) ChatChip(Wi.lock_rounded, s.t("chat_locked_until").replace("{w}", lockText(m.lockUntil)))
            }
        }
    }
}

fun lockText(ms: Long): String = if (sameDay(ms, System.currentTimeMillis())) chatHm(ms) else whenFull(ms)

@Composable fun ChatChip(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(Modifier.padding(top = 3.dp).background(soft(), RoundedCornerShape(12.dp)).padding(8.dp, 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(12.dp), tint = sub()); Spacer(Modifier.width(4.dp)); HText(text, 11.5f, FontWeight.Bold, sub())
    }
}

@Composable private fun Text1(mine: Boolean, t: String) =
    androidx.compose.material3.Text(linkText(t, if (mine) bubbleFg(mine) else Brand, underline = mine), color = bubbleFg(mine), fontSize = 15.5.sp, lineHeight = 21.7.sp, fontFamily = Outfit)

/** Kutipan post Hulhup, media, atau kartu halaman dari tautan di pesan. */
@Composable private fun ChatEmbed(t: String) {
    if (!linkRe.containsMatchIn(t)) return
    Column(Modifier.padding(top = 4.dp).width(270.dp)) {
        quoteRef(t)?.let { QuoteCard(it.id) }
        MediaStrip(postMedia(t, emptyList()))
    }
}

@Composable private fun Plain(mine: Boolean, t: String, italic: Boolean = false) {
    Box(Modifier.widthIn(max = 280.dp).clip(bubbleShape(mine)).background(if (mine) bubbleBg(true) else soft()).padding(14.dp, 9.dp)) {
        androidx.compose.material3.Text(t, color = (if (mine) bgOf() else sub()), fontSize = 14.sp, fontStyle = if (italic) FontStyle.Italic else FontStyle.Normal, fontFamily = Outfit)
    }
}

/** Gelembung dengan kutipan balasan (bila ada). */
@Composable private fun Quoted(mine: Boolean, b: CBody, content: @Composable () -> Unit) {
    Column(Modifier.widthIn(max = 290.dp).clip(bubbleShape(mine)).background(bubbleBg(mine)).padding(14.dp, 9.dp)) {
        val r = b.reply
        if (r != null) Row(Modifier.padding(bottom = 6.dp).height(IntrinsicSize.Min).background(bubbleFg(mine).copy(alpha = .12f), RoundedCornerShape(10.dp)).padding(8.dp, 5.dp)) {
            Box(Modifier.width(3.dp).fillMaxHeight().background(Brand, RoundedCornerShape(2.dp))); Spacer(Modifier.width(8.dp))
            Column {
                HText(Store.t(if (r.optBoolean("mine")) "chat_you" else "chat_them"), 11.5f, FontWeight.ExtraBold, Brand)
                HText(r.optString("text"), 13f, color = bubbleFg(mine).copy(alpha = .8f), maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
        }
        content()
    }
}

@Composable private fun DeletedBubble(m: Msg) {
    Row(Modifier.widthIn(max = 290.dp).clip(bubbleShape(m.mine)).background(soft()).padding(12.dp, 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Wi.trash_line, null, Modifier.size(18.dp), tint = sub()); Spacer(Modifier.width(8.dp))
        Column {
            androidx.compose.material3.Text(Store.t("chat_deleted"), color = sub(), fontSize = 14.sp, fontStyle = FontStyle.Italic, fontFamily = Outfit)
            if (m.goneAt > 0) HText(Store.t("chat_deleted_at").replace("{w}", chatHm(m.goneAt)), 11.5f, color = sub())
        }
    }
}

@Composable private fun LockedBubble(m: Msg) {
    Row(Modifier.widthIn(max = 290.dp).clip(bubbleShape(false)).background(soft()).padding(10.dp, 9.dp, 14.dp, 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(34.dp).background(ink().copy(alpha = .12f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.lock_rounded, null, Modifier.size(18.dp), tint = ink()) }
        Spacer(Modifier.width(10.dp))
        HText(Store.t("chat_locked"), 14.5f, FontWeight.SemiBold)
    }
}

@Composable private fun OnceCard(m: Msg, selMode: Boolean, onLong: () -> Unit, onOnce: (Msg) -> Unit) {
    val s = Store
    val label = s.t(if (!m.mine && m.opened) "chat_once_done" else "chat_once_p")
    val on = !m.mine && !m.opened && !selMode
    Tap(onTap = if (on) ({ onOnce(m) }) else null, onLong = if (on) onLong else null) {
        Row(Modifier.widthIn(max = 290.dp).clip(bubbleShape(m.mine)).background(if (m.mine) bubbleBg(true) else soft()).padding(12.dp, 10.dp, 14.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.once_line, null, Modifier.size(24.dp), tint = if (m.mine) bgOf() else ink())
            Spacer(Modifier.width(10.dp))
            Column {
                HText(label, 14f, FontWeight.Bold, if (m.mine) bgOf() else ink())
                if (m.mine) HText(s.t(if (m.opened) "chat_once_opened" else "chat_once_unopened"), 12f, color = bgOf().copy(alpha = .7f))
            }
        }
    }
}

@Composable private fun ImageBubble(m: Msg, b: CBody, selMode: Boolean, onLong: () -> Unit, onImage: (Msg) -> Unit) {
    var bmp by remember(m.id, m.media) { mutableStateOf<Bitmap?>(m.prev) }
    var failed by remember(m.id, m.media) { mutableStateOf(false) }
    LaunchedEffect(m.id, m.media) {
        if (bmp == null && m.media.isNotEmpty()) { try { bmp = Chat.bitmap(m.media, b.key) } catch (_: Exception) { failed = true } }
    }
    val ratio = if (b.w > 0 && b.h > 0) (b.w.toFloat() / b.h).coerceIn(.6f, 1.8f) else 1f
    val cur = bmp
    val open = cur != null && !selMode
    Tap(onTap = if (open) ({ onImage(m) }) else null, scale = .98f, onLong = if (open) onLong else null) {
        Box(Modifier.width(230.dp).aspectRatio(ratio).clip(RoundedCornerShape(20.dp)).background(soft()), contentAlignment = Alignment.Center) {
            if (cur != null) Image(cur.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else if (failed) Icon(Wi.broken_image_outlined, null, Modifier.size(30.dp), tint = sub())
            else androidx.compose.material3.CircularProgressIndicator(Modifier.size(24.dp), color = ink(), strokeWidth = 2.dp)
        }
    }
}

/** Video di chat: bingkai pertama + tombol putar; diketuk → layar penuh. */
@Composable private fun VideoBubble(m: Msg, b: CBody, selMode: Boolean, onLong: () -> Unit) {
    var frame by remember(m.id, m.media) { mutableStateOf<Bitmap?>(null) }
    var file by remember(m.id, m.media) { mutableStateOf<java.io.File?>(null) }
    var failed by remember(m.id, m.media) { mutableStateOf(false) }
    val id = m.media.ifEmpty { b.media }
    LaunchedEffect(m.id, id) {
        if (id.isEmpty()) return@LaunchedEffect
        try {
            val f = Chat.videoFile(id, b.key, true); file = f
            frame = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { try { val r = android.media.MediaMetadataRetriever(); try { r.setDataSource(f.absolutePath); r.getFrameAtTime(0) } finally { r.release() } } catch (_: Throwable) { null } }
        } catch (_: Exception) { failed = true }
    }
    val ratio = if (b.w > 0 && b.h > 0) (b.w.toFloat() / b.h).coerceIn(.6f, 1.8f) else 1.4f
    val open = file != null && !selMode
    Tap(onTap = if (open) ({ val f = file; if (f != null) Nav.go(Screen("chat-video") { ChatVideoViewer(f) }) }) else null, scale = .98f, onLong = if (!selMode) onLong else null) {
        Box(Modifier.width(230.dp).aspectRatio(ratio).clip(RoundedCornerShape(20.dp)).background(Color.Black), contentAlignment = Alignment.Center) {
            val fr = frame
            if (fr != null) Image(fr.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            when {
                failed -> Icon(Wi.broken_image_outlined, null, Modifier.size(30.dp), tint = Color.White)
                file == null -> androidx.compose.material3.CircularProgressIndicator(Modifier.size(24.dp), color = Color.White, strokeWidth = 2.dp)
                else -> Box(Modifier.size(52.dp).background(Color.Black.copy(alpha = .5f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.play_arrow_rounded, null, Modifier.size(34.dp), tint = Color.White) }
            }
            if (b.secs > 0) HText(mmss(b.secs), 11.5f, FontWeight.Bold, Color.White, Modifier.align(Alignment.BottomEnd).padding(8.dp))
        }
    }
}

/** Pil hitam: tombol putar, gelombang batang, durasi. */
@Composable fun AudioBubble(m: Msg, b: CBody, selMode: Boolean = false, onLong: (() -> Unit)? = null) {
    val s = Store; val sc = rememberCoroutineScope()
    val pk = 1_000_000 + m.id
    @Suppress("UNUSED_EXPRESSION") s.rev
    val on = s.playing == pk
    var loading by remember { mutableStateOf(false) }
    val total = if (s.dur > 0) s.dur else b.secs * 1000
    val frac = if (on && total > 0) (s.posMs.toFloat() / total).coerceIn(0f, 1f) else 0f
    val bars: List<Int> = if (b.wave.size >= 8) b.wave else List(40) { i -> 6 + ((i * 7) % 13) }
    val fg = bgOf(); val dim = bgOf().copy(alpha = .35f)
    // gelombang bergerak selama diputar; durasi memakai catatan pesan bila berkas tidak menyimpannya
    val anim = androidx.compose.animation.core.rememberInfiniteTransition(label = "wv")
    val phase by anim.animateFloat(0f, (2 * Math.PI).toFloat(), androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(900, easing = androidx.compose.animation.core.LinearEasing)), label = "wvp")
    Row(Modifier.widthIn(max = 280.dp).clip(RoundedCornerShape(26.dp)).background(ink()).padding(8.dp, 8.dp, 16.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
        val play: () -> Unit = play@{
            if (m.media.isEmpty() || loading) return@play
            sc.launch {
                if (on) { s.stop(); return@launch }
                loading = true
                try { val bytes = Chat.mediaBytes(m.media, b.key); s.playBytes(pk, bytes, false) { } } catch (e: Exception) { toast(Chat.cerr(e), true) }
                loading = false
            }
        }
        Tap(onTap = if (selMode) null else play, onLong = if (selMode) null else onLong) {
            Box(Modifier.size(40.dp).background(fg, CircleShape), contentAlignment = Alignment.Center) {
                if (loading) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = ink(), strokeWidth = 2.dp)
                else Icon(if (on) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.size(26.dp), tint = ink())
            }
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f, false)) {
            if (b.t == "audio" && b.name.isNotEmpty()) HText(b.name, 12f, FontWeight.Bold, fg, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 150.dp))
            Canvas(Modifier.width(150.dp).height(26.dp)) {
                val n = bars.size; val gap = 2.dp.toPx(); val w = (size.width - gap * (n - 1)) / n
                for (i in 0 until n) {
                    val move = if (on) .75f + .4f * kotlin.math.sin(phase + i * .9f) else 1f
                    val h = (size.height * (bars[i].coerceIn(2, 31) / 31f) * move).coerceIn(3.dp.toPx(), size.height)
                    drawRoundRect(if (i.toFloat() / n < frac) fg else dim, Offset(i * (w + gap), (size.height - h) / 2f), Size(w, h), CornerRadius(w / 2f))
                }
            }
        }
        Spacer(Modifier.width(10.dp))
        HText(mmss(if (on && s.dur > 0) (s.posMs / 1000) else b.secs), 12.5f, FontWeight.Bold, fg)
    }
}
