package app.misyi.hulhup

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import kotlinx.coroutines.sync.withPermit
import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Deteksi tautan di teks bebas: http(s)://…, www.…, atau domain tanpa https (padanan linkRe di extra.dart). */
val linkRe = Regex(
    "(?<![@\\w./-])((?:https?:\\/\\/)[^\\s<>\"]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:com|id|net|org|io|app|dev|co|me|xyz|link|site|online|tv|ai|gg|ly|info|biz|my\\.id|web\\.id|co\\.id|go\\.id|ac\\.id|sch\\.id)(?::\\d+)?(?:\\/[^\\s<>\"]*)?)",
    RegexOption.IGNORE_CASE)

/** Teks dengan tautan sah yang bisa diketuk; satu gaya untuk halaman info dan chat. */
fun linkText(body: String, color: Color = Brand, underline: Boolean = false) = buildAnnotatedString {
    var last = 0
    for (m in linkRe.findAll(body)) {
        val shown = trimLink(m.value); if (shown.isEmpty() || linkUri(shown) == null) continue
        append(body.substring(last, m.range.first))
        withLink(LinkAnnotation.Clickable(shown, TextLinkStyles(SpanStyle(color = color, fontWeight = FontWeight.Bold, textDecoration = if (underline) TextDecoration.Underline else null))) { openLink(shown) }) { append(shown) }
        last = m.range.first + shown.length
    }
    append(body.substring(last))
}

/** Kolom ketik: tautan sah langsung berwarna selagi diketik (teksnya tidak diubah). */
val LinkHighlight = VisualTransformation { t ->
    val out = AnnotatedString.Builder(t)
    for (m in linkRe.findAll(t.text)) {
        val shown = trimLink(m.value); if (shown.isEmpty() || linkUri(shown) == null) continue
        out.addStyle(SpanStyle(color = Brand), m.range.first, m.range.first + shown.length)
    }
    TransformedText(out.toAnnotatedString(), OffsetMapping.Identity)
}

/** Pisahkan tanda baca di ujung tautan agar tidak ikut. */
fun trimLink(s: String): String { var t = s; while (t.isNotEmpty() && ".,;:!?)]}'\"".indexOf(t.last()) >= 0) t = t.dropLast(1); return t }

fun linkUri(raw: String): Uri? {
    val t = raw.trim()
    val u = try { Uri.parse(if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(t)) t else "https://$t") } catch (_: Exception) { return null }
    if (u.host.isNullOrEmpty() || (u.scheme != "http" && u.scheme != "https")) return null
    return u
}


/** Buka tautan: halaman Hulhup di dalam aplikasi, situs lain lewat peramban dalam aplikasi. */
fun openLink(raw: String) {
    val u = linkUri(raw) ?: return
    val h = (u.host ?: "").lowercase()
    if (h == "hulhup.my.id" || h == "www.hulhup.my.id") { pageFor(u.encodedPath.let { if (it.isNullOrEmpty()) "/" else it })?.let { Nav.go(it); return } }
    Nav.go(Screen("browser") { BrowserPage(u.toString()) })
}

/** Isi bilah alamat: alamat situs dibuka langsung, selain itu dicari di Google. */
fun addressToUrl(t: String): String =
    if (' ' !in t && (t.startsWith("http://", true) || t.startsWith("https://", true) || '.' in t)) linkUri(t)?.toString() ?: searchUrl(t) else searchUrl(t)
private fun searchUrl(q: String) = "https://www.google.com/search?q=" + Uri.encode(q)

