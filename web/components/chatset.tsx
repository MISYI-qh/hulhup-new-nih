'use client';
// Pengaturan chat per percakapan + daftar akun yang diblokir.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Screen } from './shell';
import { Empty, Loader, Toggle, confirmDlg, sheet, toast } from './ui';
import { Avatar, Verified } from './rich';
import { KeyGate } from './chatkey';
import { BlockIc, TrashIc, TtlIc, dur, pickTime } from './chatui';
import { Api, arr, store, useStore } from '@/lib/store';
import { forgetPeer } from '@/lib/chatstore';
import { cerr, mkPeer, pubOf, safety, useChatKey, type Peer } from '@/lib/chatlib';
import { b64 } from '@/lib/e2e';

const cu = encodeURIComponent;
type St = { ttl: number; receipts: boolean };

function Settings({ user }: { user: string }) {
  const s = useStore(); const r = useRouter(); const t = s.t; const key = useChatKey();
  const [peer, setPeer] = useState<Peer | null>(null); const [st, setSt] = useState<St>({ ttl: 0, receipts: true }); const [byMe, setByMe] = useState(false); const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    try { const j = await Api.req('GET', `/chats/${cu(user)}/messages?since=${Date.now()}`); setPeer(mkPeer(j.peer)); setByMe(j.blocked_by_me === true); setSt({ ttl: Number(j.settings?.ttl) || 0, receipts: j.settings?.receipts !== false }); setErr(null); } catch (e) { setErr(cerr(s, e)); }
  };
  useEffect(() => { load(); }, [user]);
  const save = async (b: Partial<St>) => { try { const j = await Api.req('POST', `/chats/${cu(user)}/settings`, b); setSt({ ttl: Number(j.settings?.ttl) || 0, receipts: j.settings?.receipts !== false }); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  const custom = async () => {
    const w = await pickTime(t('chat_set_auto'), t('chat_set_auto_hint')); if (!w) return; const d = w - Date.now();
    if (d < 10000 || d > 30 * 864e5) { toast(t('chat_e_bad_time'), { bad: true }); return; } save({ ttl: d });
  };
  const code = async () => {
    try { const me = key.pub ?? '', p = await pubOf(user, true), c = await safety(b64(p.pub), me);
      await sheet((close) => <div><div className="sh-t">{t('chat_code')}</div><div className="sh-n">{t('chat_code_hint').replace('{n}', peer?.name ?? user)}</div>
        <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 20, fontWeight: 700, textAlign: 'center', letterSpacing: 1, lineHeight: 1.7, padding: '16px 8px', borderRadius: 20, background: 'var(--soft)', overflowWrap: 'anywhere' }}>{c}</div>
        <button className="tap pbtn" style={{ marginTop: 18 }} onClick={() => close()}>{t('chat_ok')}</button></div>);
    } catch (e) { toast(cerr(s, e), { bad: true }); }
  };
  const block = async () => {
    const n = peer?.name ?? user;
    if (!(await confirmDlg(t(byMe ? 'chat_unblock_q' : 'chat_block_q').replace('{n}', n), t(byMe ? 'chat_unblock_body' : 'chat_block_body'), t(byMe ? 'chat_unblock_btn' : 'chat_block_btn'), !byMe))) return;
    try { await Api.req(byMe ? 'DELETE' : 'POST', `/users/${cu(user)}/block`); setByMe(!byMe); toast(t(byMe ? 'chat_unblocked' : 'chat_blocked_done')); } catch (e) { toast(cerr(s, e), { bad: true }); }
  };
  const hide = async () => { if (!(await confirmDlg(t('chat_del_chat_q'), t('chat_del_chat_body'), t('chat_delete'), true))) return; try { await forgetPeer(store.me!.username, user).catch(() => {}); await Api.req('POST', `/chats/${cu(user)}/hide`, {}); r.replace('/chat'); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  const clear = async () => { if (!(await confirmDlg(t('chat_clear_q'), t('chat_clear_body'), t('chat_clear'), true))) return; try { await Api.req('POST', `/chats/${cu(user)}/clear`, {}); await forgetPeer(store.me!.username, user).catch(() => {}); toast(t('chat_cleared')); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  if (err) return <Empty icon="cloud_off_rounded" text={err} action={<button className="tap pbtn" style={{ width: 160 }} onClick={load}>{t('retry')}</button>} />;
  if (!peer) return <Loader k="rows" />;
  const row = (ic: React.ReactNode, title: string, sub: string | null, on: () => void, red = false, end?: React.ReactNode) => <button className="tap srow" onClick={on} style={red ? { color: 'var(--heart)' } : undefined}>{ic}<span style={{ flex: 1, minWidth: 0 }}>{title}{sub ? <span className="hsub" style={{ display: 'block', fontWeight: 500, color: red ? undefined : 'var(--sub)' }}>{sub}</span> : null}</span>{end}</button>;
  const radio = (on: boolean) => <span style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${on ? 'var(--brand)' : 'var(--sub)'}`, display: 'grid', placeItems: 'center', flex: 'none' }}>{on ? <i style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--brand)' }} /> : null}</span>;
  return <div className="pad" style={{ paddingBottom: 40 }}>
    <div className="row2" style={{ gap: 14, padding: '6px 4px 14px' }}><Avatar url={peer.avatar} name={peer.name} size={56} /><div style={{ minWidth: 0 }}><div style={{ fontWeight: 800, fontSize: 18 }}>{t('chat_settings_t')}</div><div className="hsub" style={{ display: 'flex', alignItems: 'center' }}>{peer.name}{peer.verified ? <Verified u={peer.username} /> : null}</div></div></div>
    <div className="lbl">{t('chat_set_auto')}</div>
    {row(<TtlIc />, t('chat_custom'), st.ttl > 0 ? t('chat_custom_on').replace('{d}', dur(st.ttl, t)) : t('chat_custom_sub'), custom, false, radio(st.ttl > 0))}
    {row(<Icon n="close_rounded" size={22} />, t('chat_off'), null, () => st.ttl && save({ ttl: 0 }), false, radio(st.ttl === 0))}
    <div className="lbl">{t('chat_receipts')}</div>
    <div className="srow"><Icon n="visibility_outlined" size={22} /><span style={{ flex: 1 }}>{t('chat_receipts_sub')}</span><Toggle v={st.receipts} on={(v) => save({ receipts: v })} /></div>
    <div className="lbl">{t('chat_code')}</div>
    {row(<Icon n="shield_rounded" size={22} />, t('chat_code'), t('chat_code_sub'), code)}
    <div style={{ height: 14 }} />
    {row(<BlockIc size={22} color={byMe ? 'currentColor' : 'var(--heart)'} />, byMe ? t('chat_unblock').replace('{n}', peer.name) : t('chat_block').replace('{n}', peer.name), null, block, !byMe, <Icon n="chevron_right_rounded" size={22} />)}
    {row(<TrashIc size={22} color="var(--heart)" />, t('chat_del_chat'), null, hide, true)}
    {row(<Icon n="refresh_rounded" size={22} />, t('chat_clear'), null, clear)}</div>;
}
export function ChatSettingsScreen({ user }: { user: string }) {
  const s = useStore();
  return <Screen title={s.t('chat_settings_t')}>{!s.ready ? <Loader k="rows" /> : !s.me ? <Empty icon="person_outline_rounded" text={`${s.t('guest')}\n${s.t('guest_note')}`} /> : <KeyGate><Settings user={user} /></KeyGate>}</Screen>;
}

export function BlockedScreen() {
  const s = useStore(); const [items, setItems] = useState<Peer[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = async () => { try { const j = await Api.req('GET', '/me/blocks'); setItems(arr(j.users ?? j.items).map(mkPeer)); setErr(null); } catch (e) { setErr(cerr(s, e)); } };
  useEffect(() => { if (s.ready && s.me) load(); }, [s.ready, s.me?.username]);
  const un = async (u: Peer) => { try { await Api.req('DELETE', `/users/${cu(u.username)}/block`); setItems((c) => (c ?? []).filter((x) => x.username !== u.username)); toast(s.t('chat_unblocked')); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  return <Screen title={s.t('chat_blocked_title')}>{!s.ready ? <Loader k="users" /> : !s.me ? <Empty icon="person_outline_rounded" text={`${s.t('guest')}\n${s.t('guest_note')}`} /> : err ? <Empty icon="cloud_off_rounded" text={err} action={<button className="tap pbtn" style={{ width: 160 }} onClick={load}>{s.t('retry')}</button>} />
    : !items ? <Loader k="users" /> : !items.length ? <Empty icon="shield_rounded" text={s.t('chat_blocked_none')} />
    : <div className="pad" style={{ paddingTop: 8, paddingBottom: 40 }}>{items.map((u) => <div key={u.username} className="urow">
      <Link href={`/@${u.username}`} className="tap row2" style={{ flex: 1, minWidth: 0, textDecoration: 'none', color: 'inherit' }}><Avatar url={u.avatar} name={u.name} size={46} />
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center' }}><b style={{ fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</b>{u.verified ? <Verified u={u.username} /> : null}</div><div className="hsub">@{u.username}</div></div></Link>
      <button className="tap" style={{ padding: '9px 14px', background: 'var(--bg)', borderRadius: 18, fontWeight: 700, fontSize: 13, flex: 'none' }} onClick={() => un(u)}>{s.t('chat_unblock_btn')}</button></div>)}</div>}</Screen>;
}
