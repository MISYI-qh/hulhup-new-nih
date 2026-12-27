'use client';
// Riwayat telepon (disimpan server 90 hari): arah, hasil, waktu, dan lama bicara.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Api, useStore } from '@/lib/store';
import { cerr, mmss } from '@/lib/chatlib';
import { startCall } from '@/lib/call';
import { Screen } from './shell';
import { KeyGate } from './chatkey';
import { Empty, Loader, toast } from './ui';
import { Avatar } from './rich';
import { Icon } from './Icon';

const cu = encodeURIComponent;
type Row = { id: string; mine: boolean; state: string; reason: string; created: number; rang: boolean; secs: number; peer: { username: string; name: string; avatar: string | null } };

export function CallHistoryScreen({ user }: { user: string }) {
  const s = useStore(); const t = s.t;
  return <Screen title={t('call_history')}><KeyGate><List user={user} /></KeyGate></Screen>;
}

function List({ user }: { user: string }) {
  const s = useStore(); const t = s.t;
  const [items, setItems] = useState<Row[] | null>(null); const [err, setErr] = useState(''); const [more, setMore] = useState(false);
  const load = async (before?: number) => {
    try {
      const q = new URLSearchParams(); if (user) q.set('user', user); if (before) q.set('before', `${before}`);
      const j = await Api.req('GET', `/calls/history${`${q}` ? `?${q}` : ''}`);
      const l: Row[] = Array.isArray(j.items) ? j.items : [];
      setItems((c) => (before && c ? [...c, ...l] : l)); setMore(l.length >= 50); setErr('');
    } catch (e) { setErr(cerr(s, e)); }
  };
  useEffect(() => { load(); }, [user]);
  if (!items) return err ? <Empty icon="history_rounded" text={err} /> : <Loader />;
  if (!items.length) return <Empty icon="history_rounded" text={t('call_history_empty')} />;
  const label = (r: Row) => r.reason === 'rejected' ? t('call_h_rejected') : r.reason === 'busy' ? t('call_busy')
    : r.reason === 'missed' ? t(r.mine ? (r.rang ? 'call_h_noanswer' : 'call_h_unreach') : 'call_h_missed') : t(r.mine ? 'call_h_out' : 'call_h_in');
  const bad = (r: Row) => r.reason === 'missed' || r.reason === 'rejected' || r.reason === 'busy';
  const when = (ms: number) => new Date(ms).toLocaleString(s.lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return <div>
    {items.map((r) => <div key={r.id} className="row2 pad" style={{ paddingTop: 10, paddingBottom: 10, gap: 12 }}>
      <Link href={`/chat/${cu(r.peer.username)}`} className="tap row2" style={{ flex: 1, minWidth: 0, gap: 12, color: 'inherit' }}>
        <Avatar url={r.peer.avatar} name={r.peer.name} size={48} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.reason === 'missed' && !r.mine ? '#ef4444' : undefined }}>{r.peer.name}</span>
          <span style={{ display: 'block', fontSize: 13, opacity: .75, color: bad(r) ? '#ef4444' : undefined }}>{r.mine ? '↗' : '↙'} {label(r)}{r.secs > 0 ? ` · ${mmss(r.secs)}` : ''}</span>
          <span style={{ display: 'block', fontSize: 12, opacity: .55 }}>{when(r.created)}</span>
        </span>
      </Link>
      <button className="tap ibtn" aria-label={t('call_again')} onClick={() => startCall(r.peer).catch((e) => toast(cerr(s, e), { bad: true }))}><Icon n="call_rounded" size={22} /></button>
    </div>)}
    {more ? <button className="tap" style={{ display: 'block', margin: '12px auto', fontWeight: 700 }} onClick={() => load(items[items.length - 1].created)}>{t('call_h_more')}</button> : null}
  </div>;
}
