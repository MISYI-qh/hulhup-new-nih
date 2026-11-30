package app.misyi.hulhup

import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Logo Phipop apa adanya (tidak diwarnai ulang). */
@Composable fun PhipopLogo(size: androidx.compose.ui.unit.Dp) {
    Image(painterResource(R.drawable.phipop_logo), null, Modifier.size(size).clip(CircleShape).background(bgOf()))
}

private fun JSONObject.lng(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k)
fun fmtH(d: Double): String { val r = Math.round(d * 10) / 10.0; val t = if (r % 1.0 == 0.0) r.toLong().toString() else r.toString(); return if (Store.lang == "id") t.replace('.', ',') else t }

@Composable fun PField(v: String, on: (String) -> Unit, ph: String, modifier: Modifier = Modifier, min: Int = 1, max: Int = 1, caps: KeyboardCapitalization = KeyboardCapitalization.Sentences, enabled: Boolean = true) {
    Box(modifier.fillMaxWidth().background(soft(), RoundedCornerShape(20.dp)).padding(16.dp, 13.dp)) {
        if (v.isEmpty()) HText(ph, 15.5f, color = sub())
        BasicTextField(v, { if (enabled) on(it) }, Modifier.fillMaxWidth(), textStyle = TextStyle(fontSize = 15.5.sp, lineHeight = 22.sp, color = ink(), fontFamily = Outfit), cursorBrush = SolidColor(ink()), minLines = min, maxLines = max, singleLine = max == 1,
            keyboardOptions = KeyboardOptions(capitalization = caps))
    }
}
