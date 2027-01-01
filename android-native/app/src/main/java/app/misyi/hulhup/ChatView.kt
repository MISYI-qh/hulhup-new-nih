package app.misyi.hulhup

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Selama layar ini tampil, tangkapan layar diblokir (FLAG_SECURE); dilepas saat ditutup. */
@Composable fun SecureScreen() {
    val ctx = LocalContext.current
    DisposableEffect(Unit) {
        val w = ctxActivity(ctx)?.window
        w?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { w?.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) }
    }
}

/** Foto layar penuh (biasa), bisa di-zoom. */
@Composable fun ChatPhotoViewer(bmp: Bitmap) {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Image(bmp.asImageBitmap(), null, Modifier.fillMaxSize().zoomable(), contentScale = ContentScale.Fit)
        Box(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(8.dp)) { IconBtn(Wi.close_rounded, color = Color.White) { Nav.back() } }
    }
}

/** Video chat layar penuh. */
@Composable fun ChatVideoViewer(file: java.io.File) {
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        PostVideo("file://" + file.absolutePath)
        Box(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(8.dp)) { IconBtn(Wi.close_rounded, color = Color.White) { Nav.back() } }
    }
}

/** Pesan sekali liat: layar penuh + FLAG_SECURE; /open dipanggil sekali, media tidak disimpan di cache. */
@Composable fun ChatOnceViewer(m: Msg) {
    SecureScreen()
    val s = Store; val sc = rememberCoroutineScope()
    var state by remember { mutableStateOf("loading") }
    var bmp by remember { mutableStateOf<Bitmap?>(null) }
    var voice by remember { mutableStateOf<ByteArray?>(null) }
    var clip by remember { mutableStateOf<java.io.File?>(null) }
    var secs by remember { mutableIntStateOf(0) }
    var err by remember { mutableStateOf("") }
    val pk = 2_000_000 + m.id
    @Suppress("UNUSED_EXPRESSION") s.rev
    LaunchedEffect(m.id) {
        try {
            val j = Api.req("POST", "/chats/messages/${m.id}/open", JSONObject())
            val b = withContext(Dispatchers.Default) { Chat.open1(j.str("env"), m.id) }
            if (b == null || b.media.isEmpty()) { err = s.t("chat_cant"); state = "error"; return@LaunchedEffect }
            val data = Chat.mediaBytes(b.media, b.key, false)
            if (b.t == "image") {
                bmp = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(data, 0, data.size) }
                if (bmp == null) { err = s.t("chat_cant"); state = "error"; return@LaunchedEffect }
            } else if (b.t == "video") {
                val f = java.io.File(Store.app.cacheDir, "once_${m.id}.mp4"); withContext(Dispatchers.IO) { f.writeBytes(data) }; clip = f
            } else { voice = data; secs = b.secs }
            state = "ready"
        } catch (e: ApiErr) {
            if (e.code == "consumed") state = "gone" else { err = Chat.cerr(e); state = "error" }
        } catch (e: Exception) { err = Chat.cerr(e); state = "error" }
    }
    DisposableEffect(Unit) { onDispose { Store.stop(); bmp = null; voice = null; clip?.delete() } }
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        val cur = bmp; val vb = voice; val vf = clip
        when {
            state == "loading" -> androidx.compose.material3.CircularProgressIndicator(Modifier.size(32.dp), color = Color.White, strokeWidth = 2.5.dp)
            state == "gone" -> HText(s.t("chat_e_consumed"), 15f, FontWeight.SemiBold, Color.White, align = TextAlign.Center, modifier = Modifier.padding(32.dp))
            state == "error" -> HText(err, 15f, FontWeight.SemiBold, Color.White, align = TextAlign.Center, modifier = Modifier.padding(32.dp))
            cur != null -> Image(cur.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
            vf != null -> PostVideo("file://" + vf.absolutePath)
            vb != null -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                val on = s.playing == pk
                Tap(onTap = { if (on) s.stop() else s.playBytes(pk, vb, false) { } }) {
                    Box(Modifier.size(96.dp).background(Brand, CircleShape), contentAlignment = Alignment.Center) { Icon(if (on) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.size(52.dp), tint = Color.White) }
                }
                Spacer(Modifier.height(14.dp))
                HText(mmss(if (on && s.dur > 0) s.posMs / 1000 else secs), 18f, FontWeight.Bold, Color.White)
            }
        }
        Box(Modifier.align(Alignment.TopStart).statusBarsPadding().padding(8.dp)) { IconBtn(Wi.close_rounded, color = Color.White) { Nav.back() } }
        HText(s.t("chat_once_note"), 12f, FontWeight.SemiBold, Color.White.copy(alpha = .6f), align = TextAlign.Center, modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp))
    }
}
