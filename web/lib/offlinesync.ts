'use client';
// Siapkan salinan offline selagi online: notifikasi, terkirim, daftar chat + riwayatnya, riwayat telepon, dan kerangka halamannya.
import { Api, Cache, store, A } from './store';
import { enc } from './code';
import { loadKey, pubOf, download } from './chatlib';
import * as H from './chatstore';

const cu = encodeURIComponent;
const list = (x: any): any[] => (Array.isArray(x) ? x : []);
const tried = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);
let last = 0, busy = false;

export async function syncOffline() {
  const me = store.me?.username;
  if (!me || busy || navigator.onLine === false || Date.now() - last < 5 * 60_000) return;
  busy = true; last = Date.now();
  const pages = ['/notifications', '/chat', '/sent', '/calls', '/streak', '/hups', '/me', '/me/saved', `/@${me}`];
  try {
    // peek=1: tidak menandai notifikasi sudah dilihat; disimpan sebagai jawaban /notifications
    const n = await tried(Api.req('GET', '/notifications?peek=1'));
    const nk = Cache.key('/notifications', Api.token);
    if (n && nk) await Cache.put(nk, n);
    const sent = await tried(Api.req('GET', '/me/sent'));
    for (const u of list(sent?.people).slice(0, 20)) { await tried(Api.req('GET', `/me/sent?to=${cu(u.username)}`)); pages.push(`/sent/${u.username}`); }
    // "Simpan" dari perangkat lain ikut diunduh; yang sudah batal disimpan atau dihapus pemiliknya ikut dibuang
    const sv = await tried(Api.req('GET', '/me/saved'));
    if (sv && store.me?.username === me) {
      const srv = list(sv.audios).map((e) => new A(e)), ids = new Set(srv.map((a) => a.id));
      for (const a of srv) { if (!store.isOffline(a.id)) await tried(store.toggleOffline(a)); pages.push(`/p/${enc(a.id)}`); }
      if (srv.length < 200) for (const a of [...store.offline]) if (!ids.has(a.id)) await tried(store.toggleOffline(a));
    }
    await tried(Api.req('GET', `/users/${me}`));
    await tried(Api.req('GET', '/me/liked'));
    await tried(Api.req('GET', '/me/relations'));
    await tried(Api.req('GET', '/me/log'));
    await tried(loadKey());
    await tried(Api.req('GET', '/calls/history'));
    const chats = await tried(Api.req('GET', '/chats'));
    for (const c of list(chats?.items).slice(0, 30)) {
      const u = `${c.username}`; pages.push(`/chat/${u}`);
      await tried(pubOf(u));
      await tried(Api.req('GET', `/users/${u}`)); await tried(Api.req('GET', `/users/${u}/relations`)); pages.push(`/@${u}`);
      // hanya disimpan di perangkat ini (tanpa lapor "sudah disimpan", jadi cadangan server tidak dipangkas)
      const j = await tried(Api.req('GET', `/chats/${cu(u)}/messages`));
      if (!j || store.me?.username !== me) continue;
      const kept = await tried(H.remember(me, u, list(j.items)));
      for (const x of kept ?? []) {
        if (!x.media || x.gone || x.once) continue;
        if (!(await tried(H.getMedia(me, `${x.media}`)))) { const b = await tried(download(`${x.media}`)); if (b) await tried(H.putMedia(me, `${x.media}`, b)); }
      }
    }
    for (const p of pages) await tried(fetch(p, { headers: { 'x-hh-warm': '1' } }));
  } finally { busy = false; }
}
/** Nama dan foto lawan bicara dari daftar chat tersimpan (dipakai saat offline). */
export async function cachedPeer(user: string): Promise<any | undefined> {
  const k = Cache.key('/chats', Api.token);
  return k ? list((await Cache.get(k))?.items).find((x) => x.username === user) : undefined;
}
