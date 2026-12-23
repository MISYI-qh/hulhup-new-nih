package app.misyi.hulhup

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.Camera2Enumerator
import org.webrtc.CameraVideoCapturer
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import org.webrtc.audio.JavaAudioDeviceModule
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Keadaan satu panggilan. phase: calling | ringing | connecting | active | ended.
 * reason (saat ended): rejected | busy | missed | ended | network | self_ended | self_rejected.
 */
data class CallSt(
    val id: String, val user: String, val name: String, val avatar: String?, val video: Boolean, val mine: Boolean,
    val phase: String, val reason: String = "", val muted: Boolean = false, val camOff: Boolean = false, val front: Boolean = true,
    val speaker: Boolean = false, val swapped: Boolean = false, val focus: Boolean = false, val since: Long = 0L,
    val local: VideoTrack? = null, val remote: VideoTrack? = null,
) {
    /** Masih berjalan (bukan layar "berakhir"). */
    val live get() = phase != "ended"
}

private open class SdpObs : SdpObserver {
    override fun onCreateSuccess(d: SessionDescription?) {}
    override fun onSetSuccess() {}
    override fun onCreateFailure(e: String?) {}
    override fun onSetFailure(e: String?) {}
}

/** Nada dering + getar saat panggilan masuk dan aplikasi sedang tampil (di latar, nada dari notifikasi). */
object Ringer {
    private var mp: MediaPlayer? = null
    private var vib: Vibrator? = null

    @Suppress("DEPRECATION")
    fun start(c: Context) {
        stop()
        try {
            val m = MediaPlayer()
            m.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            m.setDataSource(c, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
            m.isLooping = true
            m.prepare(); m.start()
            mp = m
        } catch (_: Exception) { mp = null }
        try {
            val v: Vibrator = if (Build.VERSION.SDK_INT >= 31) c.getSystemService(VibratorManager::class.java).defaultVibrator
            else (c.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator)
            val pat = longArrayOf(0, 450, 250, 450, 1300)
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pat, 0)) else v.vibrate(pat, 0)
            vib = v
        } catch (_: Exception) { vib = null }
    }

    fun stop() {
        try { mp?.let { try { it.stop() } catch (_: Exception) {}; it.release() } } catch (_: Exception) {}
        mp = null
        try { vib?.cancel() } catch (_: Exception) {}
        vib = null
    }
}

/**
 * Mesin panggilan suara/VC (docs/calls.md). Media WebRTC peer-to-peer; SDP/ICE dienkripsi dengan envelope Pesan (E2e.seal) ke kunci akun
 * lawan dan dikirim lewat API dengan polling. Padanan web/lib/call.ts. Semua perubahan keadaan terjadi di thread utama.
 */
object Calls {
    const val POLL_MS = 700L
    const val INCOMING_MS = 2500L

    var st by mutableStateOf<CallSt?>(null); private set
    /** Aplikasi sedang tampil (Activity STARTED). */
    var fg by mutableStateOf(false); private set
    /** Store sudah siap (MainActivity.onCreate selesai). */
    @Volatile var ready = false
    /** Panggilan dari notifikasi yang menunggu layar siap: id + apakah langsung dijawab. */
    var pendingId by mutableStateOf<String?>(null); private set
    private var pendingAnswer = false

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val done = HashSet<String>()
    private var gen = 0
    private var pollJob: Job? = null
    private var endJob: Job? = null
    private var discJob: Job? = null
    private var pc: PeerConnection? = null
    private var peerPub: ByteArray? = null
    private var offerBlob = ""
    private var since = 0
    private var pendIce = ArrayList<JSONObject>()
    private var outIce = ArrayList<JSONObject>()
    private var iceOpen = false
    private var fails = 0

    // media
    private var egl: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var asrc: AudioSource? = null
    private var laudio: AudioTrack? = null
    private var vsrc: VideoSource? = null
    private var lvideo: VideoTrack? = null
    private var capturer: CameraVideoCapturer? = null
    private var helper: SurfaceTextureHelper? = null
    private var focusReq: AudioFocusRequest? = null
    private var prevMode = AudioManager.MODE_NORMAL