/** Peramban Hulhup: kapsul alamat di atas, dermaga melayang di bawah dengan tombol logo Hulhup untuk kembali ke halaman sebelumnya. */
@SuppressLint("SetJavaScriptEnabled")
@Composable fun BrowserPage(url: String) {
    var progress by remember { mutableIntStateOf(0) }; var title by remember { mutableStateOf("") }; var cur by remember { mutableStateOf(url) }
    var wv by remember { mutableStateOf<WebView?>(null) }
    var editing by remember { mutableStateOf(false) }; var typed by remember { mutableStateOf(TextFieldValue("")) }
    var back by remember { mutableStateOf(false) }; var fwd by remember { mutableStateOf(false) }
    val host = (try { Uri.parse(cur).host ?: "" } catch (_: Exception) { "" }).removePrefix("www.")
    val secure = cur.startsWith("https://"); val loading = progress < 100
    val line = ink().copy(alpha = .08f)
    BackHandler { val w = wv; if (editing) editing = false else if (w != null && w.canGoBack()) w.goBack() else Nav.back() }
    Column(Modifier.fillMaxSize().background(bgOf())) {
        Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            RoundBtn(Wi.close_rounded) { Nav.back() }
            Row(Modifier.weight(1f).padding(horizontal = 8.dp).height(46.dp).background(soft(), RoundedCornerShape(23.dp)).then(if (editing) Modifier.border(1.5.dp, Brand, RoundedCornerShape(23.dp)) else Modifier).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                Icon(if (editing) Wi.language_rounded else if (secure) Wi.lock_rounded else Wi.language_rounded, null, Modifier.size(13.dp), tint = if (secure || editing) Brand else sub())
                Spacer(Modifier.width(7.dp))
                if (editing) {
                    val fr = remember { FocusRequester() }; var had by remember { mutableStateOf(false) }
                    LaunchedEffect(Unit) { fr.requestFocus() }
                    BasicTextField(typed, { typed = it }, Modifier.weight(1f).focusRequester(fr).onFocusChanged { if (it.isFocused) had = true else if (had) editing = false },
                        singleLine = true, textStyle = TextStyle(color = ink(), fontSize = 14.sp, fontWeight = FontWeight.SemiBold), cursorBrush = SolidColor(Brand),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go, autoCorrectEnabled = false),
                        keyboardActions = KeyboardActions(onGo = { val t = typed.text.trim(); if (t.isNotEmpty()) { val to = addressToUrl(t); cur = to; title = ""; wv?.loadUrl(to) }; editing = false }))
                } else {
                    Tap(Modifier.weight(1f, fill = false), onTap = { typed = TextFieldValue(cur, TextRange(0, cur.length)); editing = true }) {
                        Column {
                            HText(host, 14f, FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (title.isNotEmpty() && title != host) HText(title, 11f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            RoundBtn(if (loading) Wi.close_rounded else Wi.refresh_rounded) { if (loading) { wv?.stopLoading(); progress = 100 } else wv?.reload() }
        }
        Box(Modifier.fillMaxWidth().height(2.5.dp).background(line)) {
            if (loading) Box(Modifier.fillMaxWidth(progress.coerceIn(6, 100) / 100f).fillMaxHeight().background(Brand, RoundedCornerShape(2.dp)))
        }
        AndroidView(modifier = Modifier.weight(1f).fillMaxWidth().clipToBounds(), factory = { c ->
            WebView(c).apply {
                settings.javaScriptEnabled = true; settings.domStorageEnabled = true
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean { val s = r.url.scheme; return !(s == "http" || s == "https" || s == "about") }
                    override fun doUpdateVisitedHistory(v: WebView, u: String?, isReload: Boolean) { cur = u ?: cur; back = v.canGoBack(); fwd = v.canGoForward() }
                    override fun onPageFinished(v: WebView, u: String?) { title = v.title ?: ""; cur = v.url ?: cur; back = v.canGoBack(); fwd = v.canGoForward() }
                }
                webChromeClient = object : WebChromeClient() {
                    override fun onProgressChanged(v: WebView, p: Int) { progress = p }
                    override fun onReceivedTitle(v: WebView, t: String?) { title = t ?: "" }
                }
                loadUrl(url); wv = this
            }
        }, onRelease = { it.destroy() })
        Box(Modifier.fillMaxWidth().height(1.dp).background(line))
        Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 14.dp, vertical = 10.dp).height(62.dp).background(soft(), RoundedCornerShape(31.dp)).padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            DockBtn(Icons.Rounded.ArrowBackIosNew, back) { wv?.goBack() }
            DockBtn(Icons.Rounded.ArrowForwardIos, fwd) { wv?.goForward() }
            Tap(onTap = { Nav.back() }) {
                Box(Modifier.size(50.dp).background(Brand, CircleShape), contentAlignment = Alignment.Center) {
                    key(loading) { AnimMark(34.dp, auto = true, loop = loading, slow = !loading, first = 0, colors = listOf(Color.White, Brand, BrandDeep)) }
                }
            }
            DockBtn(Wi.content_copy_rounded, true) { Plat.copy(cur); toast(Store.t("link_copied")) }
            DockBtn(Wi.open_in_new_rounded, true) { Plat.openExternal(cur) }
        }
    }
}

@Composable private fun RoundBtn(icon: androidx.compose.ui.graphics.vector.ImageVector, onTap: () -> Unit) =
    Tap(onTap = onTap) { Box(Modifier.size(46.dp).background(soft(), CircleShape), contentAlignment = Alignment.Center) { Icon(icon, null, Modifier.size(21.dp), tint = ink()) } }

@Composable private fun DockBtn(icon: androidx.compose.ui.graphics.vector.ImageVector, on: Boolean, onTap: () -> Unit) =
    Tap(onTap = { if (on) onTap() }) { Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { Icon(icon, null, Modifier.size(21.dp), tint = ink().copy(alpha = if (on) 1f else .25f)) } }

// ───────── Pratinjau tautan di post ─────────
enum class UrlKind { Image, Video, Audio, Page }
private val imgRe = Regex("\\.(jpe?g|png|gif|webp|avif|bmp|svg)$", RegexOption.IGNORE_CASE)
private val vidRe = Regex("\\.(mp4|webm|mov|m4v|ogv)$", RegexOption.IGNORE_CASE)
private val audRe = Regex("\\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$", RegexOption.IGNORE_CASE)

fun kindOfUrl(url: String): UrlKind {
    val u = try { Uri.parse(url) } catch (_: Exception) { null }
    if (u?.host == "pbs.twimg.com" && u.getQueryParameter("format") != null) return UrlKind.Image
    val p = u?.path ?: ""
    return when { imgRe.containsMatchIn(p) -> UrlKind.Image; vidRe.containsMatchIn(p) -> UrlKind.Video; audRe.containsMatchIn(p) -> UrlKind.Audio; else -> UrlKind.Page }
}

/** Gambar dari situs luar dimuat lewat server Hulhup (alamat bertanda tangan), supaya situs asal tidak melihat IP pengguna. */
fun proxied(s: String) = if (s.startsWith("/")) Api.base + s else s

private val previews = HashMap<String, JSONObject?>()
private suspend fun fetchPreview(url: String): JSONObject? {
    if (previews.containsKey(url)) return previews[url]
    if (Store.me == null) return null
    return try { val j = Api.req("GET", "/preview?url=${Uri.encode(url)}"); val p = j.optJSONObject("preview"); previews[url] = p; p } catch (_: Exception) { null }
}

/** Tampilan otomatis untuk tautan di post: gambar, video, audio, atau kartu halaman. Tanpa perlu mengetuk tautannya. */
@Composable fun LinkEmbed(url: String) {
    val k = kindOfUrl(url); val host = (try { Uri.parse(url).host ?: "" } catch (_: Exception) { "" }).removePrefix("www.")
    embedOf(url)?.let { FrameEmbed(it, url); return }
    if (k == UrlKind.Video) { VideoEmbed(url); return }
    if (k == UrlKind.Audio) { AudioEmbed(url, host); return }
    var p by remember(url) { mutableStateOf<JSONObject?>(null) }; var done by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url) { p = fetchPreview(url); done = true }
    val pv = p
    if (pv == null) { if (done && socialHost(url)) OpenCard(url, host) else if (done) ImageEmbed(url, url, quiet = k != UrlKind.Image); return } // pratinjau gagal: gambar dimuat langsung
    pv.optJSONObject("quote")?.let { SiteQuote(url, pv, it); return }
    if (pv.optString("video").isNotEmpty()) { VideoEmbed(pv.optString("video"), pv.optString("image").ifEmpty { null }, socialHost(url), url); return }
    when (pv.optString("kind")) {
        "image" -> ImageEmbed(proxied(pv.optString("src")), pv.optString("url"))
        "video" -> VideoEmbed(pv.optString("url"))
        "audio" -> AudioEmbed(pv.optString("url"), host)
        else -> PageCard(url, pv)
    }
}

