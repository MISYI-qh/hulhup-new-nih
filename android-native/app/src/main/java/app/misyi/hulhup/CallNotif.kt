package app.misyi.hulhup

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/** Notifikasi panggilan: masuk (tidak bisa digeser, Terima/Tolak, layar penuh di layar kunci) dan sedang berlangsung. Tidak butuh Store (aman dari PushService). */
object CallNotif {
    const val CH_IN = "hulhup_call_in"
    const val CH_LIVE = "hulhup_call_live"
    const val ID_IN = 7101
    const val ID_LIVE = 7102
    const val ACT_OPEN = "app.misyi.hulhup.CALL_OPEN"
    const val ACT_ANSWER = "app.misyi.hulhup.CALL_ANSWER"
    const val ACT_DECLINE = "app.misyi.hulhup.CALL_DECLINE"
    const val ACT_HANGUP = "app.misyi.hulhup.CALL_HANGUP"
    private val VIB = longArrayOf(0, 600, 400, 600, 1200)

    /** Teks sesuai bahasa pilihan (dibaca dari preferensi; Store belum tentu hidup). */
    fun tr(c: Context, k: String): String {
        val en = c.getSharedPreferences("hulhup", Context.MODE_PRIVATE).getString("lang", "id") == "en"
        val v = Strings.S[k] ?: return k
        return v[if (en) 1 else 0]
    }

    fun ensure(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val m = c.getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(CH_IN, tr(c, "call_ch_in"), NotificationManager.IMPORTANCE_HIGH)
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        ch.enableVibration(true); ch.vibrationPattern = VIB
        ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        m.createNotificationChannel(ch)
        val lv = NotificationChannel(CH_LIVE, tr(c, "call_ch_live"), NotificationManager.IMPORTANCE_LOW)
        lv.setSound(null, null); lv.enableVibration(false)
        lv.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        m.createNotificationChannel(lv)
    }

    fun canFullScreen(c: Context): Boolean =
        if (Build.VERSION.SDK_INT >= 34) c.getSystemService(NotificationManager::class.java).canUseFullScreenIntent() else true

    private fun openIntent(c: Context, action: String, id: String): Intent =
        Intent(c, MainActivity::class.java).setAction(action).putExtra("call_id", id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)

