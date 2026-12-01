// Service worker Hulhup: file statis cepat dari cache, halaman selalu coba jaringan dulu. API dan audio tidak pernah di-cache di sini.
const V = 'hh-static-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
  await self.clients.claim();
})()));
const OFF = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hulhup</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;font-family:system-ui,sans-serif;text-align:center;color:#111"><div><p style="font-weight:700;font-size:18px">Kamu sedang offline</p><p style="color:#777">Sambungkan internet, Hulhup akan terbuka lagi sendiri.</p></div><script>addEventListener("online",()=>location.reload())</script>';
self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin) return;
  if (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/fonts/') || u.pathname.startsWith('/icons/')) {
    e.respondWith(caches.open(V).then(async (c) => { const h = await c.match(r); if (h) return h; const n = await fetch(r); if (n.ok) c.put(r, n.clone()); return n; }));
    return;
  }
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).catch(() => new Response(OFF, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
  }
});
