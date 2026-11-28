package app.misyi.manager

import android.content.Context
import androidx.work.*
import java.util.concurrent.TimeUnit

/** Cek berkala di latar belakang; bila ada versi baru dan auto-update menyala, unduh dan pasang. */
class AutoWorker(c: Context, p: WorkerParameters) : CoroutineWorker(c, p) {
    override suspend fun doWork(): Result {
        val c = applicationContext
        if (Prefs.get(c, "auto", "1") != "1" || !Updater.canInstall(c)) return Result.success()
        val have = Updater.installedBuild(c); if (have < 0) return Result.success() // belum terpasang: pemasangan pertama harus dari layar Manager
        val last = Updater.latestBuild() ?: return Result.retry()
        if (last <= have) return Result.success()
        return try { Updater.install(c, Updater.download(c) {}, silent = true); Result.success() } catch (_: Exception) { Result.retry() }
    }
    companion object {
        fun schedule(c: Context) {
            val rq = PeriodicWorkRequestBuilder<AutoWorker>(3, TimeUnit.HOURS).setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build()).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork("auto", ExistingPeriodicWorkPolicy.UPDATE, rq)
        }
    }
}
