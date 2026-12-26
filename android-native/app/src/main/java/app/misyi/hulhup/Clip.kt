package app.misyi.hulhup

import android.media.MediaCodec
import android.media.MediaDataSource
import android.media.MediaExtractor
import android.media.MediaFormat
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Potongan audio yang diputar (ms). Berkas aslinya utuh; hanya bagian ini yang dibunyikan. */
object Clips {
    private val ranges = java.util.concurrent.ConcurrentHashMap<String, Pair<Int, Int>>()
    private val cache = LinkedHashMap<String, ByteArray>()

    fun set(url: String, j: org.json.JSONObject) {
        val f = j.optInt("from", 0); val t = j.optInt("to", 0)
        if (t > f) ranges[url] = f to t else ranges.remove(url)
    }
    fun get(url: String): Pair<Int, Int>? = ranges[url]

    /** Byte yang dibunyikan untuk [url]: utuh bila tanpa potongan. */
    suspend fun apply(url: String, b: ByteArray): ByteArray {
        val r = ranges[url] ?: return b
        val key = "$url ${r.first}-${r.second}"
        synchronized(cache) { cache[key] }?.let { return it }
        val out = cut(b, r.first, r.second) ?: return b
        synchronized(cache) { if (cache.size >= 4) cache.remove(cache.keys.first()); cache[key] = out }
        return out
    }

    /**
     * Dekode berurutan lalu ambil rentang [fromMs, toMs) sebagai WAV. Sengaja tidak memakai seek: rekaman
     * webm dari web tidak bisa di-seek oleh pemutar, jadi ClippingMediaSource gagal untuk berkas itu.
     */
    suspend fun cut(b: ByteArray, fromMs: Int, toMs: Int): ByteArray? = withContext(Dispatchers.Default) {
        val ex = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            ex.setDataSource(object : MediaDataSource() {
                override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                    if (position >= b.size) return -1
                    val n = minOf(size, (b.size - position).toInt()); System.arraycopy(b, position.toInt(), buffer, offset, n); return n
                }
                override fun getSize(): Long = b.size.toLong()
                override fun close() {}
            })
            val track = (0 until ex.trackCount).firstOrNull { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true } ?: return@withContext null
            ex.selectTrack(track)
            val fmt = ex.getTrackFormat(track)
            var rate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE); var ch = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            val c = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME)!!); codec = c
            c.configure(fmt, null, null, 0); c.start()
            val pcm = ByteArrayOutputStream(); val info = MediaCodec.BufferInfo()
            var inputDone = false; var done = false; var frames = 0L; var idle = 0
            while (!done && idle < 500) {
                if (!inputDone) {
                    val i = c.dequeueInputBuffer(5000)
                    if (i >= 0) {
                        val n = ex.readSampleData(c.getInputBuffer(i)!!, 0)
                        if (n < 0) { c.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inputDone = true }
                        else { c.queueInputBuffer(i, 0, n, ex.sampleTime, 0); ex.advance() }
                    }
                }
                val o = c.dequeueOutputBuffer(info, 5000)
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { rate = c.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE); ch = c.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT) }
                if (o >= 0) {
                    idle = 0
                    val buf = c.getOutputBuffer(o)!!
                    val size = ch * 2; val count = info.size / size
                    // posisi dihitung dari jumlah bingkai terdekode, tidak bergantung pada stempel waktu wadah
                    val a = fromMs.toLong() * rate / 1000; val z = toMs.toLong() * rate / 1000
                    val s = (a - frames).coerceIn(0, count.toLong()).toInt(); val e = (z - frames).coerceIn(0, count.toLong()).toInt()
                    if (e > s) { val part = ByteArray((e - s) * size); buf.position(info.offset + s * size); buf.get(part); pcm.write(part) }
                    frames += count
                    c.releaseOutputBuffer(o, false)
                    if (frames >= z || info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) done = true
                } else idle++
            }
            if (pcm.size() == 0) null else wav(pcm.toByteArray(), rate, ch)
        } catch (_: Exception) { null }
        finally { try { codec?.stop() } catch (_: Exception) {}; try { codec?.release() } catch (_: Exception) {}; try { ex.release() } catch (_: Exception) {} }
    }

    private fun wav(pcm: ByteArray, rate: Int, ch: Int): ByteArray {
        val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        h.put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(ch.toShort())
            .putInt(rate).putInt(rate * ch * 2).putShort((ch * 2).toShort()).putShort(16).put("data".toByteArray()).putInt(pcm.size)
        return h.array() + pcm
    }
}

