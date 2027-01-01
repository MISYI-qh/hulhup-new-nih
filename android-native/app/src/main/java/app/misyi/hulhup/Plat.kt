package app.misyi.hulhup

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import java.io.File

/** Jembatan ke sistem Android: izin mikrofon, pemilih berkas, bagikan, salin, buka tautan, pasang APK (padanan plugin Flutter). */
object Plat {
    private var act: ComponentActivity? = null
    private var perm: CompletableDeferred<Boolean>? = null
    private var pick: CompletableDeferred<Uri?>? = null
    private var permL: androidx.activity.result.ActivityResultLauncher<String>? = null
    private var notifL: androidx.activity.result.ActivityResultLauncher<String>? = null
    private var perms: CompletableDeferred<Map<String, Boolean>>? = null
    private var permsL: androidx.activity.result.ActivityResultLauncher<Array<String>>? = null
    private var cap: CompletableDeferred<Uri?>? = null
    private var capUri: Uri? = null
    private var capL: androidx.activity.result.ActivityResultLauncher<Pair<Uri, Boolean>>? = null
    private var pickL: androidx.activity.result.ActivityResultLauncher<Array<String>>? = null
    private var galL: androidx.activity.result.ActivityResultLauncher<androidx.activity.result.PickVisualMediaRequest>? = null

