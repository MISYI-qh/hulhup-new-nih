'use client';
import { useEffect, useRef, useState } from 'react';
import { API } from '@/lib/api';
import { GisOverlay } from '@/components/gis';
import { googleRedirectResult, gErr } from '@/lib/google';

const K = 'g_app';
/** Halaman perantara untuk login Google dari aplikasi Android: dibuka di tab browser bawaan Android (Google melarang login di WebView). Hasilnya dikembalikan ke aplikasi lewat kode sekali pakai. */
export default function GoogleApp() {
  const [msg, setMsg] = useState('Menghubungkan ke Google…'); const [back, setBack] = useState(''); const [ready, setReady] = useState(false); const tokRes = useRef<(t: string) => void>(() => {}); const tokErr = useRef<(e: Error) => void>(() => {}); const a = useRef<HTMLAnchorElement>(null); const run = useRef(false);
  useEffect(() => {
    if (run.current) return; run.current = true;
    (async () => {
      const q = new URLSearchParams(location.search); let st = q.get('state') || ''; let intent: 'login' | 'link' = q.get('intent') === 'link' ? 'link' : 'login';
      if (st) { try { sessionStorage.setItem(K, JSON.stringify({ st, intent })); } catch {} }
      else { try { const o = JSON.parse(sessionStorage.getItem(K) || '{}'); st = o.st || ''; intent = o.intent === 'link' ? 'link' : 'login'; } catch {} }
      if (!st) { setMsg('Buka halaman ini dari aplikasi Hulhup.'); return; }
      try {
        let tk = await googleRedirectResult(intent);
        if (!tk) {
          // Popup harus dibuka dari sentuhan pengguna; pengalihan halaman gagal di Chrome HP (status awal hilang).
          setMsg('Ketuk tombol untuk masuk dengan Google.'); setReady(true);
          tk = await new Promise<string>((ok, no) => { tokRes.current = (t) => { setReady(false); setMsg('Menghubungkan ke Google…'); ok(t); }; tokErr.current = no; });
        }
        const r = await fetch(`${API}/auth/google/handoff`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: tk, state: st }) });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j?.code) throw new Error(j?.error || 'google');
        try { sessionStorage.removeItem(K); } catch {}
        const url = `hulhup://google?code=${encodeURIComponent(j.code)}`; setBack(url); setMsg('Berhasil. Kembali ke Hulhup…');
        setTimeout(() => a.current?.click(), 50);
      } catch (e: any) {
        if (e?.message === 'redirect') return;
        console.error('[Hulhup] login Google (aplikasi) gagal:', e);
        setMsg(e?.message === 'cancel' ? 'Dibatalkan. Tutup tab ini lalu coba lagi dari aplikasi.' : (gErr(e) || 'Gagal masuk dengan Google.'));
      }
    })();
  }, []);
  return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
    <div><p style={{ fontWeight: 700, lineHeight: 1.5 }}>{msg}</p>
      {ready ? <div style={{ position: 'relative', width: 260, height: 48, margin: '14px auto 0' }}><button className="tap pbtn" style={{ display: 'inline-flex', width: '100%', height: '100%' }}>Lanjut dengan Google</button><GisOverlay onToken={(t) => tokRes.current(t)} onError={(e) => tokErr.current(e)} /></div> : null}
      {back ? <a ref={a} href={back} className="tap pbtn" style={{ display: 'inline-flex', width: 220, marginTop: 14, textDecoration: 'none' }}>Kembali ke Hulhup</a> : null}</div></div>;
}
