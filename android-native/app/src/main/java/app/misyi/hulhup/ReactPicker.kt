package app.misyi.hulhup

import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp

private val QUICK = listOf("❤️", "😂", "👍", "😮", "😢", "🙏")

/** Popup aksi pesan: baris reaksi cepat; ditarik ke atas (atau tombol +) membuka semua emoji perangkat. */
@Composable fun ReactBar(cur: String, pick: (String) -> Unit, actions: @Composable () -> Unit) {
    var all by remember { mutableStateOf(false) }
    var tab by remember { mutableIntStateOf(0) }
    Column(Modifier.fillMaxWidth().pointerInput(all) {
        if (all) return@pointerInput
        var up = 0f
        detectVerticalDragGestures(onDragStart = { up = 0f }) { ch, dy -> ch.consume(); up -= dy; if (up > 30.dp.toPx()) all = true }
    }) {
        Row(Modifier.fillMaxWidth().padding(bottom = 12.dp).background(soft(), RoundedCornerShape(30.dp)).border(1.dp, ink().copy(alpha = .07f), RoundedCornerShape(30.dp)).padding(5.dp), verticalAlignment = Alignment.CenterVertically) {
            for (e in QUICK) Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Cell(e, e == cur, pick) }
            Tap(onTap = { all = !all }) { Box(Modifier.size(38.dp).background(bgOf(), CircleShape), contentAlignment = Alignment.Center) { Icon(if (all) Wi.close_rounded else Wi.add_rounded, Store.t("chat_react_more"), Modifier.size(22.dp), tint = ink()) } }
        }
        if (!all) actions()
        else {
            // hanya emoji yang bisa digambar font HP ini
            val list = remember(tab) { val p = Paint(); EMOJI[tab].second.split(' ').filter { p.hasGlyph(it) } }
            Row(Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
                EMOJI.forEachIndexed { i, g ->
                    Tap(Modifier.weight(1f), onTap = { tab = i }) {
                        Box(Modifier.fillMaxWidth().height(36.dp).background(if (i == tab) soft() else Color.Transparent, RoundedCornerShape(18.dp)), contentAlignment = Alignment.Center) { HText(g.first, 18f, modifier = Modifier.alpha(if (i == tab) 1f else .55f)) }
                    }
                }
            }
            val h = (LocalConfiguration.current.screenHeightDp * .42f).dp
            key(tab) {
                LazyVerticalGrid(GridCells.Adaptive(46.dp), Modifier.fillMaxWidth().height(h)) {
                    items(list) { e -> Box(Modifier.height(50.dp), contentAlignment = Alignment.Center) { Cell(e, e == cur, pick) } }
                }
            }
        }
    }
}

@Composable private fun Cell(e: String, on: Boolean, pick: (String) -> Unit) {
    Tap(scale = .8f, onTap = { pick(e) }) {
        Box(Modifier.size(42.dp).background(if (on) Brand.copy(alpha = .24f) else Color.Transparent, CircleShape), contentAlignment = Alignment.Center) { HText(e, 26f) }
    }
}
