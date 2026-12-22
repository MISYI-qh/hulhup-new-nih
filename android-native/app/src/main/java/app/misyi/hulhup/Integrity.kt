package app.misyi.hulhup

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Debug
import java.io.File
import java.security.MessageDigest

/**
 * Pemeriksaan keaslian untuk aplikasi yang disebar sebagai berkas (bukan lewat toko aplikasi):
 * 1. saat dibuka, tanda tangan aplikasi harus sama dengan kunci resmi Hulhup (sidik jari diisi CI);
 * 2. APK pembaruan harus paket yang sama dan bertanda tangan kunci yang sama sebelum dipasang.
 * Ini pelapis tambahan; perlindungan utamanya: Android menolak pembaruan yang kuncinya berbeda.
 */
object Integrity {
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Suppress("DEPRECATION")
    private fun flags() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    private fun certs(pi: PackageInfo?): Set<String> {
        if (pi == null) return emptySet()
        val sigs = if (Build.VERSION.SDK_INT >= 28) pi.signingInfo?.apkContentsSigners else pi.signatures
        return (sigs ?: emptyArray()).map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }.toSet()
    }

    private fun own(c: Context): Set<String> = try {
        @Suppress("DEPRECATION") certs(c.packageManager.getPackageInfo(c.packageName, flags()))
    } catch (_: Exception) { emptySet() }

    /** false bila aplikasi ini dimodifikasi/ditanda tangani ulang, dapat di-debug, atau sedang di-debug. */
    fun selfOk(c: Context): Boolean {
        val want = BuildConfig.CERT_SHA256.lowercase()
        if (want.isEmpty()) return true // build tanpa kunci resmi (debug/lokal)
        if ((c.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) return false
        if (Debug.isDebuggerConnected() || Debug.waitingForDebugger()) return false
        return own(c).let { it.size == 1 && it.contains(want) }
    }

    /** APK hasil unduhan layak dipasang: paket sama dan tanda tangan sama persis dengan aplikasi terpasang. */
    fun apkTrusted(c: Context, f: File): Boolean = try {
        @Suppress("DEPRECATION") val pi = c.packageManager.getPackageArchiveInfo(f.absolutePath, flags())
        val mine = own(c)
        pi != null && pi.packageName == c.packageName && mine.isNotEmpty() && certs(pi) == mine
    } catch (_: Exception) { false }
}
