package app.misyi.hulhup

import androidx.compose.ui.composed
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import android.media.MediaRecorder
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*
import org.json.JSONObject
import java.io.File
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/** Satu klip audio yang direkam atau dipilih (durasi bebas, hasil kompres maks 4 MB). */
class AudioClip(val bytes: ByteArray, val ext: String, val ms: Int, val orig: ByteArray? = null) {
    val secs get() = Math.ceil(ms / 1000.0).toInt().coerceAtLeast(1)
    fun paket() = orig?.let { packMeta(it, bytes) } ?: bytes
}

suspend fun shareUrl(u: String) { Plat.share(u) }

suspend fun sharePost(a: A) {
    val head = if (a.desc.trim().isEmpty()) "" else "${a.desc.trim()}${if (a.long) "…" else ""}\n\n"
    Plat.share("$head${postLink(a.id)}")
}

suspend fun savePost(a: A) {
    val s = Store
    if (s.me == null) { toast(s.t("need_login")); return }
    try {
        val j = Api.req("POST", "/audios/${a.id}/save")
        a.saved = j.optBoolean("saved"); s.poke(); toast(s.t(if (a.saved) "saved_post" else "unsaved_post"))
        // Simpan = sekaligus salinan offline; batal simpan = hapus salinannya.
        try { if (a.saved != s.isOffline(a.id)) s.toggleOffline(a) } catch (_: Exception) {}
    } catch (e: Exception) { toast(s.err(e), true) }
}

fun openPost(a: A) { if (Store.me == null) { go("/login"); return }; Nav.go(Screen("/p/${PostCode.enc(a.id.toLong())}") { PostPage(a.id, seed = a) }) }

// ---------- perekam (lembar bawah) ----------
@Composable fun RecordSheet(done: (AudioClip?) -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    var bytes by remember { mutableStateOf<ByteArray?>(null) }
    var ext by remember { mutableStateOf("m4a") }
    var asli by remember { mutableStateOf<ByteArray?>(null) } // berkas sebelum dikompres, untuk cek AI di server
    var ms by remember { mutableIntStateOf(0) }
    var recording by remember { mutableStateOf(false) }
    var previewing by remember { mutableStateOf(false) }
    var rec by remember { mutableStateOf<MediaRecorder?>(null) }
    var file by remember { mutableStateOf<File?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }
    DisposableEffect(Unit) { onDispose { job?.cancel(); try { rec?.release() } catch (_: Exception) {}; Store.stop() } }

    suspend fun stop() {
        job?.cancel()
        try { rec?.stop() } catch (_: Exception) {}
        try { rec?.release() } catch (_: Exception) {}
        rec = null; ext = "m4a"
        val mentah = try { file?.readBytes() } catch (_: Exception) { null }
        val kecil = mentah?.let { Kompres.audio(Store.app, it) }
        asli = if (kecil != null) mentah else null
        if (kecil != null) ext = "opus"
        bytes = kecil ?: mentah
        recording = false
    }
    suspend fun start() {
        if (recording) { stop(); return }
        try {
            if (!Plat.micPermission()) { toast(s.t("mic_denied"), true); return }
            val f = File(Store.app.cacheDir, "h${System.currentTimeMillis()}.m4a"); file = f
            @Suppress("DEPRECATION") val r = if (android.os.Build.VERSION.SDK_INT >= 31) MediaRecorder(Store.app) else MediaRecorder()
            r.setAudioSource(MediaRecorder.AudioSource.MIC); r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC); r.setAudioChannels(1); r.setAudioEncodingBitRate(32000); r.setAudioSamplingRate(44100)
            r.setOutputFile(f.absolutePath); r.prepare(); r.start(); rec = r
            if (previewing) { Store.stop(); previewing = false }
            recording = true; ms = 0; bytes = null
            val t0 = System.currentTimeMillis()
            job = sc.launch { while (true) { delay(100); ms = (System.currentTimeMillis() - t0).toInt().coerceAtLeast(0); if (ms >= 5 * 60000) { stop(); break } } }
        } catch (_: Exception) { toast(s.t("e_server"), true) }
    }
    suspend fun useAudio(raw: ByteArray, rext: String, secs: Int) {
        val r = Pair(raw, rext)
        Store.stop()
        val kecil = Kompres.audio(Store.app, r.first)?.takeIf { it.size < r.first.size } // jangan sampai malah membesar
        asli = if (kecil != null) r.first else null
        bytes = kecil ?: r.first; ext = if (kecil != null) "opus" else r.second.lowercase(); ms = (if (secs < 1) 1 else secs) * 1000; previewing = false
    }
    suspend fun pick() {
        val r = Plat.pickFile(arrayOf("audio/*")) ?: return
        if (r.first.size > 100 * 1024 * 1024) { toast(s.t("e_too_big"), true); return } // penjaga memori HP
        val secs = Plat.audioSecs(r.first, r.second)
        if (secs == null) { toast(s.t("e_bad_file"), true); return }
        if (secs <= 301) { useAudio(r.first, r.second, secs); return }
        // lebih dari 5 menit: pengguna memilih bagian yang dipakai
        val mulai = sheet<Int> { done -> PilihBagian(secs, 300, done) } ?: return
        val potong = Kompres.audio(Store.app, r.first, mulai, 300)
        if (potong == null) { toast(s.t("e_audio_max"), true); return }
        Store.stop(); asli = r.first; bytes = potong; ext = "opus"; ms = 300_000; previewing = false
    }
    suspend fun preview() {
        val b = bytes ?: return
        if (previewing) { Store.stop(); previewing = false; return }
        previewing = true
        try { Store.playBytes(-777, b, loop = false) { previewing = false } } catch (_: Exception) { previewing = false }
    }

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        HText(s.t("rec_title"), 18f, FontWeight.ExtraBold)
        Spacer(Modifier.height(18.dp))
        val sz by animateDpAsState(if (recording) 84.dp else 112.dp, tween(300), label = "rs")
        val rad by animateDpAsState(if (recording) 26.dp else 56.dp, tween(300), label = "rr")
        Tap(onTap = { sc.launch { start() } }) { Box(Modifier.size(sz).background(if (recording) Heart else btnBg(), RoundedCornerShape(rad)), contentAlignment = Alignment.Center) { Icon(if (recording) Wi.stop_rounded else Wi.mic_rounded, null, Modifier.size(40.dp), tint = Cream) } }
        Spacer(Modifier.height(14.dp))
        HText(mmss(ms / 1000), 18f, FontWeight.ExtraBold)
        Spacer(Modifier.height(6.dp))
        HText(s.t("rec_hint"), 13f, color = sub(), align = TextAlign.Center)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PBtn(s.t("pick"), if (recording) null else ({ sc.launch { pick() } }), ghost = true, icon = Wi.audio_file_outlined, modifier = Modifier.weight(1f))
            if (bytes != null && !recording) PBtn(s.t("preview"), { sc.launch { preview() } }, ghost = true, icon = if (previewing) Wi.pause_rounded else Wi.play_arrow_rounded, modifier = Modifier.weight(1f))
        }
        Spacer(Modifier.height(10.dp))
        PBtn(s.t("use_audio"), if (bytes == null || recording) null else ({ val b = bytes!!; if (b.size > 4 * 1024 * 1024) toast(s.t("rec_over"), true) else done(AudioClip(b, ext, ms, asli)) }), icon = Wi.check_rounded)
    }
}

