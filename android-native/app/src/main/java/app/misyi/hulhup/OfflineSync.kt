package app.misyi.hulhup

import org.json.JSONArray

/** Siapkan salinan offline selagi online: notifikasi, terkirim, daftar chat + riwayatnya, dan riwayat telepon. Sama dengan web/lib/offlinesync.ts. */
object OfflineSync {
    private var last = 0L
    private var busy = false

    private suspend fun <T> tried(f: suspend () -> T): T? = try { f() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { null }

    suspend fun run() {
        val me = Store.me?.username ?: return
        if (busy || System.currentTimeMillis() - last < 5 * 60_000L) return
        busy = true; last = System.currentTimeMillis()
        try {
            // peek=1: tidak menandai notifikasi sudah dilihat; disimpan sebagai jawaban /notifications
            tried { Api.req("GET", "/notifications?peek=1") }?.let { ApiCache.put("/notifications", Api.token, it) }
            val sent = tried { Api.req("GET", "/me/sent") }
            for (u in (sent?.optJSONArray("people") ?: JSONArray()).objects().take(20))
                tried { Api.req("GET", "/me/sent?to=${java.net.URLEncoder.encode(u.str("username"), "UTF-8")}") }
            // "Simpan" dari perangkat lain ikut diunduh; yang sudah batal disimpan atau dihapus pemiliknya ikut dibuang
            tried { Api.req("GET", "/me/saved") }?.optJSONArray("audios")?.let { l ->
                if (Store.me?.username != me) return
                val srv = l.objects().map { A(it) }; val ids = srv.map { it.id }.toSet()
                for (a in srv) if (!Store.isOffline(a.id)) tried { Store.toggleOffline(a) }
                if (srv.size < 200) for (a in Store.offline.toList()) if (a.id !in ids) tried { Store.toggleOffline(a) }
            }
            for (p in listOf("/users/$me", "/me/liked", "/me/relations", "/me/log")) tried { Api.req("GET", p) }
            tried { Chat.loadKey() }
            tried { Api.req("GET", "/calls/history") }
            val chats = tried { Api.req("GET", "/chats") }
            for (c in (chats?.optJSONArray("items") ?: JSONArray()).objects().take(30)) {
                val u = c.str("username")
                tried { Chat.pubOf(u) }
                tried { Api.req("GET", "/users/$u") }; tried { Api.req("GET", "/users/$u/relations") }
                // hanya disimpan di HP ini (tanpa lapor "sudah disimpan", jadi cadangan server tidak dipangkas)
                val j = tried { Api.req("GET", "/chats/${Chat.enc(u)}/messages") } ?: continue
                if (Store.me?.username != me) return
                val kept = tried { ChatStore.remember(me, u, (j.optJSONArray("items") ?: JSONArray()).objects()) } ?: continue
                for (x in kept) {
                    val m = x.str("media")
                    if (m.isEmpty() || x.bool("gone") || x.bool("once")) continue
                    tried { if (ChatStore.getMedia(me, m) == null) Api.bytes("/chats/media/" + Chat.enc(m))?.let { ChatStore.putMedia(me, m, it) } }
                }
            }
        } finally { busy = false }
    }

    /** Nama dan foto lawan bicara dari daftar chat tersimpan (dipakai saat offline). */
    fun cachedPeer(user: String): Peer? = ApiCache.get("/chats", Api.token)?.optJSONArray("items")?.objects()?.firstOrNull { it.str("username") == user }?.let { Peer.of(it) }
}
