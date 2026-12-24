package app.misyi.hulhup

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.effect.Presentation
import androidx.media3.transformer.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File

/** Hasil kompres foto/video: isi berkas, jenis (image|video), ekstensi, dan lama (detik, 1 untuk foto). */
/** Kotak MP4/MOV tingkat atas selain mdat (metadata asli) untuk detektor Deks di server; video dikompres ulang sehingga metadatanya hilang. */
fun mp4Meta(ctx: Context, uri: Uri): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    try {
        ctx.contentResolver.openInputStream(uri)?.use { ins ->
            val inp = java.io.DataInputStream(java.io.BufferedInputStream(ins)); var total = 0L
            while (out.size() < 900_000) {
                val hd = ByteArray(8); try { inp.readFully(hd) } catch (_: Exception) { break }
                var size = java.nio.ByteBuffer.wrap(hd, 0, 4).int.toLong() and 0xffffffffL
                val type = String(hd, 4, 4, Charsets.ISO_8859_1); var hdr = 8
                if (size == 1L) { val e = ByteArray(8); inp.readFully(e); size = java.nio.ByteBuffer.wrap(e).long; hdr = 16 }
                if (size < hdr) break
                val body = size - hdr
                if (type != "mdat" && size <= 600_000 && hdr == 8) { val b = ByteArray(body.toInt()); inp.readFully(b); out.write(hd); out.write(b) }
                else { var left = body; while (left > 0) { val n = inp.skip(left); if (n <= 0) { if (inp.read() < 0) return@use else left-- } else left -= n } }
                total += size
            }
        }
    } catch (_: Throwable) { }
    return out.toByteArray()
}
fun packMeta(meta: ByteArray, stored: ByteArray): ByteArray {
    if (9 + meta.size + stored.size > 4_300_000) return stored // berkas asli hanya ikut bila muat dalam satu kiriman
    val h = java.nio.ByteBuffer.allocate(9).order(java.nio.ByteOrder.BIG_ENDIAN)
    h.put(0x44).put(0x4b).put(0x53).put(0x31).put(1).putInt(meta.size)
    return h.array() + meta + stored
}
class MediaClip(val kind: String, val bytes: ByteArray, val ext: String, val secs: Int, val bmp: Bitmap? = null, val orig: ByteArray? = null, val src: Int = 0)

/** Foto: FFmpeg Kit (Kompres.kt), cadangan maks sisi 1280px JPEG ~q72. Video (maks 10 dtk, ~640p H.264 700kbps + AAC 64kbps, target <3MB). */
object MediaPrep {
    /** Gambar buram mungil (lebar 20 px, ±500 byte, base64) yang ikut tersimpan di data post agar tampil seketika sebelum foto tajam datang. */
    fun blur(bmp: Bitmap): String = try {
        val w = 20; val h = maxOf(1, Math.round(w * bmp.height / bmp.width.toFloat()))
        val s = Bitmap.createScaledBitmap(bmp, w, h, true); val bo = ByteArrayOutputStream(); s.compress(Bitmap.CompressFormat.JPEG, 50, bo)
        android.util.Base64.encodeToString(bo.toByteArray(), android.util.Base64.NO_WRAP)
    } catch (_: Throwable) { "" }

