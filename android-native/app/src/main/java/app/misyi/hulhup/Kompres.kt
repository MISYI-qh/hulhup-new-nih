package app.misyi.hulhup

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFmpegKitConfig
import com.arthenica.ffmpegkit.ReturnCode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Kompresi dengan FFmpeg Kit. Semua fungsi mengembalikan null bila gagal (termasuk HP 32-bit yang
 * tidak punya pustaka FFmpeg), supaya pemanggil memakai cara lama.
 */
object Kompres {
    private fun jalan(ctx: Context, ext: String, args: (String) -> List<String>): ByteArray? {
        val out = File(ctx.cacheDir, "ff_${System.nanoTime()}.$ext")
        return try {
            val s = FFmpegKit.executeWithArguments((listOf("-y") + args(out.absolutePath)).toTypedArray())
            if (ReturnCode.isSuccess(s.returnCode) && out.length() > 0) out.readBytes() else null
        } catch (_: Throwable) { null } finally { out.delete() }
    }

    /** Opus 32k mono 48 kHz. */
    suspend fun audio(ctx: Context, src: ByteArray): ByteArray? = withContext(Dispatchers.IO) {
        val inp = File(ctx.cacheDir, "ffa_${System.nanoTime()}")
        try {
            inp.writeBytes(src)
            jalan(ctx, "opus") { out -> listOf("-i", inp.absolutePath, "-vn", "-c:a", "libopus", "-b:a", "32k", "-ac", "1", "-ar", "48000", out) }
        } catch (_: Throwable) { null } finally { inp.delete() }
    }

    /** WebP Q80, lebar maks 1080px (foto kecil tidak diperbesar). Bitmap sudah diputar sesuai EXIF. */
    fun foto(ctx: Context, bmp: Bitmap): ByteArray? {
        val inp = File(ctx.cacheDir, "ffi_${System.nanoTime()}.png")
        return try {
            inp.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            jalan(ctx, "webp") { out -> listOf("-i", inp.absolutePath, "-vf", "scale=min(1080\\,iw):-1", "-c:v", "libwebp", "-q:v", "80", out) }
        } catch (_: Throwable) { null } finally { inp.delete() }
    }

    /** H.265 CRF 28 preset medium, FPS asli, audio AAC 64k. hvc1 + yuv420p supaya bisa diputar lebih banyak perangkat. */
    suspend fun video(ctx: Context, uri: Uri, secs: Int): ByteArray? = withContext(Dispatchers.IO) {
        try {
            val inp = FFmpegKitConfig.getSafParameterForRead(ctx, uri)
            jalan(ctx, "mp4") { out ->
                listOf("-i", inp, "-t", "$secs", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx265", "-crf", "28", "-preset", "medium",
                    "-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", out)
            }
        } catch (_: Throwable) { null }
    }
}
