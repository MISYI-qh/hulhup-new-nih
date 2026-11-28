package app.misyi.manager

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/** Memasang dan memperbarui Hulhup. Unduhan lewat jalur berkunci; pemasangan lewat PackageInstaller sistem. */
object Updater {
    const val PKG = "app.misyi.hulhup"
    private const val BASE = "https://hulhup.my.id"
    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()

    fun installedBuild(c: Context): Int = try {
        val v = c.packageManager.getPackageInfo(PKG, 0).versionName ?: ""
        v.substringAfterLast('.').toIntOrNull() ?: 0
    } catch (_: Exception) { -1 } // -1 = belum terpasang

    /** Nomor build terbaru di server, atau null bila gagal. */
    fun latestBuild(): Int? = try {
        val rq = Request.Builder().url("$BASE/version.json?t=${System.currentTimeMillis()}").header("x-hulhup-key", BuildConfig.DL_KEY).build()
        http.newCall(rq).execute().use { r -> if (!r.isSuccessful) null else JSONObject(r.body!!.string()).optString("build", "0").toIntOrNull() }
    } catch (_: Exception) { null }

    private fun apkUrl(): String {
        val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: ""
        return if (abi.startsWith("armeabi")) "$BASE/hulhup-32.apk" else "$BASE/hulhup.apk"
    }

    /** Unduh APK; [onProgress] 0..1. Melempar bila gagal. */
    fun download(c: Context, onProgress: (Float) -> Unit): File {
        val f = File(c.cacheDir, "hulhup.apk"); f.delete()
        val rq = Request.Builder().url(apkUrl()).header("x-hulhup-key", BuildConfig.DL_KEY).build()
        http.newCall(rq).execute().use { r ->
            if (!r.isSuccessful) throw java.io.IOException("http ${r.code}")
            val total = r.body!!.contentLength().coerceAtLeast(1)
            var got = 0L
            r.body!!.byteStream().use { i -> f.outputStream().use { o ->
                val buf = ByteArray(64 * 1024)
                while (true) { val n = i.read(buf); if (n < 0) break; o.write(buf, 0, n); got += n; onProgress((got.toFloat() / total).coerceIn(0f, 1f)) }
            } }
        }
        return f
    }

    /** Pasang lewat sesi PackageInstaller. Pembaruan berikutnya senyap (Android 12+) karena Manager jadi pemasang resmi Hulhup. */
    fun install(c: Context, apk: File, silent: Boolean) {
        val pi = c.packageManager.packageInstaller
        val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        p.setAppPackageName(PKG)
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(if (silent) PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED else PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
        val id = pi.createSession(p)
        pi.openSession(id).use { s ->
            apk.inputStream().use { i -> s.openWrite("hulhup.apk", 0, apk.length()).use { o -> i.copyTo(o); s.fsync(o) } }
            val it = Intent(c, InstallResult::class.java).setPackage(c.packageName)
            val pend = PendingIntent.getBroadcast(c, id, it, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            s.commit(pend.intentSender)
        }
    }

    fun canInstall(c: Context) = c.packageManager.canRequestPackageInstalls()
}
