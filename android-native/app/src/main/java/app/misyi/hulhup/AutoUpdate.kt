package app.misyi.hulhup

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Pembaruan otomatis di dalam Hulhup sendiri (tanpa aplikasi kedua).
 * Unduh lewat jalur berkunci lalu pasang dengan PackageInstaller. Setelah Hulhup pernah memasang dirinya sendiri,
 * pembaruan berikutnya berjalan senyap di Android 12+ (tanpa layar konfirmasi).
 */
object AutoUpdate {
    private val http = OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()

    private fun apkUrl(): String {
        val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: ""
        return if (abi.startsWith("armeabi")) "https://hulhup.my.id/hulhup-32.apk" else "https://hulhup.my.id/hulhup.apk"
    }

    /** Dipanggil dari tugas latar belakang. Tidak melakukan apa pun bila tidak ada versi baru atau izin pemasangan belum diberikan. */
    fun run(c: Context) {
        try {
            if (BuildConfig.BUILD == 0 || !c.packageManager.canRequestPackageInstalls()) return
            val sp = c.getSharedPreferences("hulhup", Context.MODE_PRIVATE)
            if (!sp.getBoolean("auto_upd", false)) return
            if (System.currentTimeMillis() - sp.getLong("auto_upd_try", 0L) < 60 * 60000) return // maksimal sekali per jam
            val rq = Request.Builder().url("https://hulhup.my.id/version.json?t=${System.currentTimeMillis()}").header("x-hulhup-key", BuildConfig.DL_KEY).build()
            val latest = http.newCall(rq).execute().use { r -> if (!r.isSuccessful) return; JSONObject(r.body!!.string()).optString("build", "0").toIntOrNull() ?: 0 }
            if (latest <= BuildConfig.BUILD) return
            sp.edit().putLong("auto_upd_try", System.currentTimeMillis()).apply()
            val f = File(c.cacheDir, "hulhup.apk"); f.delete()
            val dl = Request.Builder().url(apkUrl()).header("x-hulhup-key", BuildConfig.DL_KEY).build()
            http.newCall(dl).execute().use { r ->
                if (!r.isSuccessful) return
                f.outputStream().use { o -> r.body!!.byteStream().copyTo(o) }
            }
            if (!Integrity.apkTrusted(c, f)) { f.delete(); return }
            install(c, f, silent = true)
        } catch (_: Exception) {}
    }

    /** Pasang APK lewat sesi PackageInstaller. */
    fun install(c: Context, apk: File, silent: Boolean) {
        val pi = c.packageManager.packageInstaller
        val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        p.setAppPackageName(c.packageName)
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(if (silent) PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED else PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
        val id = pi.createSession(p)
        pi.openSession(id).use { s ->
            apk.inputStream().use { i -> s.openWrite("hulhup.apk", 0, apk.length()).use { o -> i.copyTo(o); s.fsync(o) } }
            val it = Intent(c, InstallResult::class.java).setPackage(c.packageName)
            s.commit(PendingIntent.getBroadcast(c, id, it, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT).intentSender)
        }
    }
}

/** Hasil pemasangan; bila Android butuh konfirmasi (pembaruan pertama), tampilkan layar konfirmasinya. */
class InstallResult : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            @Suppress("DEPRECATION") val go = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
            if (go != null) try { c.startActivity(go.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
        }
    }
}
