package app.misyi.hulhup

import org.json.JSONArray
import org.json.JSONObject

/** Aturan offline (sama dengan web/lib/offlinegate.ts): hanya post yang DISIMPAN akun ini yang boleh ada. */
object Gate {
    private fun isPost(o: Any?) = o is JSONObject && o.opt("id") is Number && o.opt("owner") is String && o.has("in_hups")

    fun strip(j: JSONObject, keep: (Int, JSONObject?) -> Boolean): JSONObject = walk(j, keep) as JSONObject

    private fun walk(v: Any?, keep: (Int, JSONObject?) -> Boolean): Any? = when {
        v is JSONArray -> JSONArray().also { out -> for (i in 0 until v.length()) { val x = v.opt(i); if (!isPost(x) || keep((x as JSONObject).optInt("id"), x)) out.put(walk(x, keep)) } }
        v is JSONObject -> JSONObject().also { out ->
            for (k in v.keys()) { val x = v.opt(k); out.put(k, if (isPost(x) && !keep((x as JSONObject).optInt("id"), x)) JSONObject.NULL else walk(x, keep)) }
            // notifikasi: cuplikan teks post yang tidak disimpan ikut dibuang
            if (out.opt("audio") is Number && !keep(out.optInt("audio"), null)) { if (out.has("descr")) out.put("descr", ""); if (out.has("desc")) out.put("desc", "") }
        }
        else -> v
    }

    private fun arr(l: List<JSONObject>) = JSONArray().also { a -> l.forEach { a.put(it) } }

    /** Data untuk path ini saat offline: hasil saringan cache, atau daftar simpanan. null = tidak tersedia. */
    fun offline(path: String, cached: JSONObject?, saved: List<JSONObject>): JSONObject? {
        val ids = saved.map { it.optInt("id") }.toSet()
        val keep = { id: Int, _: JSONObject? -> id in ids }
        val one = Regex("^/posts/(\\d+)(/[a-z]+)?").find(path)
        if (one != null) {
            val id = one.groupValues[1].toIntOrNull() ?: return null
            val p = saved.firstOrNull { it.optInt("id") == id } ?: return null
            if (cached != null) return strip(cached, keep)
            val text = p.str("text").ifEmpty { p.str("desc") }
            return when (one.groupValues[2]) { "/comments" -> JSONObject().put("items", JSONArray()); "" -> JSONObject().put("post", p).put("text", text); else -> JSONObject().put("text", text) }
        }
        if (path.startsWith("/hups")) return JSONObject().put("items", arr(saved.filter { it.optBoolean("in_hups") })).put("pins", JSONArray()).put("next", 0)
        if (path == "/me/saved") return JSONObject().put("audios", arr(saved))
        val j = strip(cached ?: return null, keep)
        val u = Regex("^/users/([a-z0-9_]+)$").find(path)?.groupValues?.get(1)
        val a = j.optJSONArray("audios")
        if (u != null && a != null) {
            val have = a.objects().map { it.optInt("id") }.toSet()
            j.put("audios", arr((a.objects() + saved.filter { it.str("owner") == u && it.optInt("id") !in have }).sortedByDescending { it.optInt("id") }))
        }
        if (Regex("^/jeyp(\\?|$)").containsMatchIn(path)) j.optJSONArray("items")?.let { l -> j.put("items", arr(l.objects().filter { JeypOff.pinned(it.optInt("id")) })) }
        return j
    }
}

/** Pesan saat permintaan gagal karena jaringan: sesuai yang sedang dilakukan. Sama dengan web/lib/neterr.ts. */
object NetErr {
    private val act = listOf(
        Triple("^FILE|^GET .*(/file|/media/)", "Media ini belum tersimpan", "This media is not saved"),
        Triple("^\\w+ /(login|auth)", "Belum bisa masuk", "Cannot sign in yet"),
        Triple("^\\w+ /register|^\\w+ /.*otp", "Belum bisa daftar", "Cannot sign up yet"),
        Triple("/like\\b", "Suka belum terkirim", "Your like was not sent"),
        Triple("/save\\b", "Belum bisa menyimpan atau batal simpan", "Cannot save or unsave yet"),
        Triple("/vote\\b", "Pilihan voting belum terkirim", "Your vote was not sent"),
        Triple("^DELETE .*/follow|^DELETE /me/followers", "Belum bisa berhenti mengikuti", "Cannot unfollow yet"),
        Triple("/follow\\b", "Belum bisa mengikuti", "Cannot follow yet"),
        Triple("^(POST|PATCH) .*comments", "Komentar belum terkirim", "Your comment was not sent"),
        Triple("/block\\b", "Blokir belum tersimpan", "Block was not saved"),
        Triple("/reports?\\b", "Laporan belum terkirim", "Your report was not sent"),
        Triple("/(calls|call)\\b", "Telepon butuh internet", "Calls need internet"),
        Triple("^DELETE", "Belum terhapus", "Not deleted yet"),
        Triple("^POST /(posts|audios|jeyp)(\\?|$)", "Postingan belum terkirim", "Your post was not sent"),
        Triple("^GET /search", "Pencarian butuh internet", "Search needs internet"),
        Triple("^GET ", "Halaman ini belum tersimpan di perangkat", "This page is not saved on this device"),
        Triple("^(PATCH|PUT) |^POST /me/", "Perubahan belum tersimpan", "Your change was not saved"),
    ).map { Triple(Regex(it.first), it.second, it.third) }

    fun msg(op: String, offline: Boolean, en: Boolean): String {
        val a = act.firstOrNull { it.first.containsMatchIn(op) }
        val what = if (a == null) (if (en) "That did not go through" else "Belum bisa diproses") else if (en) a.third else a.second
        val why = if (offline) (if (en) "you are offline" else "kamu lagi offline") else if (en) "the connection to Hulhup dropped, try again" else "koneksi ke Hulhup terputus, coba lagi"
        return "$what: $why."
    }
}
