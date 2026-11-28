package app.misyi.manager

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.platform.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val Brand = Color(0xFF5B47F5)

class MainActivity : ComponentActivity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        AutoWorker.schedule(this)
        setContent { MaterialTheme(colorScheme = lightColorScheme(primary = Brand)) { Screen() } }
    }
}

@Composable private fun Screen() {
    val c = androidx.compose.ui.platform.LocalContext.current; val sc = rememberCoroutineScope()
    var have by remember { mutableIntStateOf(Updater.installedBuild(c)) }
    var last by remember { mutableStateOf<Int?>(null) }
    var busy by remember { mutableStateOf(false) }; var p by remember { mutableFloatStateOf(0f) }; var err by remember { mutableStateOf(false) }
    var auto by remember { mutableStateOf(Prefs.get(c, "auto", "1") == "1") }
    var canInst by remember { mutableStateOf(Updater.canInstall(c)) }
    suspend fun refresh() { have = Updater.installedBuild(c); canInst = Updater.canInstall(c); last = withContext(Dispatchers.IO) { Updater.latestBuild() } }
    LaunchedEffect(Unit) { refresh() }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) { val o = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) sc.launch { busy = false; refresh() } }; owner.lifecycle.addObserver(o); onDispose { owner.lifecycle.removeObserver(o) } }

    val up = last != null && have >= 0 && last!! > have
    val label = when { have < 0 -> "Pasang Hulhup"; up -> "Perbarui Hulhup"; else -> "Buka Hulhup" }
    Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(56.dp))
        Box(Modifier.size(84.dp).clip(RoundedCornerShape(26.dp)).background(Brand), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.SystemUpdate, null, tint = Color.White, modifier = Modifier.size(44.dp)) }
        Spacer(Modifier.height(18.dp)); Text("Misyi App Manager", fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
        Text("Pasang dan perbarui aplikasi Misyi dengan aman", fontSize = 14.sp, color = Color.Gray)
        Spacer(Modifier.height(36.dp))
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color(0xFFF3F3F6)).padding(20.dp)) {
            Text("Hulhup", fontSize = 18.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(4.dp))
            Text(when { have < 0 -> "Belum terpasang"; up -> "Versi $have → $last tersedia"; last == null -> "Versi $have"; else -> "Versi $have · terbaru" }, fontSize = 14.sp, color = Color.Gray)
            if (busy) { Spacer(Modifier.height(14.dp)); LinearProgressIndicator(progress = { p }, Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(8.dp)), color = Brand) }
            if (err) { Spacer(Modifier.height(10.dp)); Text("Gagal. Periksa koneksi lalu coba lagi.", fontSize = 13.sp, color = Color(0xFFD33A5A)) }
            Spacer(Modifier.height(16.dp))
            Button(onClick = {
                if (have >= 0 && !up) { c.packageManager.getLaunchIntentForPackage(Updater.PKG)?.let { c.startActivity(it) }; return@Button }
                if (!canInst) { c.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${c.packageName}"))); return@Button }
                busy = true; err = false; p = 0f
                sc.launch { try { val f = withContext(Dispatchers.IO) { Updater.download(c) { p = it } }; Updater.install(c, f, silent = have >= 0) } catch (_: Exception) { err = true; busy = false } }
            }, enabled = !busy, modifier = Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(16.dp), colors = ButtonDefaults.buttonColors(containerColor = Brand)) {
                Text(if (!canInst && (have < 0 || up)) "Izinkan pemasangan" else label, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.height(16.dp))
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color(0xFFF3F3F6)).padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text("Perbarui otomatis", fontWeight = FontWeight.Bold); Text("Cek tiap beberapa jam, pasang tanpa perlu dibuka", fontSize = 12.5.sp, color = Color.Gray) }
            Switch(auto, { auto = it; Prefs.set(c, "auto", if (it) "1" else "0") }, colors = SwitchDefaults.colors(checkedTrackColor = Brand))
        }
    }
}