    suspend fun image(ctx: Context, uri: Uri): MediaClip? = withContext(Dispatchers.IO) {
        try {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, o) }
            if (o.outWidth <= 0 || o.outHeight <= 0) return@withContext null
            var sample = 1; while (maxOf(o.outWidth, o.outHeight) / sample > 2560) sample *= 2
            val raw = ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: return@withContext null
            // putar sesuai EXIF
            val rot = try { ctx.contentResolver.openInputStream(uri)?.use { androidx.exifinterface.media.ExifInterface(it).getAttributeInt(androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION, 1) } ?: 1 } catch (_: Throwable) { 1 }
            val deg = when (rot) { 6 -> 90f; 3 -> 180f; 8 -> 270f; else -> 0f }
            val k = 1280f / maxOf(raw.width, raw.height)
            val m = android.graphics.Matrix().apply { if (k < 1f) postScale(k, k); if (deg != 0f) postRotate(deg) }
            val bmp = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
            val webp = Kompres.foto(ctx, bmp)?.takeIf { it.size <= 4_000_000 }
            var q = 72; var out: ByteArray
            do { val bo = ByteArrayOutputStream(); bmp.compress(Bitmap.CompressFormat.JPEG, q, bo); out = bo.toByteArray(); q -= 8 } while (out.size > 500_000 && q >= 40)
            val orig = try { ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }?.takeIf { it.size <= 25_000_000 } } catch (_: Throwable) { null }
            if (webp != null) MediaClip("image", webp, "webp", 1, bmp, orig) else MediaClip("image", out, "jpg", 1, bmp, orig)
        } catch (_: Throwable) { null }
    }

    /** Null bila gagal; error "too_big" dilempar lewat ApiErr bila hasil tetap terlalu besar. */
    /** Durasi video (ms), 0 bila tidak terbaca. */
    fun duration(ctx: Context, uri: Uri): Long = try { val r = MediaMetadataRetriever(); r.setDataSource(ctx, uri); val d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L; r.release(); d } catch (_: Throwable) { 0L }
    suspend fun video(ctx: Context, uri: Uri, maxSecs: Int = 10, startMs: Long = 0L): MediaClip? {
        val sz = try { ctx.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: 0L } catch (_: Throwable) { 0L }
        if (sz > 60L * 1024 * 1024) throw ApiErr("video_big_input")
        val capMs = maxSecs.coerceIn(1, 45) * 1000L
        var durMs = 0L; var w = 0; var h = 0
        try {
            val r = MediaMetadataRetriever(); r.setDataSource(ctx, uri)
            durMs = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            if (rot == 90 || rot == 270) { val t = w; w = h; h = t }
            r.release()
        } catch (_: Throwable) { return null }
        if (durMs <= 0) return null
        val srcMs = durMs; val st = startMs.coerceIn(0L, (srcMs - 1000L).coerceAtLeast(0L)); durMs = (srcMs - st).coerceAtLeast(1000L)
        val out = File(ctx.cacheDir, "up_${System.nanoTime()}.mp4")
        val done = CompletableDeferred<Boolean>()
        withContext(Dispatchers.Main) {
            try {
                val mi = MediaItem.Builder().setUri(uri).setClippingConfiguration(MediaItem.ClippingConfiguration.Builder().setStartPositionMs(st).setEndPositionMs(st + minOf(capMs, durMs)).build()).build()
                val tall = h >= w
                val edited = EditedMediaItem.Builder(mi).setEffects(Effects(emptyList(), listOf(Presentation.createForHeight(if (tall) 640 else 360)))).build()
                val enc = DefaultEncoderFactory.Builder(ctx)
                    .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(((3_400_000L * 8) / minOf(capMs, durMs).coerceAtLeast(1000L) * 1000 - 64_000).coerceIn(250_000L, 700_000L).toInt()).build())
                    .setRequestedAudioEncoderSettings(AudioEncoderSettings.Builder().setBitrate(64_000).build()).build()
                val t = Transformer.Builder(ctx).setVideoMimeType(MimeTypes.VIDEO_H264).setAudioMimeType(MimeTypes.AUDIO_AAC).setEncoderFactory(enc)
                    .addListener(object : Transformer.Listener {
                        override fun onCompleted(composition: Composition, exportResult: ExportResult) { done.complete(true) }
                        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { done.complete(false) }
                    }).build()
                t.start(edited, out.absolutePath)
            } catch (_: Throwable) { done.complete(false) }
        }
        val ok = done.await()
        return withContext(Dispatchers.IO) {
            try {
                if (!ok || !out.exists()) null else {
                    val b = out.readBytes()
                    if (b.size > 4_000_000) throw ApiErr("media_big")
                    MediaClip("video", b, "mp4", Math.min(maxSecs, Math.ceil(durMs / 1000.0).toInt()).coerceAtLeast(1), null, null, Math.ceil(srcMs / 1000.0).toInt())
                }
            } finally { out.delete() }
        }
    }

    /** Potong audio [startMs, startMs+maxSecs) jadi m4a (AAC mono 64 kbps). Null bila gagal. */
    suspend fun audioCut(ctx: Context, src: ByteArray, ext: String, startMs: Long, maxSecs: Int): ByteArray? {
        val inF = File(ctx.cacheDir, "ac_${System.nanoTime()}.${ext.ifEmpty { "bin" }}"); val out = File(ctx.cacheDir, "ao_${System.nanoTime()}.m4a")
        return try {
            withContext(Dispatchers.IO) { inF.writeBytes(src) }
            val done = CompletableDeferred<Boolean>()
            withContext(Dispatchers.Main) {
                try {
                    val mi = MediaItem.Builder().setUri(Uri.fromFile(inF)).setClippingConfiguration(MediaItem.ClippingConfiguration.Builder().setStartPositionMs(startMs).setEndPositionMs(startMs + maxSecs * 1000L).build()).build()
                    val edited = EditedMediaItem.Builder(mi).setRemoveVideo(true).build()
                    val enc = DefaultEncoderFactory.Builder(ctx).setRequestedAudioEncoderSettings(AudioEncoderSettings.Builder().setBitrate(64_000).build()).build()
                    val t = Transformer.Builder(ctx).setAudioMimeType(MimeTypes.AUDIO_AAC).setEncoderFactory(enc).addListener(object : Transformer.Listener {
                        override fun onCompleted(composition: Composition, exportResult: ExportResult) { done.complete(true) }
                        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { done.complete(false) }
                    }).build()
                    t.start(edited, out.absolutePath)
                } catch (_: Throwable) { done.complete(false) }
            }
            if (done.await() && out.exists()) withContext(Dispatchers.IO) { out.readBytes() } else null
        } catch (_: Throwable) { null } finally { inF.delete(); out.delete() }
    }
}
