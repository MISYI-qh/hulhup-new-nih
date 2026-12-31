// Service worker Hulhup: file statis dari cache; halaman jaringan dulu lalu cadangan cache (agar terbuka offline); gambar stale-while-revalidate. API dan audio tidak di-cache di sini.
const V = 'hh-static-v2', P = 'hh-pages-v2', I = 'hh-img-v2', KEEP = [V, P, I];
const trim = async (c, n) => { const ks = await c.keys(); for (let i = 0; i < ks.length - n; i++) await c.delete(ks[i]); };
// Halaman yang dihangatkan juga butuh file JS/CSS-nya supaya benar-benar bisa dibuka offline.
const assets = async (res) => {
  const c = await caches.open(V);
  for (const p of new Set((await res.text()).match(/\/_next\/static\/[^"'\\\s)]+/g) || [])) {
    try { if (!(await c.match(p))) { const a = await fetch(p); if (a.ok) await c.put(p, a); } } catch {}
  }
};
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));
const OFF = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hulhup</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;font-family:system-ui,sans-serif;text-align:center;color:#111"><div><p style="font-weight:700;font-size:18px">Kamu sedang offline</p><p style="color:#777">Sambungkan internet, Hulhup akan terbuka lagi sendiri.</p></div><script>addEventListener("online",()=>location.reload())</script>';
self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (r.destination === 'image' && !r.headers.has('range')) {
    e.respondWith(caches.open(I).then(async (c) => {
      const h = await c.match(r);
      const n = fetch(r).then((x) => { if (x && (x.ok || x.type === 'opaque')) { c.put(r, x.clone()); trim(c, 150); } return x; }).catch(() => null);
      return h || (await n) || Response.error();
    }));
    return;
  }
  if (u.origin !== location.origin || u.pathname.startsWith('/__/')) return; // halaman masuk Google tidak boleh disentuh cache
  if (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/fonts/') || u.pathname.startsWith('/icons/')) {
    e.respondWith(caches.open(V).then(async (c) => { const h = await c.match(r); if (h) return h; const n = await fetch(r); if (n.ok) c.put(r, n.clone()); return n; }));
    return;
  }
  if (r.mode === 'navigate' || r.headers.get('x-hh-warm')) {
    e.respondWith((async () => {
      const c = await caches.open(P);
      try {
        const n = await fetch(r);
        // halaman post hanya disalin untuk post yang disimpan (permintaan 'warm' dari aplikasi)
        if (n.ok && !n.redirected && (!u.pathname.startsWith('/p/') || r.headers.get('x-hh-warm'))) {
          c.put(r, n.clone()); trim(c, 100);
          if (r.headers.get('x-hh-warm')) e.waitUntil(assets(n.clone()));
        }
        return n;
      } catch {
        const h = (await c.match(r, { ignoreVary: true })) || (await c.match(u.pathname, { ignoreVary: true })) || (await c.match('/offline', { ignoreVary: true }));
        if (h) return h;
        const first = '/' + u.pathname.split('/')[1];
        if (first !== '/p') for (const k of await c.keys()) if (new URL(k.url).pathname.startsWith(first) && first.length > 1) return c.match(k, { ignoreVary: true });
        return (await c.match('/', { ignoreVary: true })) || new Response(OFF, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
    })());
  }
});

// Notifikasi dorong. Kalau halaman pesan sedang terbuka di depan, pesan baru tidak perlu ditampilkan lagi.
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (d.type === 'dm' && open.some((c) => c.focused && new URL(c.url).pathname.startsWith('/chat'))) return;
    await self.registration.showNotification(d.title || 'Hulhup', { body: d.body || '', icon: '/icons/Icon-192.png', badge: '/icons/Icon-192.png', tag: 'hh-' + (d.type || 'x'), renotify: true, data: { path: d.path || '/' }, requireInteraction: d.type === 'call' });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = e.notification.data?.path || '/';
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.length) { const c = open[0]; await c.focus().catch(() => {}); return c.navigate(path).catch(() => {}); }
    return self.clients.openWindow(path);
  })());
});
