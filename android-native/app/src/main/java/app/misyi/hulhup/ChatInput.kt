package app.misyi.hulhup

import android.graphics.Bitmap
import android.media.MediaRecorder
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Pilihan berlaku untuk pesan berikutnya (chip di atas kolom ketik). */
class ChatOpts {
    var ttlAt by mutableLongStateOf(0L)
    var lockAt by mutableLongStateOf(0L)
    var schedAt by mutableLongStateOf(0L)
    var once by mutableStateOf(false)
    fun clear() { ttlAt = 0L; lockAt = 0L; schedAt = 0L; once = false }
    fun any() = ttlAt > 0 || lockAt > 0 || schedAt > 0 || once
}

private const val DAY30 = 30L * 86400000L

/** Pemilih tanggal + jam dengan pintasan 1 jam / 8 jam / 24 jam. Null bila dibatalkan. */
suspend fun pickWhen(title: String, note: String): Long? = sheet<Long> { done -> WhenBody(title, note, done) }

@Composable private fun WhenBody(title: String, note: String, done: (Long?) -> Unit) {
    val s = Store
    var at by remember { mutableLongStateOf(roundMin(System.currentTimeMillis() + 3600000L)) }
    val now = System.currentTimeMillis()
    val ok = at > now + 30000L && at <= now + DAY30
    Column(Modifier.heightIn(max = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * .8f).dp).verticalScroll(rememberScrollState())) {
        HText(title, 18f, FontWeight.ExtraBold, modifier = Modifier.padding(start = 4.dp, bottom = 4.dp))
        HText(note, 13f, color = sub(), lh = 1.4f, modifier = Modifier.padding(start = 4.dp, bottom = 12.dp))
        Row(Modifier.padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((h, l) in listOf(1 to "chat_w_1h", 8 to "chat_w_8h", 24 to "chat_w_24h")) {
                Tap(onTap = { at = roundMin(System.currentTimeMillis() + h * 3600000L) }) {
                    Box(Modifier.background(soft(), RoundedCornerShape(18.dp)).padding(14.dp, 9.dp)) { HText(s.t(l), 13.5f, FontWeight.Bold) }
                }
            }
        }
        DateTimePick(at) { at = it }
        HText(whenFull(at) + if (ok) "" else " · " + s.t("chat_w_bad"), 12.5f, FontWeight.Bold, if (ok) sub() else Heart, modifier = Modifier.padding(top = 10.dp, bottom = 12.dp))
        PBtn(s.t("chat_w_set"), if (ok) ({ done(at) }) else null, icon = Wi.check_rounded)
    }
}

@Composable private fun PlusMenu(done: (String?) -> Unit) {
    val s = Store
    @Composable fun item(i: ImageVector, k: String, id: String) = Tap(Modifier.fillMaxWidth(), .98f, onTap = { done(id) }) {
        Row(Modifier.padding(bottom = 8.dp).fillMaxWidth().background(soft(), RoundedCornerShape(22.dp)).padding(18.dp, 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(22.dp), tint = ink()); Spacer(Modifier.width(14.dp)); HText(s.t(k), 15.5f, FontWeight.SemiBold)
        }
    }
    Column(Modifier.heightIn(max = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * .75f).dp).verticalScroll(rememberScrollState())) {
        item(Wi.photo_camera_outlined, "chat_m_cam", "cam")
        item(Wi.photo_library_outlined, "chat_m_gal", "gal")
        item(Wi.audio_file_outlined, "chat_m_aud", "aud")
        item(Wi.ttl_line, "chat_m_ttl", "ttl")
        item(Wi.lock_line, "chat_m_lock", "lock")
        item(Wi.event_rounded, "chat_m_sched", "sched")
        item(Wi.once_line, "chat_m_once", "once")
    }
}

private fun waveOf(a: List<Int>): List<Int> {
    if (a.isEmpty()) return List(40) { 4 }
    return List(40) { i ->
        val from = i * a.size / 40
        val to = maxOf(from + 1, (i + 1) * a.size / 40).coerceAtMost(a.size)
        val m = a.subList(from, to).maxOrNull() ?: 0
        (Math.sqrt(m / 32767.0) * 31).toInt().coerceIn(2, 31)
    }
}