// ---------- pemutar kecil ----------
fun fileKey(a: A, i: Int) = if (i == 0) a.id else -(a.id * 20 + i)
fun bgmUrl(a: A) = a.files[(a.files.indices.firstOrNull { a.isBgmFile(it) } ?: a.bgmIdx).coerceIn(0, a.files.size - 1)].optString("url")

/** Berkas sebuah post: foto (galeri), tiap audio biasa dengan pemutarnya sendiri, dan backsound. Post lama (satu jenis berkas) tampil seperti dulu. */
@Composable fun PostFiles(a: A, scope: Any?) {
    if (Store.me == null) return
    val photos = a.photoIdx; val audios = a.audioIdx
    Column {
        if (photos.isNotEmpty()) PostGallery(a, photos)
        if (audios.isNotEmpty()) {
            audios.forEach { i -> FileBar(fileKey(a, i), a.files[i].optString("url"), a.files[i].optInt("secs"), scope) { Store.countPlay(a) } }
            if (a.ai && audios.first() == 0) AiTag(Store.t(if (a.aiKind == "edited") "ai_audio_edit" else "ai_audio")) // deteksi AI hanya untuk berkas pertama
        }
        if (a.hasBgmFile) BgmBar(a, scope)
    }
}

/** Gelombang suara khas Hulhup: tinggi batang diturunkan dari kunci audio, jadi tiap post punya bentuknya sendiri. */
fun waveShape(seed: Int, n: Int): List<Double> {
    var x = ((seed.toLong() * 2654435761L + 40503L) and 0x7fffffff)
    fun rnd(): Double { x = (x * 1103515245L + 12345L) and 0x7fffffff; return x.toDouble() / 0x7fffffff }
    val raw = List(n) { rnd() }
    return List(n) { i ->
        val a = raw[i]; val b = raw[(i + 1) % n]; val c = raw[(i + n - 1) % n]
        val env = .55 + .45 * sin(PI * (i + .5) / n)
        (.18 + .82 * (a * .6 + b * .2 + c * .2)) * env
    }
}

