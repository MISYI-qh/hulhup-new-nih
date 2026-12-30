package app.misyi.hulhup

import android.content.Context
import android.graphics.Bitmap
import com.arthenica.ffmpegkit.FFmpegKit
import com.arthenica.ffmpegkit.FFmpegKitConfig
import com.arthenica.ffmpegkit.ReturnCode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Kompresi dengan FFmpeg Kit. Semua fungsi mengembalikan null bila gagal (termasuk HP 32-bit yang
 * tidak punya pustaka FFmpeg), supaya pemanggil memakai cara lama. Video tetap H.264 (Media3) agar bisa diputar di semua browser.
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
    suspend fun audio(ctx: Context, src: ByteArray, mulai: Int = 0, lama: Int = 0): ByteArray? = withContext(Dispatchers.IO) {
        val inp = File(ctx.cacheDir, "ffa_${System.nanoTime()}")
        try {
            inp.writeBytes(src)
            jalan(ctx, "opus") { out -> (if (lama > 0) listOf("-ss", "$mulai", "-t", "$lama") else emptyList()) + listOf("-i", inp.absolutePath, "-vn", "-c:a", "libopus", "-b:a", "32k", "-ac", "1", "-ar", "48000", out) }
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
}