/** Post X / Threads: tampil seperti kutipan, dengan tulisan asal situsnya. */
@Composable private fun SiteQuote(url: String, p: JSONObject, q: JSONObject) {
    val from = if (q.optString("source") == "x") "X" else "Threads"
    val avatar = proxied(q.optString("avatar")); val text = q.optString("text"); val video = p.optString("video")
    val photos = q.optJSONArray("photos")?.let { a -> (0 until a.length()).map { proxied(a.optString(it)) }.filter { it.isNotEmpty() && it != Api.base } } ?: emptyList()
    Column(Modifier.embedPad().fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(soft()).border(1.dp, ink().copy(alpha = .1f), RoundedCornerShape(20.dp)).padding(12.dp)) {
        Tap(scale = .99f, onTap = { openLink(url) }) {
            Column(Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (avatar.isNotEmpty() && avatar != Api.base) Img(avatar, Modifier.padding(end = 8.dp).size(24.dp).clip(CircleShape))
                    HText(q.optString("name"), 14f, FontWeight.ExtraBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false))
                    HText("@" + q.optString("user"), 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 6.dp).weight(1f))
                    HText(Store.t("from_site").replace("{s}", from), 11.5f, FontWeight.ExtraBold, sub(), Modifier.padding(start = 8.dp))
                }
                if (text.isNotEmpty()) HText(text, 14.5f, modifier = Modifier.padding(top = 6.dp), maxLines = 8, overflow = TextOverflow.Ellipsis, lh = 20f)
            }
        }
        if (video.isNotEmpty()) Box(Modifier.padding(top = 8.dp)) { VideoEmbed(video, p.optString("image").ifEmpty { null }, orig = url) }
        else for (row in photos.take(4).chunked(2)) Row(Modifier.padding(top = 8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            for (f in row) Box(Modifier.weight(1f)) { PhotoTile(f, "", Modifier.fillMaxWidth().aspectRatio(if (photos.size > 1) 1f else 1.4f)) }
        }
    }
}

@Composable private fun PageCard(url: String, p: JSONObject) {
    val img = proxied(p.optString("image")); val icon = proxied(p.optString("icon")); val title = p.optString("title"); val desc = p.optString("desc")
    val host = p.optString("host"); val site = p.optString("site").ifEmpty { host }
    Tap(Modifier.embedPad(), .985f, onTap = { openLink(url) }) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(soft()).border(1.dp, ink().copy(alpha = .1f), RoundedCornerShape(20.dp))) {
            if (img.isNotEmpty() && img != Api.base) Img(img, Modifier.fillMaxWidth().aspectRatio(1.91f))
            Column(Modifier.padding(14.dp, 10.dp, 14.dp, 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (icon.isNotEmpty() && icon != Api.base) Img(icon, Modifier.padding(end = 6.dp).size(14.dp).clip(RoundedCornerShape(4.dp)))
                    HText(site, 12.5f, FontWeight.SemiBold, sub(), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (title.isNotEmpty()) HText(title, 15f, FontWeight.ExtraBold, modifier = Modifier.padding(top = 4.dp), maxLines = 2, overflow = TextOverflow.Ellipsis, lh = 18.75f)
                if (desc.isNotEmpty()) HText(desc, 13.5f, color = sub(), modifier = Modifier.padding(top = 3.dp), maxLines = 2, overflow = TextOverflow.Ellipsis, lh = 17.5f)
            }
        }
    }
}

/** Gambar yang melaporkan rasio aslinya (lebar/tinggi) setelah termuat. */
@Composable private fun ImgR(url: String, modifier: Modifier, fit: ContentScale = ContentScale.Crop, onErr: (() -> Unit)? = null, onRatio: (Float) -> Unit) {
    val net = if (url.startsWith("/")) Api.base + url else url
    coil.compose.AsyncImage(model = net, contentDescription = null, modifier = modifier, contentScale = fit, onError = { onErr?.invoke() }, onSuccess = { st ->
        val d = st.result.drawable; if (d.intrinsicWidth > 0 && d.intrinsicHeight > 0) onRatio(d.intrinsicWidth.toFloat() / d.intrinsicHeight)
    })
}

private fun blurBitmap(blur: String): androidx.compose.ui.graphics.ImageBitmap? =
    if (blur.isEmpty()) null else runCatching { val by = android.util.Base64.decode(blur, android.util.Base64.DEFAULT); android.graphics.BitmapFactory.decodeByteArray(by, 0, by.size)?.asImageBitmap() }.getOrNull()

