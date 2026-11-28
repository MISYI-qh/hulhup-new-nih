package app.misyi.manager

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller

/** Hasil pemasangan. Bila Android butuh konfirmasi (pemasangan pertama), tampilkan layar konfirmasinya. */
class InstallResult : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION") val go = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                go?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); if (go != null) c.startActivity(go)
            }
            PackageInstaller.STATUS_SUCCESS -> Prefs.set(c, "msg", "ok")
            else -> Prefs.set(c, "msg", "fail")
        }
    }
}

object Prefs {
    fun get(c: Context, k: String, d: String = "") = c.getSharedPreferences("m", 0).getString(k, d) ?: d
    fun set(c: Context, k: String, v: String) = c.getSharedPreferences("m", 0).edit().putString(k, v).apply()
}
