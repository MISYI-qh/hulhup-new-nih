'use client';
import { useEffect, useState } from 'react';
import { API } from '@/lib/api';

/** Pita kecil di atas saat koneksi putus. Tidak memblokir apa pun. Cek lewat fetch ke API (batas 3 detik, ditunda agar tidak berulang), bukan halaman penuh. */
export function ConnBanner() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    let tm = 0, seq = 0;
    const check = () => {
      clearTimeout(tm);
      tm = window.setTimeout(async () => {
        const my = ++seq; const ctl = new AbortController(); const kill = setTimeout(() => ctl.abort(), 3000);
        try { await fetch(`${API}/health`, { cache: 'no-store', signal: ctl.signal }); if (my === seq) setOff(false); }
        catch { if (my === seq) setOff(true); }
        finally { clearTimeout(kill); }
      }, 800);
    };
    const goOff = () => { setOff(true); }; const vis = () => { if (document.visibilityState === 'visible' && !navigator.onLine) setOff(true); };
    addEventListener('offline', goOff); addEventListener('online', check); document.addEventListener('visibilitychange', vis);
    if (!navigator.onLine) setOff(true);
    return () => { clearTimeout(tm); removeEventListener('offline', goOff); removeEventListener('online', check); document.removeEventListener('visibilitychange', vis); };
  }, []);
  if (!off) return null;
  return <div role="status" style={{ position: 'fixed', top: 'env(safe-area-inset-top)', left: 0, right: 0, zIndex: 80, textAlign: 'center', fontSize: 12.5, fontWeight: 700, padding: '5px 12px', background: 'var(--ink)', color: 'var(--bg)', pointerEvents: 'none' }}>Tidak ada koneksi</div>;
}