/** Satu ubin foto dalam kisi galeri post: memenuhi kotaknya (terpotong), ketuk untuk layar penuh. */
@Composable fun PhotoTile(fileUri: String, blur: String, modifier: Modifier) {
    var bad by remember(fileUri) { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    Tap(modifier, .99f, onTap = { Nav.go(Screen("image") { ImageViewer(fileUri, "") }) }) {
        Box(Modifier.fillMaxSize().clip(shape).background(soft()).border(1.dp, ink().copy(alpha = .08f), shape), contentAlignment = Alignment.Center) {
            val bb = remember(blur) { blurBitmap(blur) }
            if (bb != null) androidx.compose.foundation.Image(bb, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (bad) Icon(Wi.broken_image_outlined, null, Modifier.size(26.dp), tint = sub()) else ImgR(fileUri, Modifier.fillMaxSize(), onErr = { bad = true }) { }
        }
    }
}

@Composable private fun ImageEmbed(url: String, orig: String, quiet: Boolean = false, blur: String = "") {
    var bad by remember(url) { mutableStateOf(false) }
    val host = try { Uri.parse(orig.ifEmpty { url }).host ?: "" } catch (_: Exception) { "" }
    if (bad && quiet) return
    if (bad) { Row(Modifier.embedPad().fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(soft()).padding(14.dp), verticalAlignment = Alignment.CenterVertically) { Icon(Wi.broken_image_outlined, null, Modifier.size(22.dp), tint = sub()); HText(host, 15f, FontWeight.Bold, sub(), Modifier.padding(start = 10.dp), maxLines = 1) }; return }
    var ratio by remember(url) { mutableStateOf<Float?>(null) }
    val r = (ratio ?: (4f / 3f)).coerceIn(.3f, 3f)
    val maxH = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * .5f
    BoxWithConstraints(Modifier.embedPad()) {
        val w = if (maxWidth < (maxH * r).dp) maxWidth else (maxH * r).dp
        Tap(Modifier, .99f, onTap = { Nav.go(Screen("image") { ImageViewer(url, host) }) }) {
            Box(Modifier.width(w).aspectRatio(r).clip(RoundedCornerShape(20.dp)).background(soft()).border(1.dp, ink().copy(alpha = .08f), RoundedCornerShape(20.dp))) {
                val bb = remember(blur) { blurBitmap(blur) }
                if (bb != null) androidx.compose.foundation.Image(bb, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                ImgR(url, Modifier.fillMaxSize(), onErr = { bad = true }) { ratio = it }
            }
        }
    }
}

/** Video dari URL: tidak diunduh sampai diketuk (hemat kuota), lalu diputar di tempat dengan kontrol buatan sendiri. Kotak mengikuti rasio asli video. */
@Composable fun PostVideo(fileUri: String) = VideoEmbed(fileUri, autoplay = true)
@Composable fun PostImage(fileUri: String, blur: String = "") = ImageEmbed(fileUri, "", blur = blur)

@Composable private fun VideoEmbed(url: String, poster: String? = null, tall: Boolean = false, orig: String? = null, silent: Boolean = false, autoplay: Boolean = false) {
    var started by remember { mutableStateOf(false) }; var failed by remember { mutableStateOf(false) }; var auto by remember { mutableStateOf(false) }
    val host = (try { Uri.parse(orig ?: url).host ?: "" } catch (_: Exception) { "" }).removePrefix("www.")
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val player = remember(started) { if (started) ExoPlayer.Builder(ctx).build() else null }
    DisposableEffect(player) { onDispose { player?.release() } }
    var ratio by remember { mutableStateOf<Float?>(null) }
    var frame by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
    LaunchedEffect(url, poster) {
        if (poster != null) return@LaunchedEffect
        val net = if (url.startsWith("/")) Api.base + url else url
        val b = FrameCache.m.get(net) ?: FrameCache.sem.withPermit { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { try { val m = android.media.MediaMetadataRetriever(); try { m.setDataSource(net, HashMap<String, String>()); val f = m.getFrameAtTime(400_000, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC); if (f != null && f.width > 480) { val k = 480f / f.width; android.graphics.Bitmap.createScaledBitmap(f, 480, (f.height * k).toInt().coerceAtLeast(1), true).also { if (it !== f) f.recycle() } } else f } finally { m.release() } } catch (_: Throwable) { null } } }?.also { FrameCache.m.put(net, it) }
        if (b != null) { frame = b; if (b.height > 0) ratio = b.width.toFloat() / b.height }
    }
    var playing by remember { mutableStateOf(false) }; var buffering by remember { mutableStateOf(true) }
    var muted by remember { mutableStateOf(silent) }; var speed by remember { mutableStateOf(1f) }
    var pos by remember { mutableStateOf(0L) }; var dur by remember { mutableStateOf(0L) }
    var show by remember { mutableStateOf(true) }; var tick by remember { mutableStateOf(0) }
    var fs by remember { mutableStateOf(false) }
    val r = (ratio ?: (16f / 9f)).coerceIn(.3f, 3f)
    val maxH = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * .5f
    fun fmt(ms: Long): String { val s = (ms / 1000).toInt().coerceAtLeast(0); return "%d:%02d".format(s / 60, s % 60) }

    @Composable fun Ctl(p: ExoPlayer, full: Boolean) {
        Box(Modifier.fillMaxSize().visTrack { v -> if (!v) { p.pause(); p.volume = 0f; muted = true } else if ((silent || auto) && !fs) { p.play() } }) {
            Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { show = !show; tick++ } })
            if (buffering) androidx.compose.material3.CircularProgressIndicator(Modifier.align(Alignment.Center).size(34.dp), color = Color.White, strokeWidth = 2.5.dp)
            androidx.compose.animation.AnimatedVisibility(show || !playing, Modifier.fillMaxSize(), enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
                Box(Modifier.fillMaxSize()) {
                    if (full) Tap(Modifier.align(Alignment.TopStart).statusBarsPadding(), onTap = { fs = false }) { Box(Modifier.padding(12.dp).size(36.dp).background(Color.Black.copy(alpha = .55f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.close_rounded, null, Modifier.size(20.dp), tint = Color.White) } }
                    Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = .6f)))).let { if (full) it.navigationBarsPadding() else it }.padding(12.dp, 18.dp, 8.dp, 8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Tap(onTap = { tick++; if (playing) p.pause() else { Store.stop(); Store.claimVideo { p.pause() }; p.play() } }) { Icon(if (playing) Wi.pause_rounded else Wi.play_arrow_rounded, null, Modifier.padding(4.dp).size(26.dp), tint = Color.White) }
                            HText(fmt(pos), 11.5f, FontWeight.SemiBold, Color.White, Modifier.padding(start = 4.dp))
                            Box(Modifier.weight(1f).height(28.dp).padding(horizontal = 8.dp)
                                .pointerInput(dur) { detectTapGestures { o -> if (dur > 0) { p.seekTo((dur * (o.x / size.width)).toLong()); tick++ } } }
                                .pointerInput(dur) { detectHorizontalDragGestures(onDragStart = { tick++ }) { c, _ -> if (dur > 0) p.seekTo((dur * (c.position.x / size.width).coerceIn(0f, 1f)).toLong()) } }) {
                                Box(Modifier.align(Alignment.Center).fillMaxWidth().height(3.dp).clip(CircleShape).background(Color.White.copy(alpha = .3f)))
                                Box(Modifier.align(Alignment.CenterStart).fillMaxWidth(if (dur > 0) (pos.toFloat() / dur).coerceIn(0f, 1f) else 0f).height(3.dp).clip(CircleShape).background(Color.White))
                            }
                            HText(fmt(dur), 11.5f, FontWeight.SemiBold, Color.White.copy(alpha = .8f), Modifier.padding(end = 6.dp))
                            Tap(onTap = { tick++; val n = when (speed) { 1f -> 1.5f; 1.5f -> 2f; 2f -> .75f; else -> 1f }; speed = n; p.setPlaybackSpeed(n) }) {
                                Box(Modifier.padding(horizontal = 2.dp).clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = .2f)).padding(8.dp, 4.dp)) { HText((if (speed == 1f) "1" else if (speed == 2f) "2" else speed.toString()) + "×", 11.5f, FontWeight.ExtraBold, Color.White) }
                            }
                            Tap(onTap = { tick++; muted = !muted; p.volume = if (muted) 0f else 1f; if (!muted) { Store.stop(); Store.claimVideo { p.pause() } } }) { Icon(if (muted) Wi.volume_off_rounded else Wi.volume_up_rounded, null, Modifier.padding(4.dp).size(22.dp), tint = Color.White) }
                            Tap(onTap = { tick++; fs = !fs }) { Icon(if (full) Wi.fullscreen_exit_rounded else Wi.fullscreen_rounded, null, Modifier.padding(4.dp).size(24.dp), tint = Color.White) }
                        }
                    }
                }
            }
        }
    }

    BoxWithConstraints(Modifier.embedPad().visTrack { v -> if (autoplay && v && !started && !failed) { auto = true; muted = true; started = true } }) {
        val w = if (maxWidth < (maxH * r).dp) maxWidth else (maxH * r).dp
        Box(Modifier.width(w).aspectRatio(r).clip(RoundedCornerShape(20.dp)).background(soft()), contentAlignment = Alignment.Center) {
            if (poster != null && (player == null || failed)) ImgR(proxied(poster), Modifier.fillMaxSize()) { ratio = it }
            val fr = frame
            if (poster == null && fr != null && (player == null || failed)) androidx.compose.foundation.Image(fr.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (player != null && !failed) {
                AndroidView(factory = { PlayerView(it).apply { this.player = player; useController = false; resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM; setShutterBackgroundColor(android.graphics.Color.TRANSPARENT) } },
                    modifier = Modifier.fillMaxSize(), update = { it.player = if (fs) null else player })
                LaunchedEffect(player) {
                    try { if (!auto) Store.stop(); Store.claimVideo { try { player.pause() } catch (_: Exception) {} }; player.volume = if (silent || auto) 0f else 1f; player.setMediaItem(MediaItem.fromUri(url)); player.repeatMode = androidx.media3.common.Player.REPEAT_MODE_ONE; player.prepare(); player.play() } catch (_: Exception) { failed = true }
                }
                LaunchedEffect(player) { while (true) { pos = player.currentPosition; dur = player.duration.coerceAtLeast(0L); kotlinx.coroutines.delay(250) } }
                DisposableEffect(player) {
                    val l = object : androidx.media3.common.Player.Listener {
                        override fun onPlayerError(e: androidx.media3.common.PlaybackException) { failed = true }
                        override fun onIsPlayingChanged(p: Boolean) { playing = p }
                        override fun onPlaybackStateChanged(st: Int) { buffering = st == androidx.media3.common.Player.STATE_BUFFERING }
                        override fun onVideoSizeChanged(v: androidx.media3.common.VideoSize) { if (v.width > 0 && v.height > 0) ratio = v.width * v.pixelWidthHeightRatio / v.height }
                    }
                    player.addListener(l); onDispose { player.removeListener(l) }
                }
                LaunchedEffect(show, playing, tick) { if (show && playing) { kotlinx.coroutines.delay(2600); show = false } }
                if (!fs) Ctl(player, false)
            } else {
                if (!failed && host.isNotEmpty()) HText(Store.t("ext_note").replace("{h}", host), 11.5f, color = Color.White.copy(alpha = .75f), align = TextAlign.Center, modifier = Modifier.align(Alignment.BottomCenter).padding(14.dp, 0.dp, 14.dp, 10.dp))
                if (failed) Tap(onTap = { openLink(orig ?: url) }) { Icon(Wi.open_in_new_rounded, null, Modifier.size(34.dp), tint = if (poster != null) Color.White else sub()) }
                else Tap(onTap = { started = true }) { Box(Modifier.size(58.dp).background(Color.Black.copy(alpha = .45f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.play_arrow_rounded, null, Modifier.size(38.dp), tint = Color.White) } }
            }
        }
    }
    if (fs && player != null) androidx.compose.ui.window.Dialog(onDismissRequest = { fs = false }, properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            AndroidView(factory = { PlayerView(it).apply { this.player = player; useController = false; resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT; setShutterBackgroundColor(android.graphics.Color.TRANSPARENT) } }, modifier = Modifier.fillMaxSize().zoomable())
            Ctl(player, true)
        }
    }
}

