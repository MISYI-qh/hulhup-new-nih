#!/usr/bin/env python3
"""Buat WebIcons.kt dari web/lib/icons.ts dan pakai di semua layar Android, supaya ikon app = ikon web."""
import glob, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'android-native/app/src/main/java/app/misyi/hulhup')
ts = open(os.path.join(ROOT, 'web/lib/icons.ts')).read()
ICONS = json.loads(ts[ts.index('= {') + 2:].rstrip().rstrip(';'))


def circle(cx, cy, r):
    return f'M{cx - r:g},{cy:g}a{r:g},{r:g} 0 1,0 {2 * r:g},0a{r:g},{r:g} 0 1,0 {-2 * r:g},0Z'


NUM = re.compile(r'[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?')


def norm(d):
    """Beri spasi di antara semua angka (termasuk flag busur yang ditulis rapat) supaya parser Android tidak salah baca."""
    out, i, cmd, n = [], 0, '', 0
    while i < len(d):
        c = d[i]
        if c.isalpha():
            cmd, n = c, 0
            out.append(c)
            i += 1
        elif c in ' ,\t\n':
            i += 1
        elif cmd in 'aA' and n % 7 in (3, 4):
            out.append(c)
            n += 1
            i += 1
        else:
            m = NUM.match(d, i)
            out.append(m[0])
            n += 1
            i = m.end()
    return ' '.join(out)


def paths(svg):
    out = []
    for tag, attrs in re.findall(r'<(\w+)([^>]*)>', svg):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))
        out.append(a['d'] if tag == 'path' else circle(float(a['cx']), float(a['cy']), float(a['r'])))
    return out


def snake(n):
    return re.sub(r'(?<=[a-z])(?=[A-Z0-9])|(?<=[0-9])(?=[A-Z])', '_', n).lower()


used = set()
pat = re.compile(r'Icons(?:\.AutoMirrored)?\.(Rounded|Outlined|Filled|Default)\.(\w+)')


# ikon Material yang di web memakai gambar lain
ALIAS = {
    'delete_rounded': 'trash_line', 'delete_forever_rounded': 'trash_line', 'timer_rounded': 'ttl_line', 'timer_outlined': 'ttl_line',
    'reply_rounded': 'reply_line', 'block_rounded': 'block_line', 'broken_image_rounded': 'broken_image_outlined',
    'camera_alt_outlined': 'photo_camera_outlined', 'camera_alt_rounded': 'photo_camera_rounded', 'info_outlined': 'info_outline_rounded',
    'edit_rounded': 'edit_outlined', 'label_outlined': 'label_outline_rounded', 'music_off_rounded': 'volume_off_rounded',
    'person_add_rounded': 'person_add_alt_1_rounded', 'person_add_outlined': 'person_add_alt_1_outlined', 'people_outlined': 'people_alt_outlined',
    'person_rounded': 'person_outline_rounded', 'verified_user_rounded': 'shield_rounded', 'cleaning_services_rounded': 'refresh_rounded',
    'warning_amber_rounded': 'info_outline_rounded',
}


def sub(m):
    name = snake(m[2]) + ('_outlined' if m[1] == 'Outlined' else '_rounded')
    if name in ALIAS:
        name = ALIAS[name]
        if name.endswith('_line'):
            return 'Wi.' + name
    if name not in ICONS and m[1] == 'Outlined':
        name = snake(m[2]) + '_rounded'
    if name not in ICONS:
        return m[0]
    used.add(name)
    return 'Wi.' + name


for f in glob.glob(SRC + '/*.kt'):
    if f.endswith('WebIcons.kt'):
        continue
    s = open(f).read()
    used.update(n for n in re.findall(r'\bWi\.(\w+_(?:rounded|outlined))\b', s))
    t = pat.sub(sub, s)
    if t != s:
        open(f, 'w').write(t)