private fun mimeForAudio(bytes: ByteArray, ext: String): String = mimeOf(bytes) ?: when (ext.lowercase()) {
    "m4a", "aac", "mp4" -> "audio/mp4"; "ogg", "opus" -> "audio/ogg"; "wav" -> "audio/wav"; "flac" -> "audio/flac"; "webm" -> "audio/webm"; else -> "audio/mpeg"
}

/**
 * Kolom ketik: tombol +, input, mikrofon / kirim. [onText] kirim teks; [onMedia] kirim (jenis, meta tanpa media/key, isi, pratinjau foto).
 */
@Composable fun ChatComposer(opts: ChatOpts, reply: Msg?, onClearReply: () -> Unit, onText: (String) -> Unit, onMedia: (String, JSONObject, ByteArray, Bitmap?) -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var prep by remember { mutableStateOf(false) }
    var rec by remember { mutableStateOf<MediaRecorder?>(null) }
    var recFile by remember { mutableStateOf<File?>(null) }
    var recMs by remember { mutableIntStateOf(0) }
    var recJob by remember { mutableStateOf<Job?>(null) }
    val amps = remember { mutableListOf<Int>() }
    DisposableEffect(Unit) { onDispose { recJob?.cancel(); try { rec?.release() } catch (_: Exception) {} } }

    fun stopRec(send: Boolean) {
        recJob?.cancel(); recJob = null
        val r = rec; val f = recFile; val ms = recMs
        rec = null; recMs = 0
        try { r?.stop() } catch (_: Exception) {}
        try { r?.release() } catch (_: Exception) {}
        val bytes: ByteArray? = if (send && f != null && ms >= 700) { try { f.readBytes() } catch (_: Exception) { null } } else null
        try { f?.delete() } catch (_: Exception) {}
        if (bytes != null && bytes.isNotEmpty()) {
            val meta = JSONObject().put("t", "voice").put("mime", "audio/mp4").put("secs", maxOf(1, (ms + 500) / 1000)).put("wave", JSONArray(waveOf(amps.toList())))
            sc.launch { // dikompres dulu (Opus 32k); gagal atau malah membesar: rekaman asli
                val kecil = Kompres.audio(Store.app, bytes)?.takeIf { it.size < bytes.size }
                if (kecil != null) meta.put("mime", "audio/ogg")
                onMedia("voice", meta, kecil ?: bytes, null)
            }
        } else if (send) toast(s.t("chat_rec_short"), true)
    }
    suspend fun startRec() {
        if (rec != null) return
        if (!Plat.micPermission()) { toast(s.t("mic_denied"), true); return }
        try {
            s.stop()
            val f = File(Store.app.cacheDir, "vn${System.currentTimeMillis()}.m4a"); recFile = f
            @Suppress("DEPRECATION") val r = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(Store.app) else MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC); r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC); r.setAudioChannels(1); r.setAudioEncodingBitRate(48000); r.setAudioSamplingRate(44100)
            r.setOutputFile(f.absolutePath); r.prepare(); r.start()
            rec = r; amps.clear(); recMs = 0
            val t0 = System.currentTimeMillis()
            recJob = sc.launch {
                while (true) {
                    delay(100)
                    recMs = (System.currentTimeMillis() - t0).toInt()
                    try { amps.add(r.maxAmplitude) } catch (_: Exception) {}
                    if (recMs >= 300000) { stopRec(true); break }
                }
            }
        } catch (_: Exception) { toast(s.t("e_server"), true); try { rec?.release() } catch (_: Exception) {}; rec = null }
    }

    suspend fun sendPhoto(uri: android.net.Uri?) {
        if (uri == null) return
        prep = true
        try {
            val c = MediaPrep.image(Store.app, uri)
            if (c == null) { toast(s.t("e_bad_file"), true); return }
            val bm = c.bmp
            val meta = JSONObject().put("t", "image").put("mime", if (c.ext == "webp") "image/webp" else "image/jpeg").put("w", bm?.width ?: 0).put("h", bm?.height ?: 0)
            onMedia("image", meta, c.bytes, bm)
        } finally { prep = false }
    }
    suspend fun sendVideo(uri: android.net.Uri) {
        prep = true
        try {
            toast(s.t("chat_video_prep"))
            var w = 0; var h = 0
            withContext(Dispatchers.IO) { try { val r = android.media.MediaMetadataRetriever(); r.setDataSource(Store.app, uri)
                w = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                h = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                val rot = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                if (rot == 90 || rot == 270) { val t = w; w = h; h = t }; r.release() } catch (_: Throwable) {} }
            val c = MediaPrep.video(Store.app, uri, 45)
            if (c == null) { toast(s.t("e_bad_file"), true); return }
            onMedia("video", JSONObject().put("t", "video").put("mime", "video/mp4").put("w", w).put("h", h).put("secs", c.secs), c.bytes, null)
        } catch (e: ApiErr) { toast(s.t("chat_e_too_big"), true) } finally { prep = false }
    }
    suspend fun sendGallery() {
        val u = Plat.pickMedia() ?: return
        if (Store.app.contentResolver.getType(u)?.startsWith("video") == true) sendVideo(u) else sendPhoto(u)
    }
    suspend fun sendAudio() {
        val u = Plat.pickUri(arrayOf("audio/*")) ?: return
        prep = true
        try {
            val cr = Store.app.contentResolver
            val got = withContext(Dispatchers.IO) {
                try {
                    val sz = cr.openFileDescriptor(u, "r")?.use { it.statSize } ?: 0L
                    if (sz > 25L * 1024 * 1024) null else {
                        var nm = ""
                        cr.query(u, null, null, null, null)?.use { c -> if (c.moveToFirst()) { val i = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME); if (i >= 0) nm = c.getString(i) ?: "" } }
                        val b = cr.openInputStream(u)?.use { it.readBytes() }
                        if (b == null) null else Pair(b, nm)
                    }
                } catch (_: Exception) { null }
            }
            if (got == null) { toast(s.t("e_too_big"), true); return }
            var bytes = got.first
            val name = got.second.ifEmpty { "audio" }
            val ext = name.substringAfterLast('.', "")
            val secs = Plat.audioSecs(bytes, ext)
            if (secs == null) { toast(s.t("e_bad_file"), true); return }
            var mime = mimeForAudio(bytes, ext)
            val small = Kompres.audio(Store.app, bytes)?.takeIf { it.size < bytes.size }
            if (small != null) { bytes = small; mime = "audio/ogg" }
            if (bytes.size > 3_900_000) { toast(s.t("chat_e_too_big"), true); return }
            onMedia("audio", JSONObject().put("t", "audio").put("mime", mime).put("name", name).put("secs", secs), bytes, null)
        } finally { prep = false }
    }

    suspend fun menu() {
        val k = sheet<String> { done -> PlusMenu(done) } ?: return
        when (k) {
            "cam" -> sendPhoto(Plat.capture(false))
            "gal" -> sendGallery()
            "aud" -> sendAudio()
            "ttl" -> { val at = pickWhen(s.t("chat_m_ttl"), s.t("chat_m_ttl_d")); if (at != null) opts.ttlAt = at }
            "lock" -> { val at = pickWhen(s.t("chat_m_lock"), s.t("chat_m_lock_d")); if (at != null) opts.lockAt = at }
            "sched" -> { val at = pickWhen(s.t("chat_m_sched"), s.t("chat_m_sched_d")); if (at != null) opts.schedAt = at }
            "once" -> { opts.once = true; toast(s.t("chat_once_on")) }
        }
    }

    @Composable fun chip(i: ImageVector, label: String, onX: () -> Unit) {
        Row(Modifier.padding(end = 8.dp).background(soft(), RoundedCornerShape(16.dp)).padding(start = 10.dp, top = 4.dp, bottom = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(i, null, Modifier.size(14.dp), tint = ink()); Spacer(Modifier.width(5.dp)); HText(label, 12f, FontWeight.Bold, maxLines = 1)
            Tap(onTap = onX) { Box(Modifier.size(26.dp), contentAlignment = Alignment.Center) { Icon(Wi.close_rounded, null, Modifier.size(14.dp), tint = sub()) } }
        }
    }

    Column(Modifier.fillMaxWidth()) {
        if (reply != null) Row(Modifier.padding(12.dp, 4.dp, 12.dp, 0.dp).fillMaxWidth().background(soft(), RoundedCornerShape(16.dp)).padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.reply_line, null, Modifier.size(18.dp), tint = Brand); Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                HText(s.t(if (reply.mine) "chat_you" else "chat_them"), 11.5f, FontWeight.ExtraBold, Brand)
                HText(Chat.snippet(reply.body), 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconBtn(Wi.close_rounded, color = sub()) { onClearReply() }
        }
        if (opts.any()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(12.dp, 6.dp, 4.dp, 0.dp)) {
            if (opts.ttlAt > 0) chip(Wi.ttl_line, s.t("chat_chip_ttl").replace("{w}", whenText(opts.ttlAt))) { opts.ttlAt = 0L }
            if (opts.lockAt > 0) chip(Wi.lock_rounded, s.t("chat_chip_lock").replace("{w}", whenText(opts.lockAt))) { opts.lockAt = 0L }
            if (opts.schedAt > 0) chip(Wi.event_rounded, s.t("chat_chip_sched").replace("{w}", whenText(opts.schedAt))) { opts.schedAt = 0L }
            if (opts.once) chip(Wi.visibility_rounded, s.t("chat_chip_once")) { opts.once = false }
        }
        if (rec != null) Row(Modifier.padding(12.dp, 8.dp).fillMaxWidth().height(52.dp), verticalAlignment = Alignment.CenterVertically) {
            Tap(onTap = { stopRec(false) }) { Box(Modifier.size(48.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.trash_line, null, Modifier.size(22.dp), tint = Heart) } }
            Row(Modifier.weight(1f).padding(horizontal = 12.dp).height(48.dp).background(soft(), RoundedCornerShape(24.dp)).padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(10.dp).background(Heart, CircleShape)); Spacer(Modifier.width(10.dp))
                HText(mmss(recMs / 1000), 16f, FontWeight.ExtraBold)
                Spacer(Modifier.width(10.dp)); HText(s.t("chat_recording"), 13f, color = sub())
            }
            Tap(onTap = { stopRec(true) }) { Box(Modifier.size(48.dp).background(Brand, CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.send_rounded, null, Modifier.size(22.dp), tint = Color.White) } }
        } else Row(Modifier.padding(12.dp, 8.dp).fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            Tap(onTap = if (prep) null else ({ sc.launch { menu() } })) {
                Box(Modifier.size(48.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) {
                    if (prep) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = ink(), strokeWidth = 2.dp) else Icon(Wi.add_rounded, null, Modifier.size(26.dp), tint = ink())
                }
            }
            Box(Modifier.weight(1f).padding(horizontal = 8.dp).heightIn(min = 48.dp).background(soft(), RoundedCornerShape(24.dp)).padding(horizontal = 16.dp, vertical = 12.dp), contentAlignment = Alignment.CenterStart) {
                if (text.isEmpty()) HText(s.t("chat_hint"), 15f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicTextField(text, { text = it.take(4000) }, Modifier.fillMaxWidth(), visualTransformation = LinkHighlight, textStyle = TextStyle(fontSize = 15.5.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), maxLines = 5)
            }
            if (text.isBlank()) Tap(onTap = { sc.launch { startRec() } }) { Box(Modifier.size(48.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.mic_rounded, null, Modifier.size(24.dp), tint = ink()) } }
            else Tap(onTap = { val t = text.trim(); text = ""; onText(t) }) { Box(Modifier.size(48.dp).background(Brand, CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.send_rounded, null, Modifier.size(22.dp), tint = Color.White) } }
        }
    }
}