/** Lajur media yang digeser ke samping (seperti Threads): item tunggal selebar penuh, banyak item ±82%. Halaman biasa (kartu URL) ditaruh setelah media. */
@Composable fun MediaStrip(items: List<String>) {
    if (items.isEmpty() || Store.me == null) return
    var order by remember(items) { mutableStateOf(items) }
    LaunchedEffect(items) {
        if (items.size > 1) {
            val media = ArrayList<String>(); val pages = ArrayList<String>()
            for (u in items) {
                if (kindOfUrl(u) != UrlKind.Page || embedOf(u) != null) { media.add(u); continue }
                val p = fetchPreview(u)
                val isM = p != null && (p.optString("video").isNotEmpty() || p.optString("kind") in listOf("image", "video", "audio"))
                if (isM || (p == null && socialHost(u))) media.add(u) else pages.add(u)
            }
            order = media + pages
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (order.size == 1) LinkEmbed(order[0]) else {
            val w = maxWidth * .82f
            androidx.compose.foundation.lazy.LazyRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                items(order, key = { it }) { u -> Box(Modifier.widthIn(max = w)) { androidx.compose.runtime.CompositionLocalProvider(LocalStrip provides true) { LinkEmbed(u) } } }
            }
        }
    }
}

private fun isMediaUrl(u: String) = kindOfUrl(u) != UrlKind.Page || embedOf(u) != null || socialHost(u)

/** Semua bagian teks yang disembunyikan: URL kutipan post Hulhup dan setiap URL media (tampil langsung di lajur). */
fun hiddenRanges(text: String): List<QuoteRef> {
    val out = ArrayList<QuoteRef>()
    quoteRef(text)?.let { out.add(it) }
    for (m in linkRe.findAll(text)) {
        val raw = trimLink(m.value); if (raw.isEmpty() || raw.startsWith("@")) continue
        val u = linkUri(raw)?.toString() ?: continue
        if (kindOfUrl(u) == UrlKind.Image && Store.me == null) continue
        if (isMediaUrl(u) && out.none { it.at == m.range.first }) out.add(QuoteRef(0, m.range.first, raw.length))
    }
    return out.sortedBy { it.at }
}

/** Urutan tampil: field media dulu, lalu semua URL di teks post (selain kutipan Hulhup), tanpa duplikat. */
fun postMedia(text: String, media: List<String>): List<String> {
    val q = quoteRef(text); val out = LinkedHashSet<String>(); out.addAll(media)
    for (m in linkRe.findAll(text)) {
        val raw = trimLink(m.value); if (raw.isEmpty() || raw.startsWith("@")) continue
        if (q != null && m.range.first == q.at) continue
        val u = linkUri(raw)?.toString() ?: continue
        if (kindOfUrl(u) == UrlKind.Image && Store.me == null) continue
        out.add(u)
    }
    return out.toList()
}

