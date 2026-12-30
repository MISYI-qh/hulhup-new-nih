package app.misyi.hulhup

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/** Keterangan satu audio untuk notifikasi pemutar: judul, pembuat, sampul (alamat server), dan halaman tujuan. */
class Track(val title: String, val artist: String, val cover: String?, val page: String)

/** Notifikasi pemutar seperti aplikasi musik: sampul, mundur/maju 10 detik, jeda, tutup; diketuk membuka halaman audionya. */
object MediaControl {
    private const val CH = "hulhup_media"
    const val ID = 7301
    private const val STEP = 10_000
    private val tracks = ConcurrentHashMap<String, Track>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var session: MediaSession? = null
    var track: Track? = null; private set
    private var art: Bitmap? = null
    private var service: MediaService? = null

    fun put(url: String, t: Track) { if (url.isNotEmpty()) tracks[url] = t }

    fun show(url: String) {
        val t = tracks[url] ?: return hide()
        val c = Store.app
        track = t; art = null
        ensureSession(c)
        if (service == null) { try { ContextCompat.startForegroundService(c, Intent(c, MediaService::class.java)) } catch (_: Exception) {} }
        update()
        val cover = t.cover ?: return
        scope.launch {
            val bmp = try { Api.bytes(cover)?.let { decode(it) } } catch (_: Exception) { null }
            if (bmp != null && track === t) { art = bmp; update() }
        }
    }

    private fun decode(b: ByteArray): Bitmap? {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(b, 0, b.size, o)
        var n = 1; while (maxOf(o.outWidth, o.outHeight) / n > 640) n *= 2
        return BitmapFactory.decodeByteArray(b, 0, b.size, BitmapFactory.Options().apply { inSampleSize = n })
    }

    fun hide() {
        track = null; art = null
        session?.let { it.isActive = false; it.release() }; session = null
        service?.let { try { ServiceCompat.stopForeground(it, ServiceCompat.STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}; it.stopSelf() }
        try { Store.app.getSystemService(NotificationManager::class.java).cancel(ID) } catch (_: Exception) {}
    }

    /** Samakan status sesi dan notifikasi dengan pemutar. */
    fun update() {
        val t = track ?: return; val s = session ?: return
        val playing = Store.mediaPlaying()
        s.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, t.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, t.artist)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, Store.mediaDuration())
            .apply { art?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
            .build())
        s.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_SEEK_TO)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, Store.mediaPosition(), if (playing) Store.rate else 0f)
            .addCustomAction("back", "Mundur 10 detik", R.drawable.media_back)
            .addCustomAction("fwd", "Maju 10 detik", R.drawable.media_fwd)
            .addCustomAction("close", "Tutup", R.drawable.media_close)
            .build())
        service?.let { try { it.getSystemService(NotificationManager::class.java).notify(ID, build(it)) } catch (_: Exception) {} }
    }

    fun act(a: String?) {
        when (a) {
            "toggle" -> Store.mediaToggle()
            "back" -> Store.mediaSeekBy(-STEP)
            "fwd" -> Store.mediaSeekBy(STEP)
            "close" -> Store.stop()
        }
    }

    private fun ensureSession(c: Context) {
        if (session == null) session = MediaSession(c, "hulhup").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() { if (!Store.mediaPlaying()) Store.mediaToggle() }
                override fun onPause() { if (Store.mediaPlaying()) Store.mediaToggle() }
                override fun onStop() { Store.stop() }
                override fun onSeekTo(pos: Long) { Store.mediaSeekTo(pos) }
                override fun onCustomAction(action: String, extras: android.os.Bundle?) { act(action) }
            })
            isActive = true
        }
        track?.let { session?.setSessionActivity(open(c, it)) }
    }

    private fun open(c: Context, t: Track): PendingIntent = PendingIntent.getActivity(c, 7302,
        Intent(Intent.ACTION_VIEW, Uri.parse("https://hulhup.my.id" + t.page), c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun btn(c: Context, icon: Int, label: String, a: String, code: Int): Notification.Action =
        Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(c, icon), label,
            PendingIntent.getService(c, code, Intent(c, MediaService::class.java).setAction(a), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()

    fun build(c: Context): Notification {
        if (Build.VERSION.SDK_INT >= 26) c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CH, "Pemutar audio", NotificationManager.IMPORTANCE_LOW))
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, CH) else Notification.Builder(c)
        val t = track; val playing = Store.mediaPlaying()
        b.setSmallIcon(R.drawable.ic_stat_hulhup).setColor(0xFF5B47F5.toInt()).setContentTitle(t?.title ?: "Hulhup").setContentText(t?.artist ?: "")
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setShowWhen(false).setOngoing(playing)
        art?.let { b.setLargeIcon(it) }
        if (t != null) {
            b.setContentIntent(open(c, t))
            b.addAction(btn(c, R.drawable.media_back, "Mundur 10 detik", "back", 1))
            b.addAction(btn(c, if (playing) R.drawable.media_pause else R.drawable.media_play, if (playing) "Jeda" else "Putar", "toggle", 2))
            b.addAction(btn(c, R.drawable.media_fwd, "Maju 10 detik", "fwd", 3))
            b.addAction(btn(c, R.drawable.media_close, "Tutup", "close", 4))
            b.style = Notification.MediaStyle().setMediaSession(session?.sessionToken).setShowActionsInCompactView(0, 1, 3)
        }
        return b.build()
    }

    fun attach(s: MediaService) {
        service = s
        try {
            val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
            ServiceCompat.startForeground(s, ID, build(s), type)
        } catch (_: Exception) { s.stopSelf() }
    }
    fun detach(s: MediaService) { if (service === s) service = null }
}

/** Foreground service supaya audio tetap berbunyi saat aplikasi di latar. */
class MediaService : Service() {
    override fun onBind(i: Intent?): IBinder? = null
    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        MediaControl.attach(this)
        if (MediaControl.track == null) MediaControl.hide() else MediaControl.act(i?.action)
        return START_NOT_STICKY
    }
    override fun onTaskRemoved(rootIntent: Intent?) { Store.stop(); super.onTaskRemoved(rootIntent) }
    override fun onDestroy() { MediaControl.detach(this); super.onDestroy() }
}
