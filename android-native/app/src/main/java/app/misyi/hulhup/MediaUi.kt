package app.misyi.hulhup

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/** Satu foto terpilih di penulis post: gambar mungil, ukuran, dan tombol hapus. */
@Composable fun PhotoItem(mclip: MediaClip, onClear: () -> Unit) {
    val s = Store
    Row(Modifier.fillMaxWidth().border(1.4.dp, ink().copy(alpha = .5f), RoundedCornerShape(20.dp)).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (mclip.bmp != null) Image(mclip.bmp.asImageBitmap(), null, Modifier.size(64.dp).clip(RoundedCornerShape(14.dp)), contentScale = ContentScale.Crop)
        else Box(Modifier.size(64.dp).background(soft(), RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Videocam, null, Modifier.size(28.dp), tint = ink()) }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            HText(s.t(if (mclip.kind == "image") "media_photo" else "media_video"), 15f, FontWeight.ExtraBold)
            HText((if (mclip.kind == "video") (if (mclip.src > mclip.secs) "${mclip.secs} dtk (dipotong dari ${mclip.src}) · " else "${mclip.secs} dtk · ") else "") + "${mclip.bytes.size / 1024} KB", 12.5f, color = sub())
        }
        IconBtn(Icons.Rounded.Close, color = sub()) { onClear() }
    }
}

