'use client';
// Aktivasi Pesan, buka kunci di perangkat baru, ganti kata sandi chat.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon, HIcon } from './Icon';
import { Screen } from './shell';
import { Empty, Field, Loader, PBtn, confirmDlg, toast } from './ui';
import { useStore } from '@/lib/store';
import { changePass, cerr, loadKey, makeKey, unlockKey, useChatKey } from '@/lib/chatlib';

const Hero = ({ title, text }: { title: string; text: string }) => <div style={{ textAlign: 'center', padding: '8px 4px 18px' }}>
  <div className="ic" style={{ width: 76, height: 76, borderRadius: '50%', background: 'var(--soft)', display: 'grid', placeItems: 'center', margin: '0 auto 14px' }}><HIcon k="chat" size={36} /></div>
  <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{title}</h2><p style={{ margin: '8px 0 0', color: 'var(--sub)', fontSize: 14.5, lineHeight: 1.5 }}>{text}</p></div>;

/** reset=true: kata sandi lama terlupa, buat kunci baru (POST /chat/key/reset). */
function Activate({ reset = false }: { reset?: boolean }) {
  const s = useStore(); const [a, setA] = useState(''), [b, setB] = useState(''); const [busy, setBusy] = useState(false);
  const ok = a.length >= 8 && a === b;
  const go = async () => { if (!ok || busy) return; setBusy(true); try { await makeKey(a, reset); } catch (e) { toast(cerr(s, e), { bad: true }); setBusy(false); } };
  return <div className="pad" style={{ paddingBottom: 40 }}>
    <Hero title={s.t(reset ? 'chat_reset_title' : 'chat_act_title')} text={s.t(reset ? 'chat_reset_body' : 'chat_act_body')} />
    <div className="stack" style={{ display: 'grid', gap: 14 }}>
      <Field label={s.t('chat_pw')} value={a} onChange={setA} secret auto="new-password" />
      <Field label={s.t('chat_pw2')} value={b} onChange={setB} secret auto="new-password" />
      <div style={{ color: a && a.length < 8 ? 'var(--heart)' : 'var(--sub)', fontSize: 13, margin: '-4px 6px 0' }}>{s.t('chat_pw_hint')}</div>
      <div className="row2" style={{ gap: 10, padding: '12px 14px', borderRadius: 18, background: 'var(--soft)', fontSize: 13.5, fontWeight: 600, lineHeight: 1.4 }}><Icon n="info_outline_rounded" size={20} />{s.t('chat_forget_warn')}</div>
      <PBtn loading={busy} disabled={!ok} onClick={go}>{s.t(reset ? 'chat_reset_btn' : 'chat_act_btn')}</PBtn></div></div>;
}
function Unlock() {
  const s = useStore(); const [p, setP] = useState(''); const [busy, setBusy] = useState(false); const [rs, setRs] = useState(false);
  if (rs) return <Activate reset />;
  const go = async () => { if (!p || busy) return; setBusy(true); try { await unlockKey(p); } catch (e) { toast(cerr(s, e), { bad: true }); setBusy(false); } };
  const forgot = async () => { if (await confirmDlg(s.t('chat_forgot_q'), s.t('chat_forgot_body'), s.t('chat_forgot_yes'), true)) setRs(true); };
  return <div className="pad" style={{ paddingBottom: 40 }}>
    <Hero title={s.t('chat_unlock_title')} text={s.t('chat_unlock_body')} />
    <div style={{ display: 'grid', gap: 14 }}>
      <Field label={s.t('chat_pw')} value={p} onChange={setP} secret auto="current-password" />
      <PBtn loading={busy} disabled={!p} onClick={go}>{s.t('chat_unlock_btn')}</PBtn>
      <button className="tap" onClick={forgot} style={{ padding: 10, color: 'var(--sub)', fontWeight: 700, fontSize: 14 }}>{s.t('chat_forgot')}</button></div></div>;
}
/** Tampilkan anak hanya bila kunci akun sudah terbuka di perangkat ini. */
export function KeyGate({ children }: { children: React.ReactNode }) {
  const s = useStore(); const k = useChatKey();
  if (k.st === 'loading') return <Loader k="rows" />;
  if (k.st === 'error') return <Empty icon="cloud_off_rounded" text={k.err || s.t('e_network')} action={<button className="tap pbtn" style={{ width: 160 }} onClick={() => loadKey(true)}>{s.t('retry')}</button>} />;
  if (k.st === 'none') return <Activate />;
  if (k.st === 'locked') return <Unlock />;
  return <>{children}</>;
}

export function ChatPwScreen() {
  const s = useStore(); const r = useRouter(); const [o, setO] = useState(''), [a, setA] = useState(''), [b, setB] = useState(''); const [busy, setBusy] = useState(false);
  const ok = o.length > 0 && a.length >= 8 && a === b && a !== o;
  const go = async () => { setBusy(true); try { await changePass(o, a); toast(s.t('chat_pw_changed')); r.back(); } catch (e) { toast(cerr(s, e), { bad: true }); setBusy(false); } };
  return <Screen title={s.t('chat_pw_change')}>{!s.ready ? <Loader k="form" /> : !s.me ? <Empty icon="person_outline_rounded" text={`${s.t('guest')}\n${s.t('guest_note')}`} /> :
    <div className="pad" style={{ display: 'grid', gap: 14, paddingBottom: 40 }}>
      <Field label={s.t('chat_pw_old')} value={o} onChange={setO} secret auto="current-password" />
      <Field label={s.t('chat_pw_new')} value={a} onChange={setA} secret auto="new-password" />
      <Field label={s.t('chat_pw2')} value={b} onChange={setB} secret auto="new-password" />
      <div style={{ color: 'var(--sub)', fontSize: 13, margin: '-4px 6px 0' }}>{s.t('chat_pw_hint')}</div>
      <PBtn loading={busy} disabled={!ok} onClick={go}>{s.t('chat_pw_change')}</PBtn></div>}</Screen>;
}