/** Progres dibaca di fase gambar ([progress] lambda) supaya gelombang bergerak 60 fps tanpa komposisi ulang. */
@Composable fun rememberPlayFrac(on: Boolean, totalOf: () -> Int): () -> Float {
    val f = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(on) {
        if (!on) { f.floatValue = 0f; return@LaunchedEffect }
        while (true) { androidx.compose.runtime.withFrameNanos { }; f.floatValue = (Store.curMs().toFloat() / totalOf().coerceAtLeast(1)).coerceIn(0f, 1f) }
    }
    return { f.floatValue }
}

@Composable fun Wave(seed: Int, progress: () -> Float, played: Color, rest: Color, now: Color, modifier: Modifier) {
    val shapes = remember(seed) { HashMap<Int, List<Double>>() }
    Canvas(modifier) {
        val progress = progress()
        val gap = 3.dp.toPx(); val w = 3.dp.toPx()
        val n = ((size.width + gap) / (w + gap)).toInt().coerceIn(8, 80)
        val hs = shapes.getOrPut(n) { waveShape(seed, n) }; val cur = (progress * n).toInt()
        for (i in 0 until n) {
            val h = (size.height * hs[i]).toFloat().coerceIn(4.dp.toPx(), size.height)
            drawRoundRect(if (progress <= 0f) rest else if (i < cur) played else if (i == cur) now else rest, Offset(i * (w + gap), (size.height - h) / 2), Size(w, h), CornerRadius(2.dp.toPx()))
        }
    }
}

/** Pemutar satu audio: tombol putar, gelombang suara, waktu, dan kecepatan (0.5×–2×). */
/** Memilih awal potongan [len] detik dari audio yang lebih panjang. */
@Composable private fun PilihBagian(dur: Int, len: Int, done: (Int?) -> Unit) {
    var a by remember { mutableFloatStateOf(0f) }
    fun t(x: Int) = "${x / 60}:${(x % 60).toString().padStart(2, '0')}"
    Column(Modifier.fillMaxWidth()) {
        HText(Store.t("trim_title_a"), 18f, FontWeight.ExtraBold)
        HText(Store.t("trim_note_a").replace("{n}", t(dur)), 14f, color = sub(), modifier = Modifier.padding(top = 6.dp, bottom = 14.dp))
        HText("${t(a.toInt())} – ${t(a.toInt() + len)}", 16f, FontWeight.Bold)
        androidx.compose.material3.Slider(value = a, onValueChange = { a = it }, valueRange = 0f..(dur - len).toFloat())
        Box(Modifier.padding(top = 12.dp, bottom = 8.dp)) { PBtn(Store.t("trim_use"), { done(a.toInt()) }) }
    }
}