/** Pilihan foto di penulis post. [picked] = foto yang sudah dipilih; tombol nonaktif bila jatah minggu ini (dari [slot]) sudah terpakai semua. */
@Composable fun MediaPickRow(prep: Boolean, slot: JSONObject?, picked: Int, onPick: (String) -> Unit) {
    val s = Store
    val pLeft = slot?.optJSONObject("photo")?.optInt("left", 3) ?: 3; val pOpen = pLeft - picked > 0 && !prep
    Column(Modifier.fillMaxWidth()) {
        Tap(Modifier.fillMaxWidth(), .97f, onTap = if (pOpen) ({ onPick("image") }) else null) {
            Row(Modifier.fillMaxWidth().alpha(if (pOpen) 1f else .45f).border(1.4.dp, ink().copy(alpha = .25f), RoundedCornerShape(20.dp)).padding(vertical = 16.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                if (prep) androidx.compose.material3.CircularProgressIndicator(Modifier.size(20.dp), color = ink(), strokeWidth = 2.dp) else Icon(Icons.Rounded.Image, null, Modifier.size(22.dp), tint = ink())
                Spacer(Modifier.width(8.dp)); HText(s.t("media_photo"), 14.5f, FontWeight.ExtraBold)
            }
        }
        Tap(Modifier.fillMaxWidth().padding(top = 10.dp), .97f, onTap = if (pOpen) ({ onPick("cam_image") }) else null) {
            Row(Modifier.fillMaxWidth().alpha(if (pOpen) 1f else .45f).border(1.4.dp, ink().copy(alpha = .25f), RoundedCornerShape(20.dp)).padding(vertical = 14.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.CameraAlt, null, Modifier.size(20.dp), tint = ink()); Spacer(Modifier.width(8.dp)); HText(s.t("media_cam_photo"), 14f, FontWeight.ExtraBold)
            }
        }
        if (slot != null) {
            val pm = if (pLeft > 0) s.t("media_photo_left").replace("{n}", "$pLeft") else s.t("media_photo_none")
            HText(pm + "\n" + s.t("media_note"), 12.5f, color = sub(), modifier = Modifier.padding(start = 6.dp, top = 8.dp), lh = 17f)
        }
    }
}

/** Mengambil berkas foto/video post dengan sesi login lalu menyimpannya di cache; hasilnya (alamat berkas, gagal?) dibaca langsung oleh pemanggil. */
@Composable private fun rememberPostFile(a: A, i: Int, url: String): Pair<String?, Boolean> {
    var file by remember(a.id, i) { mutableStateOf<String?>(null) }
    var failed by remember(a.id, i) { mutableStateOf(false) }
    LaunchedEffect(a.id, i) {
        try {
            val b = Api.bytes(url) ?: run { failed = true; return@LaunchedEffect }
            file = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { val f = java.io.File(Store.app.cacheDir, "pv${a.id}${if (i == 0) "" else "_$i"}.${if (a.fileKind(i) == "video") "mp4" else "img"}"); if (!f.exists() || f.length() != b.size.toLong()) f.writeBytes(b); "file://" + f.absolutePath }
        } catch (_: Exception) { failed = true }
    }
    return file to failed
}

/** Gambar/video ke-[i] sebuah post: berkas diambil dengan sesi login, lalu tampil PERSIS seperti media dari URL. [tag]: boleh menampilkan tanda AI. */
@Composable fun PostMediaFile(a: A, i: Int = 0, tag: Boolean = true) {
    if (a.gone) { Box(Modifier.padding(top = 10.dp, end = 8.dp).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(soft()).padding(18.dp), contentAlignment = Alignment.Center) { HText(Store.t("video_gone"), 14f, FontWeight.SemiBold, color = sub()) }; return }
    val url = a.files.getOrNull(i)?.optString("url") ?: return
    val (f, failed) = rememberPostFile(a, i, url)
    val kind = a.fileKind(i)
    val shape = RoundedCornerShape(20.dp)
    Column { when {
        f != null -> if (kind == "image") PostImage(f, if (i == a.photoIdx.firstOrNull()) a.blur else "") else PostVideo(f)
        else -> Box(Modifier.padding(top = 10.dp, end = 8.dp).fillMaxWidth().aspectRatio(4f / 3f).clip(shape).background(soft()), contentAlignment = Alignment.Center) {
            if (failed) Icon(Icons.Rounded.BrokenImage, null, Modifier.size(30.dp), tint = sub()) else androidx.compose.material3.CircularProgressIndicator(Modifier.size(24.dp), color = ink(), strokeWidth = 2.dp)
        }
    }
    if (tag && a.ai && (kind == "image" || kind == "video")) AiTag(Store.t(if (kind == "video") (if (a.aiKind == "edited") "ai_video_edit" else "ai_video") else if (a.aiKind == "edited") "ai_photo_edit" else "ai_photo")) }
}

/** Satu sel kisi galeri: foto yang sudah diambil tampil sebagai ubin, sisanya penanda muat/gagal. */
@Composable private fun PhotoCell(a: A, i: Int, modifier: Modifier) {
    val (f, failed) = rememberPostFile(a, i, a.files[i].optString("url"))
    if (f != null) PhotoTile(f, if (i == a.photoIdx.firstOrNull()) a.blur else "", modifier)
    else Box(modifier.clip(RoundedCornerShape(14.dp)).background(soft()), contentAlignment = Alignment.Center) {
        if (failed) Icon(Icons.Rounded.BrokenImage, null, Modifier.size(26.dp), tint = sub()) else androidx.compose.material3.CircularProgressIndicator(Modifier.size(22.dp), color = ink(), strokeWidth = 2.dp)
    }
}

/** Foto sebuah post: satu foto tampil seperti biasa, dua atau tiga foto menjadi kisi rapi (maks 3 foto per post). */
@Composable fun PostGallery(a: A, idx: List<Int>) {
    val tag = idx.first() == 0 // deteksi AI hanya untuk berkas pertama
    if (idx.size == 1) { PostMediaFile(a, idx[0], tag); return }
    val gap = 4.dp
    Column {
        Box(Modifier.padding(top = 10.dp, end = 8.dp)) {
            if (idx.size == 2) Row(Modifier.fillMaxWidth().aspectRatio(2f), horizontalArrangement = Arrangement.spacedBy(gap)) {
                PhotoCell(a, idx[0], Modifier.weight(1f).fillMaxHeight()); PhotoCell(a, idx[1], Modifier.weight(1f).fillMaxHeight())
            } else Row(Modifier.fillMaxWidth().aspectRatio(1.5f), horizontalArrangement = Arrangement.spacedBy(gap)) {
                PhotoCell(a, idx[0], Modifier.weight(1f).fillMaxHeight())
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(gap)) {
                    PhotoCell(a, idx[1], Modifier.weight(1f).fillMaxWidth()); PhotoCell(a, idx[2], Modifier.weight(1f).fillMaxWidth())
                }
            }
        }
        if (tag && a.ai) AiTag(Store.t(if (a.aiKind == "edited") "ai_photo_edit" else "ai_photo"))
    }
}

/** Zoom cubit 2 jari + geser + ketuk 2x (ZoomMod) untuk penampil layar penuh. */
fun Modifier.zoomable(): Modifier = composed {
    var sc by remember { mutableStateOf(1f) }; var off by remember { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
    this.pointerInput(Unit) { detectTransformGestures { _, pan, z, _ ->
        sc = (sc * z).coerceIn(1f, 6f); off = if (sc <= 1f) androidx.compose.ui.geometry.Offset.Zero else off + pan * sc } }
        .pointerInput(Unit) { detectTapGestures(onDoubleTap = { if (sc > 1f) { sc = 1f; off = androidx.compose.ui.geometry.Offset.Zero } else sc = 2.5f }) }
        .graphicsLayer { scaleX = sc; scaleY = sc; translationX = off.x; translationY = off.y }
}
