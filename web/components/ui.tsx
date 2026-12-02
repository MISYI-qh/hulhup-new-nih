'use client';
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPE } from 'react';
import { Icon, HIcon, type HK } from './Icon';
import { useStore } from '@/lib/store';
import { useRouter } from 'next/navigation';

// ---------- overlay: toast, sheet, confirm ----------
type Item = { closing?: boolean; id: number; kind: 'sheet' | 'dlg'; render: (close: (v?: any) => void) => React.ReactNode; res: (v: any) => void };
let items: Item[] = [], toasts: { id: number; m: string; bad: boolean }[] = [], seq = 0; const subs = new Set<() => void>();
const emit = () => { snap = { items, toasts }; subs.forEach((f) => f()); };
let snap = { items, toasts };
const sub = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export function toast(m: string, o: { bad?: boolean } = {}) { const id = ++seq; toasts = [...toasts, { id, m, bad: !!o.bad }]; emit(); setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit(); }, 2900); }
function open<T>(kind: Item['kind'], render: Item['render']): Promise<T | undefined> {
  return new Promise((res) => { const id = ++seq; items = [...items, { id, kind, render, res: (v) => { if (items.find((i) => i.id === id)?.closing) return; items = items.map((i) => i.id === id ? { ...i, closing: true } : i); emit(); setTimeout(() => { items = items.filter((i) => i.id !== id); emit(); }, 240); res(v); } }]; emit(); });
}
export const sheet = <T,>(render: Item['render']) => open<T>('sheet', render);
export async function confirmDlg(title: string, body: string, yes: string, danger = false): Promise<boolean> {
  const s = (await import('@/lib/store')).store;
  return !!(await open<boolean>('dlg', (close) => <>
    <div style={{ fontSize: 20, fontWeight: 800 }}>{title}</div>
    <div style={{ fontSize: 15, lineHeight: 1.5, color: 'var(--sub)', marginTop: 10 }}>{body}</div>
    <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
      <PBtn ghost onClick={() => close(false)}>{s.t('cancel')}</PBtn>
      <PBtn color={danger ? 'var(--heart)' : undefined} onClick={() => close(true)}>{yes}</PBtn>
    </div></>));
}
export function Overlays() {
  const s = useSyncExternalStore(sub, () => snap, () => snap);
  useEffect(() => { const k = (e: KeyboardEvent) => { const o = items.filter((i) => !i.closing); if (e.key === 'Escape' && o.length) o[o.length - 1].res(undefined); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return <>
    {s.items.map((i) => i.kind === 'sheet'
      ? <div key={i.id} className={`ovl${i.closing ? ' out' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) i.res(undefined); }}><div className="hsheet" role="dialog"><Grab onClose={() => i.res(undefined)} />{i.render(i.res)}</div></div>
      : <div key={i.id} className={`ovl center${i.closing ? ' out' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) i.res(false); }}><div className="hdlg" role="alertdialog">{i.render(i.res)}</div></div>)}
    {s.toasts.map((t) => <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`} role="status"><div><Icon n={t.bad ? 'error_outline_rounded' : 'check_circle_outline_rounded'} size={20} />{t.m}</div></div>)}
  </>;
}

// ---------- komponen dasar ----------
export function IconBtn({ n, onClick, dot, color, label }: { n: string; onClick: () => void; dot?: boolean; color?: string; label?: string }) {
  return <button className="tap ibtn" onClick={onClick} aria-label={label || n}><Icon n={n} size={24} color={color} />{dot ? <span className="dot" /> : null}</button>;
}
export function PBtn({ children, onClick, icon, loading, ghost, color, fg, disabled, hk }: { children: React.ReactNode; onClick?: () => void; icon?: string; hk?: HK; loading?: boolean; ghost?: boolean; color?: string; fg?: string; disabled?: boolean }) {
  return <button className={`tap pbtn${ghost ? ' ghost' : ''}`} disabled={disabled || loading || !onClick} onClick={onClick} style={{ ...(color ? { background: color, color: '#fff' } : {}), ...(fg ? { color: fg } : {}) }}>
    {loading ? <span className="spin" /> : <>{hk ? <HIcon k={hk} size={20} /> : icon ? <Icon n={icon} size={20} /> : null}<span>{children}</span></>}</button>;
}
export function Field({ label, value, onChange, secret, max, lines = 1, type, auto }: { label: string; value: string; onChange: (v: string) => void; secret?: boolean; max?: number; lines?: number; type?: string; auto?: string }) {
  const [hide, setHide] = useState(true);
  return <div className="field"><label>{label}</label>
    <div className={`box${lines > 1 ? ' multi' : ''}`}>
      {lines > 1 ? <textarea rows={lines} value={value} maxLength={max} onChange={(e) => onChange(e.target.value)} />
        : <input type={secret && hide ? 'password' : (type || 'text')} value={value} maxLength={max} autoComplete={auto} onChange={(e) => onChange(e.target.value)} />}
      {secret ? <IconBtn n={hide ? 'visibility_off_rounded' : 'visibility_rounded'} onClick={() => setHide(!hide)} /> : null}
    </div>
    {max ? <div className="cnt">{value.length}/{max}</div> : null}</div>;
}
export function Toggle({ v, on }: { v: boolean; on: (v: boolean) => void }) {
  return <button className={`tap toggle${v ? ' on' : ''}`} role="switch" aria-checked={v} onClick={() => on(!v)}><i /></button>;
}
export function Seg<T extends string | number>({ items, value, on }: { items: [T, string][]; value: T; on: (v: T) => void }) {
  return <div className="seg" role="tablist">{items.map(([k, l]) => <b key={String(k)} role="tab" aria-selected={k === value} className={k === value ? 'on' : ''} onClick={() => on(k)}>{l}</b>)}</div>;
}
import { SkFeed, SkForm, SkNotif, SkPostPage, SkProfile, SkRel, SkRows, SkStreak, SkUsers } from './skel';
export type LoaderKind = 'feed' | 'profile' | 'users' | 'rel' | 'notif' | 'post' | 'streak' | 'form' | 'rows';
export function Loader({ k = 'feed' }: { k?: LoaderKind }) {
  switch (k) {
    case 'profile': return <SkProfile />; case 'users': return <SkUsers />; case 'rel': return <SkRel />; case 'notif': return <SkNotif />;
    case 'post': return <SkPostPage />; case 'streak': return <SkStreak />; case 'form': return <SkForm />; case 'rows': return <SkRows />;
    default: return <SkFeed />;
  }
}
export function Empty({ icon, text, action }: { icon: string; text: string; action?: React.ReactNode }) {
  return <div className="empty"><div className="ic"><Icon n={icon} size={30} color="var(--sub)" /></div><div>{text}</div>{action}</div>;
}
export function TopBar({ title, back, actions, lead, center }: { title?: string; back?: boolean; actions?: React.ReactNode; lead?: React.ReactNode; center?: React.ReactNode }) {
  const r = useRouter();
  return <div className="topbar">
    {back ? <IconBtn n="arrow_back_ios_new_rounded" onClick={() => (history.length > 1 ? r.back() : r.push('/'))} label="Kembali" /> : lead}
    {center ? <div className="mid">{center}</div> : <div className="ttl" role="heading" aria-level={1}>{title}</div>}
    <div style={{ display: 'flex' }}>{actions}</div></div>;
}
export function Page({ children }: { children: React.ReactNode }) { const s = useStore(); void s; return <div className="app">{children}</div>; }

/** Pegangan lembar: geser ke bawah untuk menutup; lepas sebelum jauh = kembali. */
function Grab({ onClose }: { onClose: () => void }) {
  const st = useRef<{ y: number; el: HTMLElement | null; dy: number } | null>(null);
  const down = (e: RPE<HTMLDivElement>) => {
    const el = (e.currentTarget.parentElement as HTMLElement) || null;
    st.current = { y: e.clientY, el, dy: 0 }; e.currentTarget.setPointerCapture(e.pointerId);
    if (el) el.style.animation = 'none';
  };
  const move = (e: RPE<HTMLDivElement>) => {
    const s = st.current; if (!s || !s.el) return;
    s.dy = Math.max(-18, e.clientY - s.y); s.el.style.transition = 'none'; s.el.style.transform = `translateY(${s.dy}px)`;
  };
  const up = () => {
    const s = st.current; st.current = null; if (!s || !s.el) return;
    if (s.dy > 90) { s.el.style.transition = 'transform .2s ease-in'; s.el.style.transform = 'translateY(110%)'; setTimeout(onClose, 150); }
    else { s.el.style.transition = 'transform .22s cubic-bezier(.22,1,.36,1)'; s.el.style.transform = ''; }
  };
  return <div className="grabzone" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><div className="grab" /></div>;
}