    fun eglBase(): EglBase { egl?.let { return it }; val e = EglBase.create(); egl = e; return e }

    private fun factory(c: Context): PeerConnectionFactory {
        factory?.let { return it }
        val app = c.applicationContext
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(app).createInitializationOptions())
        val adm = JavaAudioDeviceModule.builder(app).createAudioDeviceModule()
        val ctx = eglBase().eglBaseContext
        val f = PeerConnectionFactory.builder()
            .setAudioDeviceModule(adm)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(ctx, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(ctx))
            .createPeerConnectionFactory()
        factory = f
        return f
    }

    private fun t(k: String) = Store.t(k)

    // ── siklus hidup aplikasi ──
    fun setFg(v: Boolean) {
        if (!ready) return
        fg = v
        val s = st
        if (v) {
            CallFloat.hide()
            if (s != null && s.phase == "ringing") { CallNotif.cancelIncoming(Store.app); Ringer.start(Store.app) }
        } else if (s != null && s.live) {
            // Ke latar: panggilan masuk jadi notifikasi (Terima/Tolak); panggilan berjalan jadi jendela melayang bila diizinkan.
            if (s.phase == "ringing") { Ringer.stop(); if (!s.mine) CallNotif.showIncoming(Store.app, s.id, s.video, s.name, s.user) }
            else CallFloat.show(Store.app)
        }
    }

    /** Intent dari notifikasi / layar kunci (aksi Terima / Buka). */
    fun handleIntent(i: Intent?) {
        val a = i?.action ?: return
        if (a != CallNotif.ACT_OPEN && a != CallNotif.ACT_ANSWER) return
        val id = i.getStringExtra("call_id") ?: return
        pendingId = id; pendingAnswer = a == CallNotif.ACT_ANSWER
    }

    /** Dipanggil CallHost bila kunci Pesan siap: tampilkan panggilan masuk yang dibuka dari notifikasi. */
    suspend fun consumePending() {
        val id = pendingId ?: return
        val ans = pendingAnswer
        pendingId = null; pendingAnswer = false
        val cur = st
        if (cur != null && cur.id == id) { if (ans && cur.phase == "ringing") answer(); return }
        if (cur != null) return
        try {
            val l = fetchIncoming()
            val it = l.firstOrNull { x -> x.optString("id") == id } ?: return
            ringIncoming(it)
            if (ans) answer()
        } catch (_: Exception) {}
    }
    fun dropPending() { pendingId = null; pendingAnswer = false }

    suspend fun fetchIncoming(): List<JSONObject> {
        val j = Api.req("GET", "/calls/incoming")
        val a = j.optJSONArray("items") ?: return emptyList()
        return a.objects()
    }

    /** Polling cadangan / dipicu push saat aplikasi tampil. */
    suspend fun checkIncoming() {
        if (st != null) return
        try { fetchIncoming().firstOrNull()?.let { ringIncoming(it) } } catch (_: Exception) {}
    }

    /** Push data type "call" (PushService; mungkin tanpa Store/Activity). */
    fun onPush(c: Context, id: String, video: Boolean, name: String, user: String) {
        if (id.isEmpty()) return
        if (ready && fg) { scope.launch { checkIncoming() }; return }
        CallNotif.showIncoming(c, id, video, name, user)
    }

    // ── audio ──
    @Suppress("DEPRECATION")
    private fun audioOn(video: Boolean) {
        try {
            val am = Store.app.getSystemService(AudioManager::class.java)
            prevMode = am.mode
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
            if (Build.VERSION.SDK_INT >= 26) {
                val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(attrs).build()
                focusReq = r; am.requestAudioFocus(r)
            } else am.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            am.isSpeakerphoneOn = video
            upd { it.copy(speaker = video) }
        } catch (_: Exception) {}
    }

    @Suppress("DEPRECATION")
    private fun audioOff() {
        try {
            val am = Store.app.getSystemService(AudioManager::class.java)
            am.isSpeakerphoneOn = false
            if (Build.VERSION.SDK_INT >= 26) focusReq?.let { am.abandonAudioFocusRequest(it) } else am.abandonAudioFocus(null)
            focusReq = null
            am.mode = prevMode
        } catch (_: Exception) {}
    }

    private fun upd(f: (CallSt) -> CallSt) { val s = st ?: return; st = f(s) }

    // ── peer connection ──
    private fun parseIce(j: JSONObject): List<PeerConnection.IceServer> {
        val out = ArrayList<PeerConnection.IceServer>()
        val a = j.optJSONArray("iceServers") ?: return out
        for (i in 0 until a.length()) {
            val o = a.optJSONObject(i) ?: continue
            val urls = ArrayList<String>()
            val u = o.opt("urls")
            if (u is String) urls.add(u)
            else if (u is JSONArray) for (k in 0 until u.length()) urls.add(u.optString(k))
            if (urls.isEmpty()) continue
            val b = PeerConnection.IceServer.builder(urls)
            if (o.has("username")) b.setUsername(o.optString("username"))
            if (o.has("credential")) b.setPassword(o.optString("credential"))
            out.add(b.createIceServer())
        }
        return out
    }

    private fun makePc(servers: List<PeerConnection.IceServer>, video: Boolean, g: Int) {
        val c = Store.app
        val f = factory(c)
        val cfg = PeerConnection.RTCConfiguration(servers)
        cfg.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        cfg.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        val obs = object : PeerConnection.Observer {
            override fun onSignalingChange(s: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(s: PeerConnection.IceConnectionState?) { scope.launch { if (g == gen) chk() } }
            override fun onConnectionChange(s: PeerConnection.PeerConnectionState?) { scope.launch { if (g == gen) chk() } }
            override fun onIceConnectionReceivingChange(b: Boolean) {}
            override fun onIceGatheringChange(s: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidate(c: IceCandidate?) {
                val x = c ?: return
                if (x.sdp.isNullOrEmpty()) return
                val o = JSONObject().put("candidate", x.sdp).put("sdpMid", x.sdpMid ?: "").put("sdpMLineIndex", x.sdpMLineIndex)
                scope.launch {
                    if (g != gen) return@launch
                    if (iceOpen) sendSig("ice", JSONObject().put("t", "ice").put("c", o)) else outIce.add(o)
                }
            }
            override fun onIceCandidatesRemoved(c: Array<out IceCandidate>?) {}
            override fun onAddStream(s: MediaStream?) {}
            override fun onRemoveStream(s: MediaStream?) {}
            override fun onDataChannel(d: org.webrtc.DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(r: RtpReceiver?, s: Array<out MediaStream>?) {}
            override fun onTrack(t: RtpTransceiver?) {
                val tr = t?.receiver?.track() ?: return
                if (tr is VideoTrack) scope.launch { if (g == gen) upd { it.copy(remote = tr) } }
            }
        }
        val p = f.createPeerConnection(cfg, obs) ?: throw ApiErr("call_media")
        pc = p
        val a = f.createAudioSource(MediaConstraints())
        val at = f.createAudioTrack("a0", a)
        asrc = a; laudio = at
        p.addTrack(at, listOf("hh"))
        if (video) {
            val en = Camera2Enumerator(c)
            val names = en.deviceNames
            val nm = names.firstOrNull { en.isFrontFacing(it) } ?: names.firstOrNull() ?: throw ApiErr("call_media")
            val cap = en.createCapturer(nm, null) ?: throw ApiErr("call_media")
            val h = SurfaceTextureHelper.create("hh-cap", eglBase().eglBaseContext)
            val vs = f.createVideoSource(cap.isScreencast)
            cap.initialize(h, c, vs.capturerObserver)
            cap.startCapture(1280, 720, 30)
            val vt = f.createVideoTrack("v0", vs)
            capturer = cap; helper = h; vsrc = vs; lvideo = vt
            p.addTrack(vt, listOf("hh"))
            upd { it.copy(local = vt, front = en.isFrontFacing(nm)) }
        }
    }

    /** Hubungan tersambung / putus (padanan chk() di web). */
    private fun chk() {
        val p = pc ?: return
        val c = p.connectionState(); val i = p.iceConnectionState()
        val s = st ?: return
        if (c == PeerConnection.PeerConnectionState.CONNECTED || i == PeerConnection.IceConnectionState.CONNECTED || i == PeerConnection.IceConnectionState.COMPLETED) {
            discJob?.cancel()
            if (s.phase != "active" && s.live) {
                st = s.copy(phase = "active", since = System.currentTimeMillis())
                CallService.refresh(Store.app)
                askExtraPerms()
            }
        } else if (c == PeerConnection.PeerConnectionState.FAILED || i == PeerConnection.IceConnectionState.FAILED) hangup("ended")
        else if (c == PeerConnection.PeerConnectionState.DISCONNECTED || i == PeerConnection.IceConnectionState.DISCONNECTED) {
            discJob?.cancel()
            val g = gen
            discJob = scope.launch {
                delay(8000)
                val q = pc
                if (g == gen && q != null && q === p && (q.connectionState() == PeerConnection.PeerConnectionState.DISCONNECTED || q.iceConnectionState() == PeerConnection.IceConnectionState.DISCONNECTED)) hangup("ended")
            }
        }
    }

    private suspend fun makeSdp(offer: Boolean): SessionDescription {
        val p = pc ?: throw ApiErr("call_media")
        val d: SessionDescription = suspendCancellableCoroutine { k ->
            val o = object : SdpObs() {
                override fun onCreateSuccess(d: SessionDescription?) { if (d != null) k.resume(d) else k.resumeWithException(ApiErr("call_media")) }
                override fun onCreateFailure(e: String?) { k.resumeWithException(ApiErr("call_media")) }
            }
            if (offer) p.createOffer(o, MediaConstraints()) else p.createAnswer(o, MediaConstraints())
        }
        suspendCancellableCoroutine<Unit> { k ->
            p.setLocalDescription(object : SdpObs() {
                override fun onSetSuccess() { k.resume(Unit) }
                override fun onSetFailure(e: String?) { k.resumeWithException(ApiErr("call_media")) }
            }, d)
        }
        return d
    }

    private suspend fun setRemote(type: SessionDescription.Type, sdp: String) {
        val p = pc ?: throw ApiErr("call_media")
        suspendCancellableCoroutine<Unit> { k ->
            p.setRemoteDescription(object : SdpObs() {
                override fun onSetSuccess() { k.resume(Unit) }
                override fun onSetFailure(e: String?) { k.resumeWithException(ApiErr("call_media")) }
            }, SessionDescription(type, sdp))
        }
    }

    private fun addIce(o: JSONObject) {
        try {
            val cand = o.optString("candidate")
            if (cand.isEmpty()) return
            pc?.addIceCandidate(IceCandidate(o.optString("sdpMid"), o.optInt("sdpMLineIndex"), cand))
        } catch (_: Exception) {}
    }
    private fun drainIce() { val q = pendIce; pendIce = ArrayList(); for (o in q) addIce(o) }

    private suspend fun sendSig(kind: String, obj: JSONObject) {
        val id = st?.id ?: return
        val pub = peerPub ?: return
        if (id.isEmpty()) return
        try {
            val blob = withContext(Dispatchers.Default) { E2e.seal(obj.toString(), pub) }
            Api.req("POST", "/calls/$id/signal", JSONObject().put("kind", kind).put("blob", blob))
        } catch (e: CancellationException) { throw e } catch (_: Exception) { if (kind == "answer") throw ApiErr("network") }
    }
    private fun flushIce() {
        iceOpen = true
        val q = outIce; outIce = ArrayList()
        for (o in q) scope.launch { sendSig("ice", JSONObject().put("t", "ice").put("c", o)) }
    }

    // ── polling sinyal ──
    private suspend fun handle(kind: String, blob: String, g: Int) {
        if (kind == "end" || kind == "offer") return
        val priv = Chat.priv ?: return
        val o = try { JSONObject(withContext(Dispatchers.Default) { E2e.open(blob, priv) }) } catch (_: Exception) { return }
        val s = st
        if (g != gen || s == null) return
        val t = o.optString("t")
        val p = pc
        if (kind == "answer" && t == "answer" && p != null && s.mine && p.remoteDescription == null) {
            setRemote(SessionDescription.Type.ANSWER, o.optString("sdp"))
            if (g != gen) return
            upd { if (it.phase == "calling") it.copy(phase = "connecting") else it }
            CallService.refresh(Store.app)
            drainIce()
        } else if (kind == "ice" && t == "ice") {
            val c = o.optJSONObject("c") ?: return
            if (p?.remoteDescription != null) addIce(c) else pendIce.add(c)
        }
    }

    private suspend fun pollOnce(g: Int) {
        val s = st ?: return
        if (s.id.isEmpty() || !s.live) return
        try {
            val j = Api.req("GET", "/calls/${s.id}/signals?since=$since")
            fails = 0
            if (g != gen) return
            val items = j.optJSONArray("items")
            if (items != null) for (i in 0 until items.length()) {
                val it = items.optJSONObject(i) ?: continue
                since = maxOf(since, it.optInt("id"))
                try { handle(it.optString("kind"), it.optString("blob"), g) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
                if (g != gen) return
            }
            val call = j.optJSONObject("call")
            if (call != null && call.optString("state") == "ended") finish(call.optString("reason").ifEmpty { "ended" })
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            if (g != gen) return
            val code = (e as? ApiErr)?.code
            if (code == "not_found" || code == "unauthorized") finish("ended")
            else if (++fails >= 20) finish("network")
        }
    }

    private fun startPoll() {
        pollJob?.cancel()
        val g = gen
        pollJob = scope.launch { while (isActive && g == gen) { delay(POLL_MS); if (g != gen) break; pollOnce(g) } }
    }

    // ── membersihkan ──
    private fun releaseMedia() {
        val p = pc; val ca = capturer; val th = helper; val vs = vsrc; val vt = lvideo; val a = asrc; val at = laudio
        pc = null; capturer = null; helper = null; vsrc = null; lvideo = null; asrc = null; laudio = null
        try { p?.close() } catch (_: Exception) {}
        // Pelepasan native ditunda sebentar supaya tampilan sempat melepas sink dari trek, dan jalan di thread latar (hindari ANR).
        scope.launch {
            delay(700)
            withContext(Dispatchers.IO) {
                try { ca?.stopCapture() } catch (_: Exception) {}
                try { ca?.dispose() } catch (_: Exception) {}
                try { p?.dispose() } catch (_: Exception) {}
                try { vt?.dispose() } catch (_: Exception) {}
                try { vs?.dispose() } catch (_: Exception) {}
                try { at?.dispose() } catch (_: Exception) {}
                try { a?.dispose() } catch (_: Exception) {}
                try { th?.dispose() } catch (_: Exception) {}
            }
        }
    }

    private fun stopAll() {
        pollJob?.cancel(); pollJob = null; discJob?.cancel(); discJob = null
        Ringer.stop(); audioOff(); releaseMedia()
        peerPub = null; offerBlob = ""; since = 0; pendIce = ArrayList(); outIce = ArrayList(); iceOpen = false; fails = 0
        try { CallFloat.hide() } catch (_: Exception) {}
        try { CallService.stop(Store.app); CallNotif.cancelAll(Store.app) } catch (_: Exception) {}
    }

    private fun clear() { endJob?.cancel(); gen++; stopAll(); st = null }

    /** Tutup di sisi ini; layar "berakhir" tampil sebentar lalu hilang. */
    private fun finish(reason: String, hold: Long = 1600) {
        val s = st ?: return
        if (!s.live) return
        if (s.id.isNotEmpty()) done.add(s.id)
        gen++; stopAll()
        st = s.copy(phase = "ended", reason = reason, local = null, remote = null)
        endJob?.cancel()
        val id = s.id
        endJob = scope.launch { delay(hold); val c = st; if (c != null && c.id == id && !c.live) st = null }
    }

    // ── aksi ──
    fun dial(user: String, name: String, avatar: String?, video: Boolean) {
        scope.launch {
            try { startCall(user, name, avatar, video) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { toast(Chat.cerr(e), true) }
        }
    }

    private suspend fun startCall(user: String, name: String, avatar: String?, video: Boolean) {
        if (st != null) throw ApiErr("busy")
        val c = Store.app
        Chat.loadKey()
        if (Chat.priv == null) throw ApiErr("call_nokey")
        if (!Plat.callPermissions(video)) throw ApiErr("call_perm")
        if (st != null) throw ApiErr("busy")
        endJob?.cancel()
        val g = ++gen
        st = CallSt("", user, name, avatar, video, true, "calling")
        CallService.start(c)
        audioOn(video)
        var id = ""
        try {
            var ice: JSONObject? = null; var pk: Pair<ByteArray, Int>? = null
            coroutineScope {
                val a = async { Api.req("GET", "/calls/ice") }
                val b = async { Chat.pubOf(user) }
                ice = a.await(); pk = b.await()
            }
            val pub = pk!!.first
            peerPub = pub
            if (g != gen) return
            makePc(parseIce(ice!!), video, g)
            val offer = makeSdp(true)
            val blob = withContext(Dispatchers.Default) { E2e.seal(JSONObject().put("t", "offer").put("sdp", offer.description).toString(), pub) }
            val j = Api.req("POST", "/calls/${Chat.enc(user)}", JSONObject().put("video", video).put("blob", blob))
            id = j.str("id")
            if (g != gen) { endDirect(c, id, "ended"); return }
            upd { it.copy(id = id) }
            flushIce(); startPoll()
            CallService.refresh(c)
        } catch (e: Exception) {
            if (g == gen) clear()
            if (e is ApiErr || e is CancellationException) throw e
            throw ApiErr("call_media")
        }
    }

    /** Panggilan masuk berdering (dari /calls/incoming). */
    fun ringIncoming(it: JSONObject) {
        val id = it.optString("id")
        val offer = it.optString("offer")
        if (st != null || id.isEmpty() || id in done || offer.isEmpty() || it.isNull("offer")) return
        val f = it.optJSONObject("from")
        val user = f?.optString("username") ?: ""
        val name = f?.optString("name")?.ifEmpty { user } ?: user
        endJob?.cancel()
        gen++
        offerBlob = offer; since = 0
        st = CallSt(id, user, name, f?.strN("avatar"), it.optBoolean("video"), false, "ringing")
        startPoll()
        try { CallNotif.cancelIncoming(Store.app) } catch (_: Exception) {}
        if (fg) Ringer.start(Store.app)
    }

    fun answer() {
        scope.launch {
            try { answerCall() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { toast(Chat.cerr(e), true) }
        }
    }

    private suspend fun answerCall() {
        val s = st ?: return
        if (s.mine || s.phase != "ringing") return
        val c = Store.app
        val g = gen
        Ringer.stop(); CallNotif.cancelIncoming(c)
        if (!Plat.callPermissions(s.video)) { hangup("rejected"); throw ApiErr("call_perm") }
        val cur = st
        if (g != gen || cur == null || cur.id != s.id || cur.phase != "ringing") return
        upd { it.copy(phase = "connecting") }
        CallService.start(c)
        audioOn(s.video)
        try {
            Chat.loadKey()
            val priv = Chat.priv ?: throw ApiErr("call_nokey")
            var ice: JSONObject? = null; var pk: Pair<ByteArray, Int>? = null
            coroutineScope {
                val a = async { Api.req("GET", "/calls/ice") }
                val b = async { Chat.pubOf(s.user) }
                ice = a.await(); pk = b.await()
            }
            val pub = pk!!.first
            peerPub = pub
            val blob = offerBlob
            val o = JSONObject(withContext(Dispatchers.Default) { E2e.open(blob, priv) })
            val sdp = o.optString("sdp")
            if (o.optString("t") != "offer" || sdp.isEmpty()) throw ApiErr("call_media")
            if (g != gen) return
            makePc(parseIce(ice!!), s.video, g)
            setRemote(SessionDescription.Type.OFFER, sdp)
            drainIce()
            val ans = makeSdp(false)
            sendSig("answer", JSONObject().put("t", "answer").put("sdp", ans.description))
            if (g != gen) return
            flushIce()
        } catch (e: Exception) {
            if (g == gen) hangup("rejected")
            if (e is ApiErr || e is CancellationException) throw e
            throw ApiErr("call_media")
        }
    }

    fun reject() { val s = st; if (s != null && !s.mine && s.phase == "ringing") hangup("rejected") }

    /** Akhiri / tolak / batalkan. Selalu memberi tahu server (kegagalan jaringan diabaikan). */
    fun hangup(reason: String = "ended") {
        val s = st ?: return
        if (!s.live) return
        if (s.id.isNotEmpty()) { val id = s.id; scope.launch { try { Api.req("POST", "/calls/$id/end", JSONObject().put("reason", reason)) } catch (_: Exception) {} } }
        if (s.id.isEmpty()) { clear(); return }
        finish(if (reason == "rejected") "self_rejected" else "self_ended", if (s.phase == "active") 700 else 100)
    }

    /** Tutup layar "berakhir" lebih cepat (ketuk / kembali). */
    fun closeEnded() { val s = st; if (s != null && !s.live) { endJob?.cancel(); st = null } }

    fun toggleMute() { val s = st ?: return; val m = !s.muted; laudio?.setEnabled(!m); st = s.copy(muted = m); CallService.refresh(Store.app) }
    fun toggleCam() { val s = st ?: return; if (!s.video) return; val off = !s.camOff; lvideo?.setEnabled(!off); st = s.copy(camOff = off) }
    @Suppress("DEPRECATION")
    fun toggleSpeaker() {
        val s = st ?: return; val on = !s.speaker
        try { Store.app.getSystemService(AudioManager::class.java).isSpeakerphoneOn = on } catch (_: Exception) {}
        st = s.copy(speaker = on)
    }
    fun toggleSwap() { st = st?.let { it.copy(swapped = !it.swapped) } }
    fun toggleFocus() { st = st?.let { it.copy(focus = !it.focus) } }
    fun flip() {
        val s = st ?: return
        if (!s.video) return
        val cap = capturer ?: return
        cap.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
            override fun onCameraSwitchDone(front: Boolean) { scope.launch { upd { it.copy(front = front) } } }
            override fun onCameraSwitchError(e: String?) { scope.launch { toast(t("chat_e_call_media"), true) } }
        })
    }

    // ── dari notifikasi (tanpa layar) ──
    /** Tolak dari notifikasi. Bila proses sempat mati, panggil server langsung dengan token tersimpan. */
    fun declineExternal(c: Context, id: String) {
        Ringer.stop()
        val s = st
        if (s != null && s.id == id) { scope.launch { hangup("rejected") }; return }
        if (id.isNotEmpty()) done.add(id)
        Thread { endDirect(c, id, "rejected") }.start()
    }
    fun hangupExternal() { scope.launch { hangup("ended") } }

    /** Mengakhiri lewat HTTP biasa (tanpa Store/Api; aman dari receiver/service). */
    fun endDirect(c: Context, id: String, reason: String) {
        if (id.isEmpty()) return
        try {
            val tok = c.getSharedPreferences("hulhup", Context.MODE_PRIVATE).getString("token", null) ?: return
            val rq = okhttp3.Request.Builder().url(BuildConfig.API_URL + "/calls/" + id + "/end").header("Authorization", "Bearer $tok")
                .post(JSONObject().put("reason", reason).toString().toRequestBody("application/json".toMediaType())).build()
            okhttp3.OkHttpClient().newCall(rq).execute().close()
        } catch (_: Exception) {}
    }

    // ── izin tambahan (sekali saja): jendela melayang & layar penuh di layar kunci ──
    private fun askExtraPerms() {
        scope.launch {
            try {
                val c = Store.app
                val sp = c.getSharedPreferences("hulhup", Context.MODE_PRIVATE)
                if (!android.provider.Settings.canDrawOverlays(c) && !sp.getBoolean("call_float_asked", false)) {
                    sp.edit().putBoolean("call_float_asked", true).apply()
                    if (confirm(t("call_float_title"), t("call_float_body"), t("call_float_yes"))) Plat.openOverlaySettings()
                }
                if (Build.VERSION.SDK_INT >= 34 && !CallNotif.canFullScreen(c) && !sp.getBoolean("call_fsi_asked", false)) {
                    sp.edit().putBoolean("call_fsi_asked", true).apply()
                    if (confirm(t("call_fsi_title"), t("call_fsi_body"), t("call_float_yes"))) Plat.openFullScreenSettings()
                }
            } catch (_: Exception) {}
        }
    }
}
