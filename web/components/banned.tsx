'use client';
import { useState } from 'react';
import { Api, store, useStore } from '@/lib/store';
import { PBtn, sheet, toast } from './ui';

/** Ikon takedown: perisai dicoret. */
export function TakedownIcon({ size = 44 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden>
    <path d="M24 4 8 10v12c0 10.4 6.6 18.3 16 22 9.4-3.7 16-11.6 16-22V10L24 4Z" fill="rgba(229,72,77,.14)" stroke="var(--heart)" strokeWidth="2.6" strokeLinejoin="round" />
    <path d="m18 18 12 12M30 18 18 30" stroke="var(--heart)" strokeWidth="3" strokeLinecap="round" />
  </svg>;
}

function AppealBody({ kind, id, done }: { kind: string; id?: number; done: (ok: boolean) => void }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return; setBusy(true);
    try { await Api.req('POST', '/appeals', { kind, id, text: text.trim() }); toast(store.t('appeal_sent')); done(true); }
    catch (e) { toast(store.err(e), { bad: true }); setBusy(false); }
  };
  return <div className="stack" style={{ gap: 12 }}>
    <div style={{ fontSize: 18, fontWeight: 800 }}>{store.t('appeal_btn')}</div>
    <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={5} placeholder={store.t('appeal_hint')}
      style={{ width: '100%', border: 0, outline: 0, resize: 'none', borderRadius: 18, padding: 14, background: 'var(--soft)', color: 'inherit', font: 'inherit', fontSize: 15 }} />
    <PBtn icon="send_rounded" onClick={send}>{store.t('send')}</PBtn>
  </div>;
}

function AppealButton({ kind, id, state }: { kind: 'post' | 'comment' | 'account'; id?: number; state: string }) {
  const s = useStore(); const [local, setLocal] = useState('');
  const st = local || state;
  if (st === 'open') return <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--sub)' }}>{s.t('appeal_open')}</div>;
  return <>
    {st === 'rejected' ? <div style={{ fontSize: 13.5, color: 'var(--sub)' }}>{s.t('appeal_rejected')}</div> : null}
    <PBtn ghost onClick={() => sheet((close) => <AppealBody kind={kind} id={id} done={(ok) => { if (ok) setLocal('open'); close(); }} />)}>{s.t('appeal_btn')}</PBtn>
  </>;
}

export type Takedown = { at: number; reason: string; appeal: string };
/** Pengganti isi postingan/komentar yang di-takedown. */
export function TakedownCard({ td, kind, id, mine }: { td: Takedown; kind: 'post' | 'comment'; id: number; mine: boolean }) {
  const s = useStore();
  const date = new Date(td.at + 30 * 86400000).toLocaleDateString(s.lang === 'en' ? 'en-US' : 'id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8, margin: '10px 0', padding: '18px 16px', borderRadius: 22, background: 'var(--soft)', cursor: 'default' }}>
    <TakedownIcon />
    <b style={{ fontSize: 15.5, fontWeight: 800 }}>{s.t(kind === 'post' ? 'td_post' : 'td_comment')}</b>
    {mine && td.reason ? <div style={{ fontSize: 13.5, color: 'var(--sub)' }}>{s.t('reason')}: {td.reason}</div> : null}
    {mine ? <><div style={{ fontSize: 12.5, color: 'var(--sub)' }}>{s.t('td_delete_at').replace('{d}', date)}</div><AppealButton kind={kind} id={id} state={td.appeal} /></> : null}
  </div>;
}

/** Info akun diblokir + tombol banding (halaman yang ditutup, profil, pengaturan). */
export function BanNotice() {
  const s = useStore(); const b = s.me?.banned;
  if (!b) return null;
  return <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8, margin: '12px 0', padding: '20px 16px', borderRadius: 22, background: 'var(--soft)' }}>
    <TakedownIcon />
    <b style={{ fontSize: 16, fontWeight: 800 }}>{s.t('ban_title')}</b>
    {b.reason ? <div style={{ fontSize: 14 }}>{s.t('reason')}: {b.reason}</div> : null}
    <div style={{ fontSize: 13, color: 'var(--sub)' }}>{s.t('ban_sub')}</div>
    <AppealButton kind="account" state={b.appeal} />
  </div>;
}
/** Halaman yang tertutup untuk akun diblokir. */
export function BanGate({ children }: { children: React.ReactNode }) {
  const s = useStore();
  return s.me?.banned ? <div style={{ padding: '24px 18px' }}><BanNotice /></div> : <>{children}</>;
}