/** Editor media di layar tulis: ubin yang digeser ke samping, bisa ditambah, dihapus, dan diurutkan. */
@Composable fun MediaEditor(media: androidx.compose.runtime.snapshots.SnapshotStateList<String>, enabled: Boolean = true) {
    val s = Store
    var adding by remember { mutableStateOf(false) }; var v by remember { mutableStateOf("") }
    fun commit() {
        val u = linkUri(trimLink(v.trim()))?.toString()
        if (u == null) { toast(s.t("media_bad"), true); return }
        if (media.contains(u)) { toast(s.t("media_dup"), true); return }
        media.add(u); v = ""; adding = false
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 14.dp)) {
        HText(s.t("media_title"), 14f, FontWeight.Bold, modifier = Modifier.padding(start = 6.dp, bottom = 8.dp))
        androidx.compose.foundation.lazy.LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items(media.size) { i ->
                val u = media[i]; val k = kindOfUrl(u); val host = (linkUri(u)?.host ?: "").removePrefix("www.")
                Box(Modifier.size(112.dp).clip(RoundedCornerShape(18.dp)).background(soft()).border(1.dp, ink().copy(alpha = .08f), RoundedCornerShape(18.dp))) {
                    if (k == UrlKind.Image) Img(proxied(u), Modifier.fillMaxSize())
                    else Column(Modifier.align(Alignment.Center).padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(when (k) { UrlKind.Video -> Wi.videocam_rounded; UrlKind.Audio -> Wi.music_note_rounded; else -> Wi.link_rounded }, null, Modifier.size(26.dp), tint = ink())
                        HText(host, 11f, FontWeight.SemiBold, sub(), Modifier.padding(top = 4.dp), maxLines = 2, align = TextAlign.Center, overflow = TextOverflow.Ellipsis)
                    }
                    Box(Modifier.align(Alignment.TopStart).padding(6.dp).size(22.dp).background(Color.Black.copy(alpha = .6f), CircleShape), contentAlignment = Alignment.Center) { HText("${i + 1}", 11f, FontWeight.ExtraBold, Color.White) }
                    Tap(Modifier.align(Alignment.TopEnd), onTap = if (enabled) ({ media.removeAt(i) }) else null) {
                        Box(Modifier.padding(6.dp).size(24.dp).background(Color.Black.copy(alpha = .6f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.close_rounded, null, Modifier.size(15.dp), tint = Color.White) }
                    }
                    Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (i > 0) Tap(onTap = { val t = media[i]; media[i] = media[i - 1]; media[i - 1] = t }) { Box(Modifier.size(26.dp).background(Color.Black.copy(alpha = .6f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.chevron_left_rounded, null, Modifier.size(18.dp), tint = Color.White) } }
                        if (i < media.size - 1) Tap(onTap = { val t = media[i]; media[i] = media[i + 1]; media[i + 1] = t }) { Box(Modifier.size(26.dp).background(Color.Black.copy(alpha = .6f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.chevron_right_rounded, null, Modifier.size(18.dp), tint = Color.White) } }
                    }
                }
            }
            item {
                Tap(onTap = if (enabled) ({ adding = true }) else null) {
                    Column(Modifier.size(112.dp).clip(RoundedCornerShape(18.dp)).border(1.5.dp, ink().copy(alpha = .18f), RoundedCornerShape(18.dp)), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Wi.add_rounded, null, Modifier.size(28.dp), tint = ink())
                        HText(s.t("media_add"), 13f, FontWeight.Bold, modifier = Modifier.padding(top = 2.dp))
                    }
                }
            }
        }
        if (adding) Row(Modifier.padding(top = 10.dp).fillMaxWidth().background(soft(), RoundedCornerShape(18.dp)).padding(16.dp, 4.dp, 6.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(vertical = 12.dp)) {
                if (v.isEmpty()) HText(s.t("media_url_ph"), 14.5f, color = sub(), maxLines = 1)
                androidx.compose.foundation.text.BasicTextField(v, { v = it }, Modifier.fillMaxWidth(), singleLine = true, textStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.5.sp, color = ink(), fontFamily = Outfit), cursorBrush = androidx.compose.ui.graphics.SolidColor(ink()),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri, imeAction = androidx.compose.ui.text.input.ImeAction.Done), keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { commit() }))
            }
            Tap(onTap = { commit() }) { Icon(Wi.check_rounded, null, Modifier.padding(10.dp).size(22.dp), tint = ink()) }
            Tap(onTap = { adding = false; v = "" }) { Icon(Wi.close_rounded, null, Modifier.padding(10.dp).size(20.dp), tint = sub()) }
        }
        HText(s.t("media_sub"), 12.5f, color = sub(), modifier = Modifier.padding(start = 6.dp, top = 8.dp))
    }
}