    private fun activityPi(c: Context, code: Int, action: String, id: String): PendingIntent =
        PendingIntent.getActivity(c, code, openIntent(c, action, id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun receiverPi(c: Context, code: Int, action: String, id: String): PendingIntent =
        PendingIntent.getBroadcast(c, code, Intent(c, CallActionReceiver::class.java).setAction(action).putExtra("call_id", id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun person(name: String, user: String): Person =
        Person.Builder().setName(name.ifEmpty { user }.ifEmpty { "Hulhup" }).setImportant(true).build()

    /** Panggilan masuk: ongoing + tanpa tombol geser (FLAG_NO_CLEAR), bunyi berulang, full-screen intent di layar kunci. */
    fun showIncoming(c: Context, id: String, video: Boolean, name: String, user: String) {
        try {
            val nm = NotificationManagerCompat.from(c)
            if (!nm.areNotificationsEnabled()) return
            ensure(c)
            val open = activityPi(c, 11, ACT_OPEN, id)
            val answer = activityPi(c, 12, ACT_ANSWER, id)
            val decline = receiverPi(c, 13, ACT_DECLINE, id)
            val who = person(name, user)
            val b = NotificationCompat.Builder(c, CH_IN)
                .setSmallIcon(R.drawable.ic_stat_hulhup).setColor(0xFF5B47F5.toInt())
                .setContentTitle(who.name).setContentText(tr(c, if (video) "call_in_vc" else "call_in_voice"))
                .setCategory(NotificationCompat.CATEGORY_CALL).setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true).setAutoCancel(false).setOnlyAlertOnce(false)
                .setTimeoutAfter(45000)
                .setContentIntent(open).setFullScreenIntent(open, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(who, decline, answer))
            if (Build.VERSION.SDK_INT < 26) {
                b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)).setVibrate(VIB)
            }
            val n = b.build()
            n.flags = n.flags or Notification.FLAG_INSISTENT or Notification.FLAG_NO_CLEAR
            nm.notify(ID_IN, n)
        } catch (_: SecurityException) {} catch (_: Exception) {}
    }

    fun cancelIncoming(c: Context) { try { NotificationManagerCompat.from(c).cancel(ID_IN) } catch (_: Exception) {} }
    fun cancelAll(c: Context) { try { val m = NotificationManagerCompat.from(c); m.cancel(ID_IN); m.cancel(ID_LIVE) } catch (_: Exception) {} }

    /** Notifikasi foreground service selama panggilan (durasi hidup, tombol Akhiri). */
    fun live(c: Context, s: CallSt?): Notification {
        ensure(c)
        val id = s?.id ?: ""
        val b = NotificationCompat.Builder(c, CH_LIVE)
            .setSmallIcon(R.drawable.ic_stat_hulhup).setColor(0xFF5B47F5.toInt())
            .setOngoing(true).setOnlyAlertOnce(true).setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_LOW).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(activityPi(c, 21, ACT_OPEN, id))
        if (s == null) return b.setContentTitle("Hulhup").setContentText(tr(c, "call_ongoing")).build()
        val txt = when (s.phase) {
            "calling" -> tr(c, "call_calling")
            "ringing" -> tr(c, if (s.video) "call_in_vc" else "call_in_voice")
            "connecting" -> tr(c, "call_connecting")
            else -> tr(c, "call_ongoing")
        }
        b.setContentTitle(s.name.ifEmpty { s.user }).setContentText(txt)
        if (s.phase == "active" && s.since > 0) b.setUsesChronometer(true).setWhen(s.since).setShowWhen(true) else b.setShowWhen(false)
        b.setStyle(NotificationCompat.CallStyle.forOngoingCall(person(s.name, s.user), receiverPi(c, 22, ACT_HANGUP, id)))
        return b.build()
    }
}

/** Tombol di notifikasi: Tolak (panggilan masuk) dan Akhiri (panggilan berlangsung). */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val id = i.getStringExtra("call_id") ?: ""
        when (i.action) {
            CallNotif.ACT_DECLINE -> { CallNotif.cancelIncoming(c); Calls.declineExternal(c, id) }
            CallNotif.ACT_HANGUP -> Calls.hangupExternal()
        }
    }
}

/** Foreground service (mikrofon + kamera) yang menjaga proses tetap hidup selama panggilan. */
class CallService : Service() {
    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() { super.onCreate(); running = true }
    override fun onDestroy() { running = false; super.onDestroy() }

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        val s = Calls.st
        val live = s != null && s.live
        val n = CallNotif.live(this, if (live) s else null)
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                if (s != null && s.video) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                ServiceCompat.startForeground(this, CallNotif.ID_LIVE, n, type)
            } else startForeground(CallNotif.ID_LIVE, n)
        } catch (_: Exception) { stopSelf(); return START_NOT_STICKY }
        if (!live) { try { stopForeground(true) } catch (_: Exception) {}; stopSelf() }
        return START_NOT_STICKY
    }

    companion object {
        @Volatile var running = false

        fun start(c: Context) { try { ContextCompat.startForegroundService(c, Intent(c, CallService::class.java)) } catch (_: Exception) {} }
        fun stop(c: Context) { try { c.stopService(Intent(c, CallService::class.java)) } catch (_: Exception) {} }
        /** Perbarui notifikasi (fase/durasi/bisu) bila service sedang jalan. */
        fun refresh(c: Context) {
            if (!running) return
            try { NotificationManagerCompat.from(c).notify(CallNotif.ID_LIVE, CallNotif.live(c, Calls.st?.takeIf { it.live })) } catch (_: SecurityException) {} catch (_: Exception) {}
        }
    }
}