    @Volatile private var nativeGagal = true // setelah jalur asli gagal sekali, ketukan berikutnya lewat tab browser
    class GoogleCancel(m: String = "cancel") : Exception(m)
    private const val WEB_CLIENT_ID = "555376760197-5hp95ao1asjbq2j5pvkc3j9b0iea3agm.apps.googleusercontent.com"
    private var gWait: CompletableDeferred<String?>? = null
    private var gOpened = false
    /** Dipanggil MainActivity saat tab browser mengembalikan kode lewat hulhup://google?code=... */
    fun googleCode(code: String?) { gWait?.complete(code) }
    /** Dipanggil saat app kembali ke depan: kalau tab ditutup tanpa hasil, anggap dibatalkan. */
    fun googleResumed() {
        val w = gWait ?: return; if (!gOpened) return
        kotlinx.coroutines.MainScope().launch { kotlinx.coroutines.delay(1200); if (!w.isCompleted) w.complete(null) }
    }
    /** Masuk dengan Google lewat tab browser bawaan Android (Chrome Custom Tab): Google melarang login di WebView. Mengembalikan ID token untuk diperiksa backend. */
    suspend fun googleToken(intent: String = "login"): String {
        val a = act ?: throw Exception("google")
        // Jalur asli (Credential Manager + Google Play services). Dijalankan di MainScope supaya tidak ikut batal bila layar dibuat ulang saat jendela pilih akun menutup.
        // Hasil/galat ditampilkan apa adanya (tanpa diam), supaya penyebabnya kelihatan.
        if (!nativeGagal) run {
            val r = kotlinx.coroutines.MainScope().async {
                try {
                    val cm = androidx.credentials.CredentialManager.create(a.applicationContext)
                    val req = androidx.credentials.GetCredentialRequest.Builder()
                        .addCredentialOption(com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption.Builder(WEB_CLIENT_ID).build()).build()
                    val cred = cm.getCredential(a, req).credential
                    if (cred is androidx.credentials.CustomCredential && cred.type == com.google.android.libraries.identity.googleid.GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
                        Result.success(com.google.android.libraries.identity.googleid.GoogleIdTokenCredential.createFrom(cred.data).idToken)
                    else Result.failure(Exception("kredensial tak dikenal: ${cred.type}"))
                } catch (e: androidx.credentials.exceptions.GetCredentialCancellationException) { nativeGagal = true; Result.failure(GoogleCancel("${e.type}: ${e.message}. Ketuk Google sekali lagi: lewat browser."))
                } catch (e: Throwable) { android.util.Log.w("Hulhup", "Google asli gagal", e); nativeGagal = true; Result.failure(e) }
            }.await()
            return r.getOrThrow()
        }
        // 2) Cadangan: tab browser bawaan.
        val b = ByteArray(18); java.security.SecureRandom().nextBytes(b)
        val state = android.util.Base64.encodeToString(b, android.util.Base64.URL_SAFE or android.util.Base64.NO_PADDING or android.util.Base64.NO_WRAP)
        val w = CompletableDeferred<String?>(); gWait = w; gOpened = false
        try {
            androidx.browser.customtabs.CustomTabsIntent.Builder().setShowTitle(true).build()
                .launchUrl(a, Uri.parse("https://hulhup.my.id/google-app?intent=$intent&state=$state"))
            gOpened = true
            val code = kotlinx.coroutines.withTimeoutOrNull(600_000) { w.await() } ?: throw GoogleCancel()
            return Api.req("POST", "/auth/google/claim", org.json.JSONObject().put("code", code).put("state", state)).getString("token")
        } finally { gWait = null; gOpened = false }
    }

    /** Dipanggil di onCreate MainActivity (sebelum STARTED). */
    fun attach(a: ComponentActivity) {
        act = a
        capL = a.registerForActivityResult(object : androidx.activity.result.contract.ActivityResultContract<Pair<Uri, Boolean>, Boolean>() {
            override fun createIntent(context: Context, input: Pair<Uri, Boolean>) =
                Intent(if (input.second) android.provider.MediaStore.ACTION_VIDEO_CAPTURE else android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(android.provider.MediaStore.EXTRA_OUTPUT, input.first).apply { if (input.second) putExtra(android.provider.MediaStore.EXTRA_DURATION_LIMIT, 10) }
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            override fun parseResult(resultCode: Int, intent: Intent?) = resultCode == android.app.Activity.RESULT_OK
        }) { ok -> cap?.complete(if (ok) capUri else null) }
        permL = a.registerForActivityResult(ActivityResultContracts.RequestPermission()) { perm?.complete(it) }
        notifL = a.registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
        permsL = a.registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { perms?.complete(it) }
        pickL = a.registerForActivityResult(ActivityResultContracts.OpenDocument()) { pick?.complete(it) }
        galL = a.registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { pick?.complete(it) }
    }

    fun askNotif() { if (android.os.Build.VERSION.SDK_INT >= 33) notifL?.launch(Manifest.permission.POST_NOTIFICATIONS) }

    suspend fun micPermission(): Boolean {
        val a = act ?: return false
        if (ContextCompat.checkSelfPermission(a, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return true
        val d = CompletableDeferred<Boolean>(); perm = d; permL?.launch(Manifest.permission.RECORD_AUDIO)
        return d.await()
    }

    /** Izin panggilan: mikrofon (+ kamera untuk VC). true bila semua diberikan. */
    suspend fun callPermissions(): Boolean {
        val a = act ?: return false
        val need = ArrayList<String>()
        if (ContextCompat.checkSelfPermission(a, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO)
        if (need.isEmpty()) return true
        val d = CompletableDeferred<Map<String, Boolean>>(); perms = d; permsL?.launch(need.toTypedArray())
        val r = d.await()
        return need.all { r[it] == true }
    }

    /** Pengaturan "tampil di atas aplikasi lain" untuk jendela melayang panggilan. */
    fun openOverlaySettings() {
        val a = act ?: return
        try { a.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${a.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }

    /** Pengaturan notifikasi layar penuh (Android 14+), supaya panggilan masuk muncul di layar kunci. */
    fun openFullScreenSettings() {
        val a = act ?: return
        if (android.os.Build.VERSION.SDK_INT < 34) return
        try { a.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${a.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }

    /** Pilih satu berkas; hasil: (isi, ekstensi). */
    suspend fun pickFile(types: Array<String>): Pair<ByteArray, String>? {
        val a = act ?: return null
        val d = CompletableDeferred<Uri?>(); pick = d; pickL?.launch(types)
        val u = d.await() ?: return null
        return try {
            val b = a.contentResolver.openInputStream(u)?.use { it.readBytes() } ?: return null
            var name = ""
            a.contentResolver.query(u, null, null, null, null)?.use { c -> if (c.moveToFirst()) { val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME); if (i >= 0) name = c.getString(i) ?: "" } }
            val ext = name.substringAfterLast('.', "").ifEmpty { (a.contentResolver.getType(u) ?: "").substringAfter('/').ifEmpty { "m4a" } }
            b to ext
        } catch (_: Exception) { null }
    }

    /** Pilih satu berkas dan kembalikan Uri-nya (untuk foto/video yang dikompres sebelum diunggah). */
    suspend fun pickUri(types: Array<String>): Uri? {
        val d = CompletableDeferred<Uri?>(); pick = d; pickL?.launch(types)
        return d.await()
    }

    /** Pilih foto/video dari galeri (pemilih foto sistem), bukan pemilih berkas. */
    suspend fun pickGallery(video: Boolean): Uri? {
        val d = CompletableDeferred<Uri?>(); pick = d
        galL?.launch(androidx.activity.result.PickVisualMediaRequest(if (video) ActivityResultContracts.PickVisualMedia.VideoOnly else ActivityResultContracts.PickVisualMedia.ImageOnly))
        return d.await()
    }

    /** Foto atau video dari galeri (dipakai chat). */
    suspend fun pickMedia(): Uri? {
        val d = CompletableDeferred<Uri?>(); pick = d
        galL?.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
        return d.await()
    }

    /** Buka kamera sistem (foto atau rekam video maks 10 dtk); hasil Uri berkas sementara, null bila dibatalkan. */
    suspend fun capture(video: Boolean): Uri? {
        val a = act ?: return null
        return try {
            val f = File(Store.app.cacheDir, "cap_${System.currentTimeMillis()}.${if (video) "mp4" else "jpg"}")
            val u = FileProvider.getUriForFile(a, a.packageName + ".files", f)
            capUri = u; val d = CompletableDeferred<Uri?>(); cap = d; capL?.launch(u to video)
            d.await()
        } catch (_: Exception) { null }
    }

    /** Durasi audio dalam detik (dibulatkan ke atas), atau null bila bukan audio yang bisa dibaca. */
    fun audioSecs(b: ByteArray, ext: String): Int? {
        val f = File(Store.app.cacheDir, "probe.${ext.ifEmpty { "bin" }}")
        return try {
            f.writeBytes(b)
            val r = MediaMetadataRetriever(); r.setDataSource(f.absolutePath)
            val ms = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull(); r.release()
            if (ms == null || ms <= 0) null else Math.ceil(ms / 1000.0).toInt()
        } catch (_: Exception) { null } finally { f.delete() }
    }

    fun share(text: String) {
        val a = act ?: return
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        a.startActivity(Intent.createChooser(i, null))
    }

    fun copy(text: String) {
        val cm = Store.app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("hulhup", text))
    }

    fun openExternal(url: String) {
        val a = act ?: return
        try { a.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }

    /** Buka pemasang sistem untuk APK yang sudah diunduh. */
    fun installApk(f: File) {
        val a = act ?: return
        if (!Integrity.apkTrusted(a, f)) { f.delete(); android.widget.Toast.makeText(a, "Pembaruan ditolak: tanda tangan tidak cocok / Update rejected: signature mismatch", android.widget.Toast.LENGTH_LONG).show(); return } // paket/tanda tangan tidak cocok
        // Android 8+: izin "pasang aplikasi tidak dikenal" per aplikasi; arahkan ke pengaturannya dulu bila belum aktif.
        if (!a.packageManager.canRequestPackageInstalls()) {
            a.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        // Cara klasik: serahkan APK ke pemasang sistem (paling kompatibel di semua HP).
        try {
            val u = androidx.core.content.FileProvider.getUriForFile(a, "${a.packageName}.files", f)
            a.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            try { AutoUpdate.install(a, f, silent = false) } catch (_: Exception) {}
        }
    }
}
