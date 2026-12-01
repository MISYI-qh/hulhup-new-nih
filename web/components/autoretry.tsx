'use client';
import { useEffect, useState } from 'react';

/** Pulihkan otomatis tanpa tombol: bersihkan cache lama lalu coba lagi beberapa kali (jeda makin lama). Tombol hanya muncul bila semua percobaan gagal. */
export function useAutoRetry(error: Error | undefined, retry: () => void) {
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let n = 0; try { n = Number(sessionStorage.getItem('hh_try') || 0); } catch {}
    if (n >= 4) { setGaveUp(true); return; }
    try { sessionStorage.setItem('hh_try', String(n + 1)); } catch {}
    let dead = false;
    (async () => {
      try { const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } catch {}
      try { const rs = await navigator.serviceWorker?.getRegistrations(); await Promise.all((rs ?? []).map((r) => r.unregister())); } catch {}
      await new Promise((r) => setTimeout(r, 700 + n * 900));
      if (!dead) retry();
    })();
    return () => { dead = true; };
  }, [error]);
  useEffect(() => { const t = setTimeout(() => { try { sessionStorage.removeItem('hh_try'); } catch {} }, 20000); return () => clearTimeout(t); }, []);
  return gaveUp;
}
export const Spin = () => <div style={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}><div style={{ width: 30, height: 30, borderRadius: '50%', border: '3px solid rgba(128,128,128,.25)', borderTopColor: '#555', animation: 'hhspin .8s linear infinite' }} /><style>{'@keyframes hhspin{to{transform:rotate(360deg)}}'}</style></div>;