/** Audio dari URL: memakai pemutar Hulhup yang sama (satu suara pada satu waktu). */
@Composable private fun AudioEmbed(url: String, host: String) {
    val key = -(url.hashCode() and 0x3fffffff) - 1000
    val name = try { Uri.decode(Uri.parse(url).lastPathSegment ?: host) } catch (_: Exception) { host }
    Column(Modifier.padding(end = 8.dp)) {
        FileBar(key, url, 0)
        HText("$name · ${Store.t("ext_note").replace("{h}", host)}", 11.5f, color = sub(), modifier = Modifier.padding(6.dp, 4.dp, 0.dp, 0.dp), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

// ───────── kutipan post Hulhup (seperti Threads) ─────────
/** Posisi dan id post Hulhup pertama yang ditempel sebagai tautan (hulhup.my.id/p/<kode> atau id angka), atau null. */
class QuoteRef(val id: Int, val at: Int, val len: Int)
fun quoteRef(text: String): QuoteRef? {
    if (text.isEmpty() || !text.contains("hulhup.my.id/p/", ignoreCase = true)) return null
    for (m in linkRe.findAll(text)) {
        val raw = trimLink(m.value); val u = linkUri(raw) ?: continue
        val h = (u.host ?: "").lowercase(); if (h != "hulhup.my.id" && h != "www.hulhup.my.id") continue
        val seg = (u.path ?: "").split('/').filter { it.isNotEmpty() }; if (seg.size != 2 || seg[0] != "p") continue
        val id = if (Regex("^\\d{1,9}$").matches(seg[1])) seg[1].toLong() else PostCode.dec(seg[1])
        if (id != null && id > 0 && id <= Int.MAX_VALUE) return QuoteRef(id.toInt(), m.range.first, raw.length)
    }
    return null
}

private val quoteCache = HashMap<String, A?>()
private val quoteFlight = HashMap<String, kotlinx.coroutines.Deferred<A?>>()
/** Satu permintaan per post dan akun; jalan di appScope supaya tidak ikut batal saat kartu keluar layar. */
private suspend fun fetchQuote(id: Int): A? {
    val key = "$id:${Store.me?.username ?: ""}"
    if (quoteCache.containsKey(key)) return quoteCache[key]
    val d = quoteFlight.getOrPut(key) {
        appScope.async {
            val r = try { A(Api.req("GET", "/posts/$id").getJSONObject("post")) } catch (e: java.io.IOException) { quoteFlight.remove(key); return@async null } catch (_: Exception) { null }
            quoteCache[key] = r; quoteFlight.remove(key); r
        }
    }
    return d.await()
}

/** Kutipan post Hulhup di dalam post lain: langsung tampil tanpa diketuk; ketuk membuka post aslinya. */
@Composable fun QuoteCard(id: Int) {
    val s = Store
    var a by remember(id, s.me?.username) { mutableStateOf<A?>(null) }; var done by remember(id, s.me?.username) { mutableStateOf(false) }
    LaunchedEffect(id, s.me?.username) { a = fetchQuote(id); done = true }
    val shape = RoundedCornerShape(20.dp)
    val q = a
    if (!done) { Box(Modifier.embedPad().fillMaxWidth().height(112.dp).clip(shape).background(soft())); return }
    if (q == null) {
        Row(Modifier.embedPad().fillMaxWidth().clip(shape).background(soft()).border(1.dp, ink().copy(alpha = .1f), shape).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.lock_rounded, null, Modifier.size(18.dp), tint = sub()); Spacer(Modifier.width(8.dp)); HText(s.t("quote_na"), 14f, FontWeight.SemiBold, sub())
        }
        return
    }
    val raw = (q.text ?: q.desc).trim()
    val text = remember(raw) { hiddenRanges(raw).sortedByDescending { it.at }.fold(raw) { acc, r -> acc.substring(0, r.at).trimEnd() + acc.substring(r.at + r.len).trimStart().let { x -> if (x.isEmpty()) "" else "\n$x" } }.trim() }
    val qMedia = remember(raw, q.media) { postMedia(raw, q.media).filter { quoteRef(it) == null } }
    Tap(Modifier.embedPad(), .99f, onTap = { openPost(q) }) {
        Column(Modifier.fillMaxWidth().wrapContentHeight().clip(shape).border(1.dp, ink().copy(alpha = .14f), shape).padding(16.dp, 14.dp, 16.dp, 12.dp)) {
            if (q.pprof) Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(q.ownerAvatar, q.ownerName, 26.dp); Spacer(Modifier.width(8.dp))
                HText(q.ownerName, 14.5f, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
                if (q.ownerVerified) Icon(Wi.verified_rounded, null, Modifier.padding(start = 4.dp).size(14.dp), tint = badgeTint(q.owner))
                HText("  ${q.owner} · ${s.`when`(q.created)}", 13f, color = sub(), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            }
            if (text.isNotEmpty()) HText(text.trimEnd(), 15f, modifier = Modifier.padding(top = 8.dp), maxLines = 6, overflow = TextOverflow.Ellipsis, lh = 21f)
            if (qMedia.isNotEmpty()) Box(Modifier.fillMaxWidth().padding(top = 6.dp).wrapContentHeight().clipToBounds()) { androidx.compose.runtime.CompositionLocalProvider(LocalQuoted provides true) { MediaStrip(qMedia) } }
            if (q.photoIdx.isNotEmpty()) Box(Modifier.fillMaxWidth().padding(top = 2.dp)) { PostGallery(q, q.photoIdx) }
            if (q.audioIdx.isNotEmpty()) Box(Modifier.padding(top = 4.dp)) { Column { q.audioIdx.forEach { i -> FileBar(fileKey(q, i), q.files[i].optString("url"), q.files[i].optInt("secs")) { Store.countPlay(q) } } } }
            LockedParts(q)
            if (q.poll != null) PollView(q)
            if (q.pinned || q.expiresAt > 0) Row { if (q.pinned) PinTag(); ExpiryChip(q) }
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(verticalAlignment = Alignment.CenterVertically) { HIcon(HK.sorot, size = 16.dp, color = sub()); Spacer(Modifier.width(5.dp)); HText("${q.likes}", 13f, FontWeight.SemiBold, sub()) }
                Row(verticalAlignment = Alignment.CenterVertically) { HIcon(HK.comment, size = 16.dp, color = sub()); Spacer(Modifier.width(5.dp)); HText("${q.comments}", 13f, FontWeight.SemiBold, sub()) }
            }
        }
    }
}

// ───────── sematan situs populer (YouTube, Instagram, TikTok, Vimeo, Spotify, SoundCloud) ─────────
class FrameSpec(val src: String, val ratio: Float?, val h: Int?, val host: String)
fun embedOf(url: String): FrameSpec? {
    val u = linkUri(url) ?: return null
    val h = (u.host ?: "").lowercase().replace(Regex("^(www|m|mobile|music)\\."), ""); val seg = (u.path ?: "").split('/').filter { it.isNotEmpty() }
    fun ok(x: String?) = x != null && Regex("^[\\w-]{5,40}$").matches(x)
    val ytb = "https://www.youtube.com/embed/"
    if (h == "youtube.com") {
        val v = u.getQueryParameter("v")
    }
    if (h == "vimeo.com" && Regex("^\\d{5,12}$").matches(seg.getOrNull(0) ?: "")) return FrameSpec("https://player.vimeo.com/video/${seg[0]}", 16f / 9, null, "Vimeo")
    if (h == "open.spotify.com") {
        val j = if (seg.getOrNull(0)?.startsWith("intl-") == true) 1 else 0; val t = seg.getOrNull(j); val id = seg.getOrNull(j + 1)
        if (t in listOf("track", "album", "playlist", "episode", "show", "artist") && ok(id)) return FrameSpec("https://open.spotify.com/embed/$t/$id", null, if (t == "track" || t == "episode") 152 else 352, "Spotify")
    }
    if (h == "soundcloud.com" && seg.size >= 2) return FrameSpec("https://w.soundcloud.com/player/?url=${Uri.encode("https://soundcloud.com" + u.path)}&color=%236d4aff&visual=false", null, 166, "SoundCloud")
    return null
}

/** Situs sosial yang medianya diambil server (og:video / sematan resmi) dan tampil sebagai pemutar atau kartu. */
fun socialHost(url: String): Boolean {
    val h = (linkUri(url)?.host ?: "").lowercase()
    return listOf("instagram.com", "tiktok.com", "facebook.com", "fb.watch", "threads.net", "threads.com", "x.com", "twitter.com", "t.co").any { h == it || h.endsWith(".$it") }
}
/** Tautan media pertama di teks (foto/video/audio langsung atau sematan situs): disembunyikan karena medianya tampil langsung. */
fun mediaRef(text: String, images: Boolean = true): QuoteRef? {
    for (m in linkRe.findAll(text)) {
        val raw = trimLink(m.value); if (raw.isEmpty() || raw.startsWith("@")) continue
        val u = linkUri(raw)?.toString() ?: continue
        val k = kindOfUrl(u); if (k == UrlKind.Image && !images) return null
        return if (k != UrlKind.Page || embedOf(u) != null || socialHost(u)) QuoteRef(0, m.range.first, raw.length) else null
    }
    return null
}
/** Bagian teks yang disembunyikan: URL kutipan post Hulhup, atau URL media yang tampil langsung. */

@SuppressLint("SetJavaScriptEnabled")
@Composable private fun FrameEmbed(e: FrameSpec, url: String) {
    val holder = remember { arrayOfNulls<WebView>(1) }
    DisposableEffect(Unit) { onDispose { holder[0]?.let { try { it.stopLoading(); it.loadUrl("about:blank"); it.destroy() } catch (_: Exception) {} }; holder[0] = null } }
    val yt = if (e.host == "YouTube") Regex("/embed/([\\w-]+)").find(e.src)?.groupValues?.get(1) else null
    var go by remember { mutableStateOf(yt == null) }
    val shape = RoundedCornerShape(20.dp)
    val base = Modifier.embedPad().fillMaxWidth().let { if (yt != null && go) it.background(Color.Black, shape) else it.clip(shape).background(soft()) }
    val sized = if (e.ratio != null) base.aspectRatio(e.ratio) else base.height(e.h!!.dp)
    val html = remember(e.src) { "<!doctype html><html><head><meta name=viewport content=\"width=device-width,initial-scale=1\"><style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}iframe{border:0;width:100%;height:100%}</style></head><body><iframe src=\"${e.src}\" allow=\"autoplay; encrypted-media; fullscreen; picture-in-picture\" allowfullscreen referrerpolicy=\"strict-origin-when-cross-origin\"></iframe></body></html>" }
    Box(sized) {
        if (!go && yt != null) {
            coil.compose.AsyncImage(model = "https://i.ytimg.com/vi/$yt/hqdefault.jpg", contentDescription = null, modifier = Modifier.fillMaxSize().background(Color.Black), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            Tap(Modifier.fillMaxSize(), .99f, onTap = { go = true }) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Box(Modifier.size(64.dp).background(Color.Black.copy(alpha = .62f), CircleShape), contentAlignment = Alignment.Center) { Icon(Wi.play_arrow_rounded, null, Modifier.size(38.dp), tint = Color.White) } }
            }
            HText(Store.t("ext_note").replace("{h}", e.host), 11.5f, color = Color.White.copy(alpha = .8f), align = TextAlign.Center, modifier = Modifier.align(Alignment.BottomCenter).padding(10.dp))
        }
        if (go) AndroidView(modifier = Modifier.fillMaxSize(), factory = { ctx ->
            WebView(ctx).apply {
                holder[0] = this
                settings.javaScriptEnabled = true; settings.domStorageEnabled = true; settings.mediaPlaybackRequiresUserGesture = true
                settings.javaScriptCanOpenWindowsAutomatically = false; settings.setSupportMultipleWindows(false)
                isVerticalScrollBarEnabled = false; isHorizontalScrollBarEnabled = false; overScrollMode = android.view.View.OVER_SCROLL_NEVER
                setBackgroundColor(if (yt != null) android.graphics.Color.BLACK else 0)
                setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
                webChromeClient = WebChromeClient()
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                        if (!r.isForMainFrame) return false
                        val s = r.url.toString(); if (s.startsWith("about:") || (yt != null && s.startsWith(e.src.substringBefore("?")))) return false
                        openLink(url); return true
                    }
                }
                if (yt != null) loadUrl(e.src, mapOf("Referer" to "https://hulhup.my.id/")) else loadDataWithBaseURL("https://hulhup.my.id", html, "text/html", "utf-8", null)
            }
        })
    }
}