private fun clock(s: Int) = "${s / 60}:${(s % 60).toString().padStart(2, '0')}"

/** Baris opsional "bagian yang diputar". [value] dalam ms; null = bawaan (utuh). */
@Composable fun RangeRow(load: suspend () -> ByteArray?, secs: Int, value: Pair<Int, Int>?, onPick: (Pair<Int, Int>) -> Unit) {
    if (secs < 2) return
    val s = Store; val sc = rememberCoroutineScope()
    val part = value != null && !(value.first == 0 && value.second >= secs * 1000)
    Tap(onTap = { sc.launch { sheet<Pair<Int, Int>> { done -> RangeSheet(load, secs, value) { done(it) } }?.let(onPick) } }) {
        Row(Modifier.fillMaxWidth().padding(10.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Tune, null, Modifier.size(18.dp), tint = if (part) ink() else sub()); Spacer(Modifier.width(8.dp))
            HText(s.t("rg_row"), 13.5f, FontWeight.Bold, if (part) ink() else sub(), Modifier.weight(1f))
            HText(if (part) "${clock(value!!.first / 1000)} – ${clock((value.second + 999) / 1000)}" else s.t("rg_all"), 13.5f, FontWeight.Bold, if (part) ink() else sub())
        }
    }
}

@Composable private fun RangeSheet(load: suspend () -> ByteArray?, secs: Int, init: Pair<Int, Int>?, done: (Pair<Int, Int>?) -> Unit) {
    val s = Store; val sc = rememberCoroutineScope()
    var a by remember { mutableIntStateOf(init?.let { it.first / 1000 } ?: 0) }
    var b by remember { mutableIntStateOf(init?.let { ((it.second + 999) / 1000).coerceAtMost(secs) } ?: secs) }
    var on by remember { mutableStateOf(false) }; var raw by remember { mutableStateOf<ByteArray?>(null) }; var tok by remember { mutableIntStateOf(0) }
    fun halt() { tok++; if (on) { on = false; Store.stop() } }
    DisposableEffect(Unit) { onDispose { halt() } }
    suspend fun preview() {
        if (on) { halt(); return }
        val id = ++tok; on = true
        try {
            val src = raw ?: load()?.also { raw = it } ?: throw ApiErr("network")
            val cut = Clips.cut(src, a * 1000, b * 1000) ?: throw ApiErr("bad_file")
            if (id == tok) Store.playBytes(-778, cut, loop = false) { if (id == tok) on = false }
        } catch (e: Exception) { if (id == tok) on = false; toast(s.err(e), true) }
    }
    Column(Modifier.fillMaxWidth()) {
        HText(s.t("rg_title"), 18f, FontWeight.ExtraBold)
        HText(s.t("rg_note"), 14f, color = sub(), modifier = Modifier.padding(top = 6.dp, bottom = 14.dp))
        Row { HText(s.t("rg_from"), 14f, FontWeight.Bold, modifier = Modifier.weight(1f)); HText(clock(a), 14f, FontWeight.Bold) }
        Slider(a.toFloat(), { halt(); a = it.toInt().coerceIn(0, secs - 1); if (b <= a) b = a + 1 }, valueRange = 0f..secs.toFloat())
        Row { HText(s.t("rg_to"), 14f, FontWeight.Bold, modifier = Modifier.weight(1f)); HText(clock(b), 14f, FontWeight.Bold) }
        Slider(b.toFloat(), { halt(); b = it.toInt().coerceIn(1, secs); if (a >= b) a = b - 1 }, valueRange = 0f..secs.toFloat())
        PBtn("${s.t(if (on) "rg_stop" else "preview")} ${clock(a)} – ${clock(b)}", { sc.launch { preview() } }, ghost = true)
        Spacer(Modifier.height(10.dp))
        PBtn(s.t("rg_all"), { done(0 to secs * 1000) }, ghost = true)
        Spacer(Modifier.height(10.dp))
        PBtn(s.t("rg_use"), { done(a * 1000 to b * 1000) })
    }
}

fun rangeQuery(r: Pair<Int, Int>?): Map<String, String> = if (r == null) emptyMap() else mapOf("from" to "${r.first}", "to" to "${r.second}")