/** Melaporkan apakah elemen terlihat di layar (minimal 25%); dipakai agar audio/video berhenti saat di-scroll keluar. */
fun Modifier.visTrack(on: (Boolean) -> Unit): Modifier = composed {
    val h = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * androidx.compose.ui.platform.LocalDensity.current.density
    var last by remember { mutableStateOf<Boolean?>(null) }
    this.onGloballyPositioned { c ->
        val b = if (c.isAttached) c.boundsInWindow() else null
        val vis = b != null && b.height > 0f && (minOf(b.bottom, h) - maxOf(b.top, 0f)) >= b.height * 0.25f
        if (last != vis) { last = vis; on(vis) }
    }
}
@Composable fun FileBar(keyId: Int, url: String, secs: Int, scope: Any? = null, needLogin: Boolean = false, onStart: (() -> Unit)? = null) {
    val s = Store; val sc = rememberCoroutineScope(); s.rev
    val on = s.playing == keyId
    val ms = s.posMs
    val total = (if (on && s.dur > 0) s.dur else if (secs > 0) secs * 1000 else 15000).coerceAtLeast(1)
    DisposableEffect(keyId) { onDispose { if (!needLogin && Store.playing == keyId) Store.stop() } }
    Row(Modifier.visTrack { v -> if (!v && !needLogin && Store.playing == keyId) Store.stop() }.padding(top = 10.dp).fillMaxWidth().border(if (on) 1.4.dp else 1.dp, ink().copy(alpha = if (on) .5f else .12f), RoundedCornerShape(16.dp)).padding(8.dp, 8.dp, 12.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Tap(onTap = { if (needLogin && s.me == null) { go("/login"); return@Tap }; if (!on) onStart?.invoke(); sc.launch { try { s.playUrl(keyId, url, scope = scope) } catch (_: Exception) { toast(s.t("e_server"), true) } } }) {
            val r by animateDpAsState(if (on) 12.dp else 20.dp, tween(220), label = "fb")
            Box(Modifier.size(40.dp).background(if (on) Brand else btnBg(), RoundedCornerShape(r)), contentAlignment = Alignment.Center) { Icon(if (on) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.size(22.dp), tint = if (on) Color.White else Cream) }
        }
        Spacer(Modifier.width(12.dp))
        Wave(keyId, rememberPlayFrac(on) { if (Store.dur > 0) Store.dur else total }, ink(), ink().copy(alpha = .2f), Brand, Modifier.weight(1f).height(32.dp))
        Spacer(Modifier.width(10.dp))
        HText(if (on) mmss(ms / 1000) else if (secs > 0) mmss(secs) else "·", 12.5f, FontWeight.Bold, if (on) ink() else sub())
        Spacer(Modifier.width(6.dp))
        Tap(scale = .92f, onTap = { s.cycleRate() }) { HText(rateText(s.rate), 12f, FontWeight.ExtraBold, if (s.rate == 1.0f) sub() else acc(), modifier = Modifier.padding(horizontal = 4.dp, vertical = 6.dp)) }
    }
}
fun rateText(r: Float): String = if (r == Math.round(r).toFloat()) "${r.toInt()}×" else "${r.toString().trimEnd('0')}×"

/** Penanda untuk audio yang terdeteksi buatan AI. */
@Composable fun AiTag(label: String) {
    val pink = Color(0xFFD6336C)
    Row(Modifier.padding(top = 8.dp)) {
        Row(Modifier.background(pink.copy(alpha = .12f), RoundedCornerShape(10.dp)).padding(horizontal = 9.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.auto_awesome_rounded, null, Modifier.size(13.dp), tint = pink); Spacer(Modifier.width(5.dp)); HText(label, 12f, FontWeight.Bold, pink)
        }
    }
}

/** Satu audio pada form post: gelombang + putar + ganti/hapus. */
@Composable fun AudioSlot(clip: AudioClip, playing: Boolean, onPlay: () -> Unit, onPick: (() -> Unit)?, onClear: () -> Unit) {
    Row(Modifier.fillMaxWidth().border(1.4.dp, ink().copy(alpha = .5f), RoundedCornerShape(20.dp)).padding(10.dp, 10.dp, 6.dp, 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Tap(onTap = onPlay) { Box(Modifier.size(44.dp).background(if (playing) Brand else btnBg(), RoundedCornerShape(if (playing) 13.dp else 22.dp)), contentAlignment = Alignment.Center) { Icon(if (playing) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.size(24.dp), tint = if (playing) Color.White else Cream) } }
        Spacer(Modifier.width(12.dp))
        Wave(clip.bytes.size, { 0f }, ink(), ink().copy(alpha = .35f), Brand, Modifier.weight(1f).height(34.dp))
        Spacer(Modifier.width(10.dp)); HText(mmss(clip.secs), 13.5f, FontWeight.ExtraBold)
        IconBtn(Wi.refresh_rounded, color = sub()) { onPick?.invoke() }
        IconBtn(Wi.close_rounded, color = sub()) { onClear() }
    }
}

/** Penanda backsound: audio post yang terputar otomatis saat post terlihat. Pembaca bisa mematikannya. */
@Composable fun BgmBar(a: A, scope: Any? = null) {
    if (Store.me == null) return
    val s = Store; val sc = rememberCoroutineScope(); s.rev
    val live = s.bgmKey == a.id && !s.bgmMuted
    DisposableEffect(a.id) { onDispose { if (Store.bgmKey == a.id) Store.stopBgm() } }
    Row(Modifier.visTrack { v -> if (!v && Store.bgmKey == a.id) Store.stopBgm() }.padding(top = 6.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Icon(Wi.music_note_rounded, null, Modifier.size(15.dp), tint = if (live) ink() else sub().copy(alpha = .8f)); Spacer(Modifier.width(5.dp))
        HText(if (a.bgmSrc > 0) (a.bgmTitle.ifEmpty { s.t("jeyp_from") }) + " · @" + a.bgmBy + " · #" + a.bgmSrc else s.t("bgm_tag"), 14f, if (live) FontWeight.Bold else FontWeight.Medium, if (live) ink() else sub(), Modifier.weight(1f), maxLines = 1)
        Tap(onTap = { s.setBgmMuted(!s.bgmMuted); if (s.bgmKey != a.id && !s.bgmMuted && a.files.isNotEmpty()) sc.launch { s.playBgm(a.id, bgmUrl(a), scope = scope) } }) {
            Icon(if (s.bgmMuted) Wi.volume_off_rounded else Wi.volume_up_rounded, null, Modifier.padding(6.dp).size(20.dp), tint = if (s.bgmMuted) sub() else ink())
        }
    }
}
