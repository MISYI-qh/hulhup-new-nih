'use client';
import { useEffect, useState } from 'react';
import { store, Api } from '@/lib/store';
import { API } from '@/lib/api';
import { toast } from './ui';
import { flushPlays } from './jeyp';

/** Daftarkan service worker dan tawarkan "pasang ke layar utama" sekali (bisa ditutup). */
export function Pwa() {
  const [ev, setEv] = useState<any>(null); const [ios, setIos] = useState(false); const [show, setShow] = useState(false);
  // status online: hanya selama Hulhup benar-benar terbuka di layar
  useEffect(() => {
    const beat = (away = false) => { if (Api.token && navigator.onLine) fetch(API + '/chats/ping', { method: 'POST', keepalive: true, headers: Api.headers('application/json'), body: JSON.stringify(away ? { away: true } : {}) }).catch(() => {}); };
    const vis = () => beat(document.visibilityState !== 'visible'); const bye = () => beat(true);
    if (document.visibilityState === 'visible') beat();
    const t = setInterval(() => { if (document.visibilityState === 'visible') beat(); }, 20000);
    document.addEventListener('visibilitychange', vis); addEventListener('pagehide', bye);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); removeEventListener('pagehide', bye); };
  }, []);
  useEffect(() => {
    let shown = false;
    const hit = () => { if (!shown) { shown = true; toast(store.t('offline_cache')); } };
    const on = () => { shown = false; flushPlays(); };
    addEventListener('hh:cache', hit); addEventListener('online', on); flushPlays();
    // hangatkan cache halaman utama agar terbuka tanpa jaringan
    const warm = setTimeout(() => { if (navigator.onLine) for (const u of ['/', '/jeyp', '/me', '/me/saved', '/me/sorot', '/offline', '/notifications', '/chat', '/sent', '/calls']) fetch(u, { headers: { 'x-hh-warm': '1' } }).catch(() => {}); }, 6000);
    return () => { removeEventListener('hh:cache', hit); removeEventListener('online', on); clearTimeout(warm); };
  }, []);
  useEffect(() => {
    try { if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {}); } catch {}
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
    let dismissed = false; try { dismissed = !!localStorage.getItem('hh_pwa_no'); } catch {}
    if (standalone || dismissed) return;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent); setIos(isIos);
    const h = (e: Event) => { e.preventDefault(); setEv(e); setTimeout(() => setShow(true), 8000); };
    window.addEventListener('beforeinstallprompt', h);
    if (isIos) { const t = setTimeout(() => setShow(true), 12000); return () => { clearTimeout(t); window.removeEventListener('beforeinstallprompt', h); }; }
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (!show || (!ev && !ios)) return null;
  const id = !navigator.language.startsWith('en');
  const close = () => { setShow(false); try { localStorage.setItem('hh_pwa_no', '1'); } catch {} };
  return <div role="dialog" style={{ position: 'fixed', left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom))', zIndex: 60, maxWidth: 460, margin: '0 auto', background: '#111', color: '#fff', borderRadius: 18, padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 12, boxShadow: '0 10px 30px rgba(0,0,0,.28)' }}>
    <img src="/icons/Icon-192.png" alt="" width={40} height={40} style={{ borderRadius: 10 }} />
    <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.35 }}><b>{id ? 'Pasang Hulhup' : 'Install Hulhup'}</b><br />{ev ? (id ? 'Buka cepat dari layar utama, tanpa toko aplikasi.' : 'Open fast from your home screen, no app store.') : (id ? 'Ketuk Bagikan lalu "Tambah ke Layar Utama".' : 'Tap Share, then "Add to Home Screen".')}</div>
    {ev && <button onClick={async () => { try { ev.prompt(); await ev.userChoice; } catch {} close(); }} style={{ background: '#fff', color: '#111', border: 0, borderRadius: 999, padding: '8px 14px', fontWeight: 800 }}>{id ? 'Pasang' : 'Install'}</button>}
    <button onClick={close} aria-label="Tutup" style={{ background: 'none', border: 0, color: '#aaa', fontSize: 20, padding: 4 }}>×</button>
  </div>;
}