/** Cadangan bila pratinjau situs sosial tidak bisa diambil: kartu kecil yang membuka tautan aslinya. */
@Composable private fun OpenCard(url: String, host: String) {
    val shape = RoundedCornerShape(20.dp)
    Tap(Modifier.embedPad(), .99f, onTap = { openLink(url) }) {
        Row(Modifier.fillMaxWidth().clip(shape).border(1.dp, ink().copy(alpha = .1f), shape).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Wi.open_in_new_rounded, null, Modifier.size(20.dp), tint = sub()); Spacer(Modifier.width(10.dp)); HText(host, 14.5f, FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Tamu: media, tautan, audio, voting, dan bagian terkunci ditutup; hanya teks yang terbaca. Ketuk membawa ke masuk/daftar. */
@Composable fun GuestCover(a: A, text: String) {
    if (Store.me != null) return
    val has = a.media.isNotEmpty() || a.files.isNotEmpty() || a.url.isNotEmpty() || a.poll != null || a.hidden.isNotEmpty() || a.kind == "image" || a.kind == "video" || Regex("https?://|www\\.", RegexOption.IGNORE_CASE).containsMatchIn(text)
    if (!has) return
    Tap(Modifier.embedPad(), .98f, onTap = { go("/login") }) {
        val dash = ink().copy(alpha = .22f)
        Row(Modifier.fillMaxWidth().background(soft(), RoundedCornerShape(20.dp)).drawBehind {
            val w = 1.dp.toPx()
            drawRoundRect(dash, topLeft = androidx.compose.ui.geometry.Offset(w / 2, w / 2), size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w), cornerRadius = androidx.compose.ui.geometry.CornerRadius(20.dp.toPx()), style = androidx.compose.ui.graphics.drawscope.Stroke(width = w, pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
        }.padding(14.dp, 16.dp), verticalAlignment = Alignment.CenterVertically) {
            // Logo Hulhup keabu-abuan (sama dengan web); gembok hanya untuk bagian terjadwal.
            androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(app.misyi.hulhup.R.drawable.hulhup_large), null, Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).alpha(.8f), colorFilter = androidx.compose.ui.graphics.ColorFilter.colorMatrix(androidx.compose.ui.graphics.ColorMatrix().apply { setToSaturation(0f) }))
            Spacer(Modifier.width(12.dp))
            Column { HText(Store.t("guest_title"), 14.5f, FontWeight.ExtraBold); HText(Store.t("guest_sub"), 13f, color = sub()) }
        }
    }
}

/** Bingkai awal video: disimpan di memori dan diambil paling banyak 2 sekaligus, supaya menggulir tidak tersendat. */
object FrameCache {
    val m = object : android.util.LruCache<String, android.graphics.Bitmap>(24 * 1024 * 1024) { override fun sizeOf(k: String, v: android.graphics.Bitmap) = v.byteCount }
    val sem = kotlinx.coroutines.sync.Semaphore(2)
}

/** Di dalam kartu kutipan, media tidak diberi ruang kanan tambahan (itu yang membuatnya keluar dari bingkai). */
val LocalQuoted = androidx.compose.runtime.compositionLocalOf { false }
@Composable fun Modifier.embedPad(): Modifier = this.padding(top = 6.dp, end = if (LocalStrip.current) 0.dp else if (LocalQuoted.current) 10.dp else 8.dp)

val LocalStrip = androidx.compose.runtime.compositionLocalOf { false }
