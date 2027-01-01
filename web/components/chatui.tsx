'use client';
// Potongan tampilan Pesan: ikon, centang, gelombang audio, foto terenkripsi, pemilih waktu.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { PBtn, sheet, toast } from './ui';
import { DateTimePick } from './dtpick';
import { useStore } from '@/lib/store';
import { cerr, mediaUrl, mmss, type Body } from '@/lib/chatlib';

type P = { size?: number; color?: string };
const sv = (size: number, color: string, children: React.ReactNode, w = 1.9) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}>{children}</svg>;
export const BlockIc = ({ size = 16, color = 'currentColor' }: P) => sv(size, color, <><circle cx="12" cy="12" r="8.5" /><line x1="6" y1="6" x2="18" y2="18" /></>, 2);
export const ReplyIc = ({ size = 20, color = 'currentColor' }: P) => sv(size, color, <><path d="M9.5 6.5L4 12l5.5 5.5" /><path d="M4 12h9c4.4 0 7 2.4 7 6.5" /></>, 2);
export const PhoneIc = ({ size = 20, color = 'currentColor' }: P) => sv(size, color, <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />);
export const OnceIc = ({ size = 22, color = 'currentColor' }: P) => sv(size, color, <><circle cx="12" cy="12" r="9" strokeDasharray="3 3" /><path d="M10.2 9.6L12.4 8v8" /></>);
export const TrashIc = ({ size = 20, color = 'currentColor' }: P) => sv(size, color, <><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 19l1-12M9 7V4.6h6V7" /></>);
export const LockIc = ({ size = 20, color = 'currentColor' }: P) => sv(size, color, <><rect x="5" y="10.5" width="14" height="9.5" rx="2.6" /><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" /></>);
export const TtlIc = ({ size = 22, color = 'currentColor' }: P) => sv(size, color, <><circle cx="12" cy="13" r="7.5" /><path d="M12 9.5V13l2.4 1.6M9.5 3h5" /></>);
/** Centang: 1 = ✓ abu, 2 = ✓✓ abu, 3 = ✓✓ hitam. */
export function Ticks({ n }: { n: 1 | 2 | 3 }) {
  const c = n === 3 ? 'var(--ink)' : 'var(--sub)';
  return <svg width={n === 1 ? 14 : 18} height={12} viewBox={n === 1 ? '0 0 14 12' : '0 0 18 12'} fill="none" stroke={c} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
    <path d="M1.5 6.4L4.8 9.6L11.6 2.2" />{n > 1 ? <path d="M7.4 9.4L9 9.6L16.2 2.2" /> : null}</svg>;
}
export const Sk = ({ w, h, r }: { w?: number | string; h: number; r?: number | string }) => <div className="sk" style={{ width: w ?? '100%', height: h, borderRadius: r, flex: 'none' }} />;

export const loc = (l: string) => (l === 'en' ? 'en-US' : 'id-ID');
export const dayKey = (ms: number) => { const d = new Date(ms); return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate(); };
export const hm = (ms: number, l: string) => new Date(ms).toLocaleTimeString(loc(l), { hour: '2-digit', minute: '2-digit' });
export const copyText = async (t: string) => {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    try { const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok; } catch { return false; }
  }
};
/** "2 jam 14 menit" */
export function dur(ms: number, t: (k: string) => string): string {
  const s = Math.max(0, Math.round(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const p: string[] = []; if (d) p.push(`${d} ${t('chat_u_d')}`); if (h) p.push(`${h} ${t('chat_u_h')}`); if (m && d < 1) p.push(`${m} ${t('chat_u_m')}`); if (!p.length) p.push(`${s} ${t('chat_u_s')}`);
  return p.slice(0, 2).join(' ');
}
let emojiRe: RegExp | null = null; try { emojiRe = new RegExp('^(?:\\p{Extended_Pictographic}\\uFE0F?(?:\\u200D\\p{Extended_Pictographic}\\uFE0F?)*[\\u{1F3FB}-\\u{1F3FF}]?\\s*){1,3}$', 'u'); } catch {}
export const onlyEmoji = (t: string) => !!emojiRe && t.length <= 24 && emojiRe.test(t.trim());

// ---------- pemilih waktu custom (tanggal + jam, pintasan) ----------
function TimeSheet({ title, hint, close }: { title: string; hint: string; close: (v?: number) => void }) {
  const s = useStore(); const [v, setV] = useState(() => { const d = new Date(Date.now() + 3600e3); d.setSeconds(0, 0); return d.getTime(); });
  const chip = (h: number, k: string) => <button key={k} className="tap" onClick={() => setV(Date.now() + h * 3600e3)} style={{ padding: '9px 16px', borderRadius: 18, background: 'var(--soft)', fontWeight: 700, fontSize: 13.5 }}>{s.t(k)}</button>;
  return <div><div className="sh-t">{title}</div><div className="sh-n">{hint}</div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>{chip(1, 'chat_in_1h')}{chip(8, 'chat_in_8h')}{chip(24, 'chat_in_24h')}</div>
    <DateTimePick value={v} onChange={setV} /><div style={{ height: 16 }} />
    <PBtn onClick={() => { if (v <= Date.now() + 5000 || v > Date.now() + 30 * 864e5) toast(s.t('chat_e_bad_time'), { bad: true }); else close(v); }}>{s.t('chat_set')}</PBtn></div>;
}
/** Hasil: waktu absolut (ms) atau undefined bila dibatalkan. */
export const pickTime = (title: string, hint: string) => sheet<number>((close) => <TimeSheet title={title} hint={hint} close={close} />);

// ---------- foto terenkripsi ----------
export function EncImg({ b, mine, onOpen }: { b: Extract<Body, { t: 'image' }>; mine: boolean; onOpen: (u: string) => void }) {
  const s = useStore(); const [u, setU] = useState(''); const [er, setEr] = useState(false); void mine;
  useEffect(() => { let on = true; setEr(false); mediaUrl(b.media, b.key, b.mime).then((x) => on && setU(x)).catch(() => on && setEr(true)); return () => { on = false; }; }, [b.media]);
  const w = Math.min(240, b.w || 240), h = Math.round(w * ((b.h || 160) / (b.w || 240)));
  return <div style={{ width: w, maxWidth: '100%', aspectRatio: `${b.w || 3} / ${b.h || 2}`, maxHeight: Math.max(h, 120), borderRadius: 20, overflow: 'hidden', background: 'var(--soft)', display: 'grid', placeItems: 'center' }}>
    {u ? <img src={u} alt={s.t('chat_p_photo')} onClick={() => onOpen(u)} style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'zoom-in', display: 'block' }} />
      : er ? <Icon n="broken_image_outlined" size={28} color="var(--sub)" /> : <div className="sk" style={{ width: '100%', height: '100%', borderRadius: 0 }} />}</div>;
}
export function EncVid({ b }: { b: Extract<Body, { t: 'video' }> }) {
  const [u, setU] = useState(''); const [er, setEr] = useState(false);
  useEffect(() => { let on = true; setEr(false); mediaUrl(b.media, b.key, b.mime).then((x) => on && setU(x)).catch(() => on && setEr(true)); return () => { on = false; }; }, [b.media]);
  return <div style={{ width: Math.min(240, b.w || 240), maxWidth: '100%', aspectRatio: `${b.w || 16} / ${b.h || 9}`, borderRadius: 20, overflow: 'hidden', background: '#000', display: 'grid', placeItems: 'center' }}>
    {u ? <video src={`${u}#t=0.1`} controls playsInline preload="metadata" controlsList="nodownload" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
      : er ? <Icon n="broken_image_outlined" size={28} color="var(--sub)" /> : <div className="sk" style={{ width: '100%', height: '100%', borderRadius: 0 }} />}</div>;
}
export function Lightbox({ url, close }: { url: string; close: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && close(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return <div onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,.92)', display: 'grid', placeItems: 'center', padding: 'env(safe-area-inset-top) 0 env(safe-area-inset-bottom)' }}>
    <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
    <button className="tap" aria-label="×" onClick={close} style={{ position: 'absolute', top: 'calc(10px + env(safe-area-inset-top))', right: 10, width: 44, height: 44, color: '#fff' }}><Icon n="close_rounded" size={28} /></button></div>;
}

// ---------- audio / voice ----------
let cur: { a: HTMLAudioElement; stop: () => void } | null = null;
const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h >>> 0; };
export function AudioPill({ b, mine }: { b: Extract<Body, { t: 'audio' | 'voice' }>; mine: boolean }) {
  const s = useStore(); const au = useRef<HTMLAudioElement | null>(null); const [on, setOn] = useState(false); const [p, setP] = useState(0); const [ld, setLd] = useState(false);
  const wave = b.t === 'voice' && b.wave?.length ? b.wave : Array.from({ length: 40 }, (_, i) => 6 + ((hash(b.media) >>> (i % 24)) % 20));
  useEffect(() => () => { if (cur?.a === au.current) cur = null; au.current?.pause(); }, []);
  const toggle = async () => {
    if (on) { au.current?.pause(); return; }
    try {
      if (!au.current) {
        setLd(true); const a = new Audio(await mediaUrl(b.media, b.key, b.mime)); au.current = a;
        a.ontimeupdate = () => setP(Math.min(1, a.currentTime / (Number.isFinite(a.duration) && a.duration > 0 ? a.duration : b.secs || 1))); a.onended = () => { setOn(false); setP(0); }; a.onpause = () => setOn(false); a.onplay = () => setOn(true);
      }
      cur?.a !== au.current && cur?.stop(); const a = au.current; cur = { a, stop: () => a.pause() }; await a.play();
    } catch (e) { toast(cerr(s, e), { bad: true }); } finally { setLd(false); }
  };
  const fg = mine ? 'var(--bg)' : 'var(--ink)';
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 190, maxWidth: '100%' }}>
    {b.t === 'audio' ? <div style={{ fontSize: 13, fontWeight: 700, opacity: .85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>{b.name}</div> : null}
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <button className="tap" aria-label={s.t(on ? 'chat_pause' : 'chat_play')} onClick={toggle} style={{ width: 36, height: 36, borderRadius: '50%', background: fg, color: mine ? 'var(--ink)' : 'var(--bg)', display: 'grid', placeItems: 'center', flex: 'none' }}>
        {ld ? <span className="spin" style={{ width: 16, height: 16 }} /> : <Icon n={on ? 'pause_rounded' : 'play_arrow_rounded'} size={22} />}</button>
      <div aria-hidden="true" className={on ? 'wv-on' : undefined} style={{ flex: 1, minWidth: 0, height: 30, display: 'flex', alignItems: 'center', gap: 2 }}>{wave.slice(0, 40).map((v, i) => <i key={i} style={{ flex: 1, minWidth: 1.5, maxWidth: 4, height: `${14 + Math.min(31, Math.max(0, v)) * 2.6}%`, borderRadius: 2, background: fg, opacity: i / 40 < p ? 1 : .38, animationDelay: `${-(i % 7) * 110}ms` }} />)}</div>
      <span style={{ fontSize: 12.5, fontWeight: 700, flex: 'none', fontVariantNumeric: 'tabular-nums' }}>{mmss(b.secs)}</span></div></div>;
}
