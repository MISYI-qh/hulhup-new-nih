package app.misyi.hulhup

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Jendela melayang panggilan di atas aplikasi lain (izin SYSTEM_ALERT_WINDOW): nama + durasi, bisukan, akhiri, buka. Bisa diseret.
 * Dibuat dengan View biasa (bukan Compose) supaya tidak perlu pemilik lifecycle di luar Activity.
 */
object CallFloat {
    private var root: LinearLayout? = null
    private var title: TextView? = null
    private var sub: TextView? = null
    private var mic: ImageView? = null
    private var wm: WindowManager? = null
    private val h = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() { update(); if (root != null) h.postDelayed(this, 1000) }
    }

    fun can(c: Context): Boolean = try { Settings.canDrawOverlays(c) } catch (_: Exception) { false }

    @Suppress("DEPRECATION")
    fun show(c: Context) {
        if (root != null) return
        val app = c.applicationContext
        if (!can(app)) return
        val d = app.resources.displayMetrics.density
        fun dp(v: Int): Int = (v * d).toInt()
        fun circle(color: Int): GradientDrawable { val g = GradientDrawable(); g.shape = GradientDrawable.OVAL; g.setColor(color); return g }
        fun btn(icon: Int, color: Int, desc: String, tap: () -> Unit): ImageView {
            val b = ImageView(app)
            b.setImageResource(icon)
            b.setPadding(dp(9), dp(9), dp(9), dp(9))
            b.background = circle(color)
            b.contentDescription = desc
            b.setOnClickListener { tap() }
            val lp = LinearLayout.LayoutParams(dp(40), dp(40))
            lp.leftMargin = dp(8)
            b.layoutParams = lp
            return b
        }
        val r = LinearLayout(app)
        r.orientation = LinearLayout.HORIZONTAL
        r.gravity = Gravity.CENTER_VERTICAL
        r.setPadding(dp(14), dp(8), dp(8), dp(8))
        val bg = GradientDrawable(); bg.cornerRadius = dp(30).toFloat(); bg.setColor(0xF2101014.toInt()); r.background = bg
        val col = LinearLayout(app); col.orientation = LinearLayout.VERTICAL
        val t1 = TextView(app); t1.setTextColor(Color.WHITE); t1.textSize = 13f; t1.setTypeface(t1.typeface, android.graphics.Typeface.BOLD)
        t1.maxLines = 1; t1.ellipsize = android.text.TextUtils.TruncateAt.END; t1.maxWidth = dp(120)
        val t2 = TextView(app); t2.setTextColor(0xCCFFFFFF.toInt()); t2.textSize = 12f
        col.addView(t1); col.addView(t2)
        r.addView(col)
        val m = btn(R.drawable.fc_mic, 0x29FFFFFF, CallNotif.tr(app, "call_mute")) { Calls.toggleMute(); update() }
        r.addView(m)
        r.addView(btn(R.drawable.fc_end, 0xFFEF4444.toInt(), CallNotif.tr(app, "call_end")) { Calls.hangup("ended") })
        r.addView(btn(R.drawable.fc_open, 0x29FFFFFF, CallNotif.tr(app, "call_open")) { openApp(app) })

        val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
        val lp = WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS, PixelFormat.TRANSLUCENT)
        lp.gravity = Gravity.TOP or Gravity.START
        lp.x = dp(12); lp.y = dp(120)
        val mgr = app.getSystemService(Context.WINDOW_SERVICE) as WindowManager

        var sx = 0f; var sy = 0f; var ox = 0; var oy = 0; var moved = false
        r.setOnTouchListener { _: View, e: MotionEvent ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { sx = e.rawX; sy = e.rawY; ox = lp.x; oy = lp.y; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - sx; val dy = e.rawY - sy
                    if (Math.abs(dx) + Math.abs(dy) > 8f) moved = true
                    if (moved) { lp.x = ox + dx.toInt(); lp.y = oy + dy.toInt(); try { mgr.updateViewLayout(r, lp) } catch (_: Exception) {} }
                }
                MotionEvent.ACTION_UP -> { if (!moved) openApp(app) }
            }
            true
        }
        try { mgr.addView(r, lp) } catch (_: Exception) { return }
        wm = mgr; root = r; title = t1; sub = t2; mic = m
        update()
        h.removeCallbacks(tick); h.postDelayed(tick, 1000)
    }

    private fun update() {
        val s = Calls.st
        val c = root?.context ?: return
        if (s == null || !s.live) { hide(); return }
        title?.text = s.name.ifEmpty { s.user }
        sub?.text = when (s.phase) {
            "active" -> mmss(Math.max(0L, (System.currentTimeMillis() - s.since) / 1000L).toInt())
            "calling" -> CallNotif.tr(c, if (s.rang) "call_ringing" else "call_calling")
            else -> CallNotif.tr(c, "call_connecting")
        }
        mic?.setImageResource(if (s.muted) R.drawable.fc_mic_off else R.drawable.fc_mic)
        (mic?.background as? GradientDrawable)?.setColor(if (s.muted) 0x66FFFFFF else 0x29FFFFFF)
    }

    private fun openApp(c: Context) {
        try {
            c.startActivity(Intent(c, MainActivity::class.java).setAction(CallNotif.ACT_OPEN).putExtra("call_id", Calls.st?.id ?: "")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP))
        } catch (_: Exception) {}
    }

    fun hide() {
        h.removeCallbacks(tick)
        val r = root ?: return
        root = null; title = null; sub = null; mic = null
        try { wm?.removeView(r) } catch (_: Exception) {}
        wm = null
    }
}