# ikon garis buatan sendiri (web/components/chatui.tsx)
STROKE = {
    'block': (2.0, [circle(12, 12, 8.5), 'M6,6L18,18']),
    'reply': (2.0, ['M9.5 6.5L4 12l5.5 5.5', 'M4 12h9c4.4 0 7 2.4 7 6.5']),
    'phone': (1.9, ['M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z']),
    'trash': (1.9, ['M4 7h16M10 11v6M14 11v6M6 7l1 12a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 19l1-12M9 7V4.6h6V7']),
    'ttl': (1.9, [circle(12, 13, 7.5), 'M12 9.5V13l2.4 1.6M9.5 3h5']),
}
L = ['package app.misyi.hulhup', '',
     '// DIBUAT OTOMATIS oleh tool/gen_android_icons.py dari web/lib/icons.ts. Jangan diubah manual.', '',
     'import androidx.compose.ui.graphics.Color', 'import androidx.compose.ui.graphics.SolidColor',
     'import androidx.compose.ui.graphics.StrokeCap', 'import androidx.compose.ui.graphics.StrokeJoin',
     'import androidx.compose.ui.graphics.vector.ImageVector', 'import androidx.compose.ui.graphics.vector.PathParser',
     'import androidx.compose.ui.unit.dp', '',
     'private fun wi(name: String, vararg d: String, stroke: Float = 0f, vp: Float = 24f): ImageVector {',
     '    val b = ImageVector.Builder(name, 24.dp, 24.dp, vp, vp)',
     '    for (p in d) {',
     '        val nodes = PathParser().parsePathString(p).toNodes()',
     '        if (stroke > 0f) b.addPath(nodes, stroke = SolidColor(Color.Black), strokeLineWidth = stroke, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)',
     '        else b.addPath(nodes, fill = SolidColor(Color.Black))',
     '    }', '    return b.build()', '}', '', 'object Wi {']
q = lambda x: json.dumps(x).replace('$', '\\$')
for n in sorted(used):
    L.append(f'    val {n} by lazy {{ wi("{n}", {", ".join(q(norm(p)) for p in paths(ICONS[n]))}) }}')
for n, (w, d) in STROKE.items():
    L.append(f'    val {n}_line by lazy {{ wi("{n}_line", {", ".join(q(norm(p)) for p in d)}, stroke = {w}f) }}')
L.append('    val tick1_line by lazy { wi("tick1_line", "M 3.5 9.4 L 6.8 12.6 L 13.6 5.2", stroke = 1.8f, vp = 18f) }')
L.append('    val tick2_line by lazy { wi("tick2_line", "M 1.5 9.4 L 4.8 12.6 L 11.6 5.2", "M 7.4 12.4 L 9 12.6 L 16.2 5.2", stroke = 1.8f, vp = 18f) }')
STROKE_EXTRA = {
    'lock': ['M 7.6 10.5 h 8.8 a 2.6 2.6 0 0 1 2.6 2.6 v 4.3 a 2.6 2.6 0 0 1 -2.6 2.6 h -8.8 a 2.6 2.6 0 0 1 -2.6 -2.6 v -4.3 a 2.6 2.6 0 0 1 2.6 -2.6 z', 'M 8.2 10.5 V 8 a 3.8 3.8 0 0 1 7.6 0 v 2.5'],
}
for n, d in STROKE_EXTRA.items():
    L.append(f'    val {n}_line by lazy {{ wi("{n}_line", {", ".join(q(p) for p in d)}, stroke = 1.9f) }}')
# OnceIc: lingkaran putus-putus (dasharray 3 3 pada r=9, dibuat sebagai busur) + angka 1
import math
arc = []
n = 9
for i in range(n):
    a0, a1 = 2 * math.pi * i / n, 2 * math.pi * (i + 0.5) / n
    arc.append(f'M {12 + 9 * math.cos(a0):.2f} {12 + 9 * math.sin(a0):.2f} A 9 9 0 0 1 {12 + 9 * math.cos(a1):.2f} {12 + 9 * math.sin(a1):.2f}')
L.append(f'    val once_line by lazy {{ wi("once_line", {", ".join(q(p) for p in arc + ["M 10.2 9.6 L 12.4 8 v 8"])}, stroke = 1.9f) }}')
L += ['}', '']
open(SRC + '/WebIcons.kt', 'w').write('\n'.join(L))
print(len(used), 'ikon')
