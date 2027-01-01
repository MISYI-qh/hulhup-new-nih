'use client';
// Pesan: tab daftar percakapan + layar percakapan (E2EE). Desain: docs/chat-design.md, protokol: docs/chat-e2e.md.
import { LinkArea } from './linkarea';
import { enablePush, pushSupported } from '@/lib/webpush';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon, HIcon } from './Icon';
import { Screen } from './shell';
import { Empty, IconBtn, PBtn, confirmDlg, sheet, toast } from './ui';
import { Avatar, MentionText, PostMedia, Verified } from './rich';
import { KeyGate } from './chatkey';
import { AudioPill, BlockIc, EncImg, EncVid, Lightbox, LockIc, OnceIc, PhoneIc, ReplyIc, Sk, Ticks, TrashIc, TtlIc, copyText, dayKey, dur, hm, loc, onlyEmoji, pickTime } from './chatui';
import { perluKompres, prepAudio, prepImage, prepVideo } from '@/lib/mediaprep';
import { clip } from '@/lib/format';
import { firstUrl } from '@/lib/links';
import { Api, arr, ls, store, useStore } from '@/lib/store';
import * as H from '@/lib/chatstore';
import * as O from '@/lib/outbox';
import { ReactBar } from './react-picker';
import { startCall } from '@/lib/call';
import { archive, cerr, decode, mkMsg, mkPeer, pubOf, rememberOwn, reactBody, seen, snippet, tickOf, useChatKey, useNow, usePoll, isGone, mmss, type Body, type Msg, type Opts, type Peer, type Q } from '@/lib/chatlib';
import { cachedPeer } from '@/lib/offlinesync';

const CALLS_ENABLED = true; // tombol Telepon (docs/calls.md)
const MAXLEN = 2000;
const cu = (u: string) => encodeURIComponent(u);
const post = (p: string, b: any = {}) => Api.req('POST', p, b);

// ---------- daftar ----------
type Row = Peer & { unread: number; blocked: boolean; last: { id: number; kind: string; mine: boolean; created: number; vis: number; gone: boolean; once: boolean; lockUntil: number; body: Body | null; delivered: number; read: number } | null };

function NewChat({ close, recent }: { close: (v?: string) => void; recent: Peer[] }) {
  const s = useStore(); const [q, setQ] = useState(''); const [res, setRes] = useState<Peer[] | null>(null); const [busy, setBusy] = useState(false); const seq = useRef(0);
  useEffect(() => {
    const v = q.trim().replace(/^@/, '');
    if (!v) { seq.current++; setRes(null); setBusy(false); return; }
    setBusy(true); const id = ++seq.current;
    const t = setTimeout(async () => {
      try { const j = await Api.req('GET', `/search?q=${cu(v)}`); if (id === seq.current) setRes(arr(j.users).map(mkPeer).filter((u) => u.username !== s.me?.username)); } catch (e) { if (id === seq.current) { toast(s.err(e), { bad: true }); setRes([]); } }
      if (id === seq.current) setBusy(false);
    }, 320);
    return () => clearTimeout(t);
  }, [q]);
  const row = (u: Peer) => <button key={u.username} className="tap urow" onClick={() => close(u.username)}><Avatar url={u.avatar} name={u.name} size={44} />
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center' }}><b style={{ fontSize: 15.5, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</b>{u.verified ? <Verified u={u.username} /> : null}</div><div className="hsub">@{u.username}</div></div></button>;
  return <div>
    <div className="sh-t" style={{ marginBottom: 12 }}>{s.t('chat_new')}</div>
    <div className="row2" style={{ height: 50, padding: '0 8px 0 16px', background: 'var(--soft)', borderRadius: 25, gap: 10, marginBottom: 12 }}>
      <Icon n="search_rounded" color="var(--sub)" size={22} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={s.t('chat_user_search')} aria-label={s.t('chat_user_search')} autoCapitalize="none" autoCorrect="off" style={{ flex: 1, border: 0, background: 'none', outline: 'none', fontSize: 16, minWidth: 0 }} />
      {busy ? <span className="spin" style={{ marginRight: 10, width: 18, height: 18 }} /> : null}</div>
    <div style={{ maxHeight: '52dvh', overflow: 'auto' }}>
      {res === null && recent.length ? <div className="sh-n">{s.t('chat_recent')}</div> : null}
      {res && !res.length && !busy ? <div style={{ textAlign: 'center', color: 'var(--sub)', padding: '22px 0' }}>{s.t('chat_search_none')}</div> : (res ?? recent).map(row)}</div></div>;
}

function List() {
  const s = useStore(); const n = useRouter(); const [items, setItems] = useState<Row[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(''); const [sel, setSel] = useState<Set<string> | null>(null); const busy = useRef(false), had = useRef(false), held = useRef(false), press = useRef<any>(0);
  const load = async () => {
    if (busy.current || !store.me) return; busy.current = true;
    try {
      const j = await Api.req('GET', '/chats');
      const l: Row[] = await Promise.all(arr(j.items).map(async (x: any) => {
        const a = x.last; let last: Row['last'] = null;
        if (a) last = { id: Number(a.id), kind: `${a.kind}`, mine: a.mine === true, created: Number(a.created) || 0, vis: Number(a.vis) || Number(a.created) || 0, gone: a.gone === true, once: a.once === true, lockUntil: Number(a.lock_until) || 0, body: a.env ? await decode(a.env, Number(a.id)) : null, delivered: Number(x.peer_delivered) || 0, read: Number(x.peer_read) || 0 };
        return { ...mkPeer(x), unread: Number(x.unread) || 0, blocked: x.blocked === true, last };
      }));
      l.sort((a, b) => (b.last?.vis ?? 0) - (a.last?.vis ?? 0)); had.current = true; setItems(l); setErr(null);
      const u = l.reduce((a, c) => a + c.unread, 0); if (store.unreadChat !== u) { store.unreadChat = u; store.poke(); }
    } catch (e) { if (!had.current) setErr(cerr(s, e)); } finally { busy.current = false; }
  };
  useEffect(() => { load(); }, []);
  usePoll(load, 12000);
  const start = async () => { const u = await sheet<string>((close) => <NewChat close={close} recent={(items ?? []).map(({ username, name, avatar, verified, online }) => ({ username, name, avatar, verified, online }))} />); if (u) n.push(`/chat/${cu(u)}`); };
  const prev = (c: Row): { t: string; i?: boolean } => {
    const l = c.last; if (!l) return { t: s.t('chat_none_yet') }; if (l.gone) return { t: s.t('chat_gone'), i: true };
    if (l.once) return { t: s.t('chat_once_p') }; if (l.lockUntil > Date.now() && !l.body) return { t: s.t('chat_locked') };
    if (!l.body) return { t: s.t('chat_undecryptable'), i: true };
    return { t: snippet(l.body, s) };
  };
  const shown = useMemo(() => { const v = q.trim().toLowerCase(); return (items ?? []).filter((c) => !v || c.name.toLowerCase().includes(v) || c.username.includes(v) || prev(c).t.toLowerCase().includes(v)); }, [items, q, s.lang]);
  const toggle = (u: string) => setSel((c) => { const x = new Set(c); x.has(u) ? x.delete(u) : x.add(u); return x.size ? x : null; });
  const del = async () => {
    if (!sel || !(await confirmDlg(s.t('chat_del_chats_q').replace('{n}', `${sel.size}`), s.t('chat_del_chat_body'), s.t('chat_delete'), true))) return;
    const l = [...sel]; setSel(null); await Promise.all(l.map((u) => post(`/chats/${cu(u)}/hide`).then(() => H.forgetPeer(store.me!.username, u)).catch((e) => toast(cerr(s, e), { bad: true })))); setItems((c) => (c ?? []).filter((x) => !l.includes(x.username))); load();
  };
  const hold = (u: string) => ({
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!sel) setSel(new Set([u])); },
    onPointerDown: () => { held.current = false; clearTimeout(press.current); press.current = setTimeout(() => { held.current = true; try { navigator.vibrate?.(8); } catch {} if (!sel) setSel(new Set([u])); }, 450); },
    onPointerUp: () => clearTimeout(press.current), onPointerCancel: () => clearTimeout(press.current), onPointerLeave: () => clearTimeout(press.current),
  });
  if (err && !items) return <Empty icon="cloud_off_rounded" text={err} action={<button className="tap pbtn" style={{ width: 160 }} onClick={() => { setErr(null); load(); }}>{s.t('retry')}</button>} />;
  if (!items) return <div aria-busy="true" style={{ padding: '4px 20px' }}>{Array.from({ length: 7 }, (_, i) => <div key={i} className="row2" style={{ gap: 14, padding: '12px 14px' }}><Sk w={52} h={52} r="50%" /><div style={{ flex: 1, display: 'grid', gap: 9 }}><Sk h={14} w={i % 2 ? '36%' : '48%'} /><Sk h={12} w={i % 3 ? '72%' : '58%'} /></div><Sk w={30} h={11} /></div>)}</div>;
  const fab = <button className="tap fab" style={{ position: 'fixed', right: 'max(20px, calc(50vw - 240px))', bottom: 90 }} aria-label={s.t('chat_new')} onClick={start}><Icon n="edit_outlined" size={24} /></button>;
  if (!items.length) return <div className="empty" style={{ flex: 1, justifyContent: 'center', paddingBottom: 90 }}>
    <div className="ic" style={{ width: 96, height: 96 }}><HIcon k="chat" size={44} color="var(--sub)" /></div><div style={{ maxWidth: 280 }}>{s.t('chat_empty')}</div><div style={{ width: 200 }}><PBtn onClick={start}>{s.t('chat_start')}</PBtn></div></div>;
  return <div style={{ paddingBottom: 100 }}>
    {sel ? <div className="row2" style={{ padding: '2px 8px 8px 8px', minHeight: 52 }}><IconBtn n="close_rounded" label={s.t('cancel')} onClick={() => setSel(null)} /><b style={{ flex: 1, fontSize: 17 }}>{s.t('chat_n_sel').replace('{n}', `${sel.size}`)}</b>
      <button className="tap ibtn" aria-label={s.t('chat_delete')} onClick={del}><TrashIc size={24} color="var(--heart)" /></button></div>
      : <div className="pad row2" style={{ paddingBottom: 8, gap: 8 }}><div className="row2" style={{ flex: 1, minWidth: 0, height: 46, padding: '0 16px', background: 'var(--soft)', borderRadius: 23, gap: 10 }}>
        <Icon n="search_rounded" color="var(--sub)" size={20} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={s.t('chat_search')} aria-label={s.t('chat_search')} style={{ flex: 1, border: 0, background: 'none', outline: 'none', fontSize: 16, minWidth: 0 }} />
        {q ? <IconBtn n="close_rounded" label={s.t('cancel')} onClick={() => setQ('')} /> : null}</div>
        <Link href="/calls" className="tap" aria-label={s.t('call_history')} title={s.t('call_history')} style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--soft)', display: 'grid', placeItems: 'center', flex: 'none', color: 'inherit' }}><Icon n="history_rounded" size={22} /></Link></div>}
    <div className="pad">{!shown.length ? <div style={{ textAlign: 'center', color: 'var(--sub)', padding: '30px 0' }}>{s.t('chat_search_none')}</div> : shown.map((c) => {
      const p = prev(c), b = c.unread > 0, l = c.last, on = !!sel?.has(c.username);
      const tk = l?.mine && !l.gone ? tickOf(l, Math.max(l.delivered, seen.get(c.username)?.delivered ?? 0), Math.max(l.read, seen.get(c.username)?.read ?? 0)) : 0;
      return <Link key={c.username} href={`/chat/${cu(c.username)}`} {...hold(c.username)} onClick={(e) => { if (held.current) { held.current = false; e.preventDefault(); } else if (sel) { e.preventDefault(); toggle(c.username); } }}
        className="tap row2" style={{ gap: 12, padding: '11px 12px', borderRadius: 24, textDecoration: 'none', color: 'inherit', minWidth: 0, background: b ? 'color-mix(in srgb, var(--brand) 9%, transparent)' : undefined, userSelect: 'none', WebkitTouchCallout: 'none' }}>
        {sel ? <span aria-checked={on} role="checkbox" style={{ width: 24, height: 24, borderRadius: '50%', flex: 'none', border: `2px solid ${on ? 'var(--brand)' : 'var(--sub)'}`, background: on ? 'var(--brand)' : 'transparent', display: 'grid', placeItems: 'center', color: '#fff' }}>{on ? <Icon n="check_rounded" size={16} /> : null}</span> : null}
        <span style={{ position: 'relative', flex: 'none', display: 'grid' }}><Avatar url={c.avatar} name={c.name} size={52} />{c.online && s.online ? <i aria-label={s.t('chat_online')} style={{ position: 'absolute', right: 0, bottom: 1, width: 13, height: 13, borderRadius: '50%', background: '#22c55e', border: '2.5px solid var(--bg)' }} /> : null}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}><b style={{ fontSize: 16, fontWeight: b ? 800 : 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</b>{c.verified ? <Verified u={c.username} /> : null}{c.blocked ? <span style={{ color: 'var(--sub)', display: 'grid' }} title={s.t('chat_blocked_ic')}><BlockIc size={14} /></span> : null}</div>
          <div style={{ marginTop: 3, display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, fontSize: 14, color: b ? 'var(--ink)' : 'var(--sub)', fontWeight: b ? 700 : 400, fontStyle: p.i ? 'italic' : 'normal' }}>
            {tk ? <Ticks n={tk as 1 | 2 | 3} /> : null}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip(p.t, 90)}</span></div></div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, flex: 'none' }}>
          <span style={{ fontSize: 12, color: b ? 'var(--ink)' : 'var(--sub)', fontWeight: b ? 700 : 500 }}>{l ? s.when(l.vis) : ''}</span>
          {b ? <span style={{ minWidth: 22, height: 22, padding: '0 6px', borderRadius: 11, background: 'var(--brand)', color: '#fff', fontSize: 12, fontWeight: 800, display: 'grid', placeItems: 'center' }}>{c.unread > 99 ? '99+' : c.unread}</span> : <span style={{ height: 22 }} />}</div></Link>;
    })}</div>
    {sel ? null : fab}</div>;
}
/** Ajakan menyalakan notifikasi: browser hanya mengizinkan permintaan izin dari ketukan. */
function NotifAsk() {
  const s = useStore(); const [show, setShow] = useState(false);
  useEffect(() => { setShow(pushSupported() && Notification.permission === 'default'); }, []);
  if (!show) return null;
  return <div className="pad" style={{ paddingBottom: 8 }}><button className="tap row2" onClick={async () => { await enablePush(s.lang, s.remind); setShow(false); }} style={{ width: '100%', gap: 10, padding: '12px 14px', borderRadius: 18, background: 'color-mix(in srgb, var(--brand) 10%, transparent)', border: 0, color: 'inherit', textAlign: 'left', fontSize: 14, fontWeight: 700 }}>
    <Icon n="notifications_rounded" size={22} color="var(--brand)" /><span style={{ flex: 1 }}>{s.t('notif_ask')}</span></button></div>;
}
export function ChatTab() { return <KeyGate><NotifAsk /><List /></KeyGate>; }

// ---------- layar percakapan ----------
type Chips = { ttl: number; lock: number; at: number; once: boolean };
const NOCHIP: Chips = { ttl: 0, lock: 0, at: 0, once: false };
const sortMsgs = (l: Msg[]) => l.sort((a, b) => a.vis - b.vis || a.id - b.id);

function Screen2({ user }: { user: string }) {
  const s = useStore(); const r = useRouter(); const t = s.t; const key = useChatKey();
  const [peer, setPeer] = useState<Peer | null>(null); const [msgs, setMsgs] = useState<Msg[]>([]); const [sched, setSched] = useState<Msg[]>([]); const [, setOb] = useState(0); const pend = O.pending(user);
  const [rd, setRd] = useState({ delivered: 0, read: 0 }); const [more, setMore] = useState(false); const [loaded, setLoaded] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [byMe, setByMe] = useState(false); const [can, setCan] = useState(true); const [noKey, setNoKey] = useState(false); const [older, setOlder] = useState(false); const [below, setBelow] = useState(false);
  const [reply, setReply] = useState<Q | null>(null); const [flash, setFlash] = useState(0); const [text, setText] = useState(''); const [vv, setVv] = useState({ h: 0, top: 0 });
  const [chips, setChips] = useState<Chips>(NOCHIP); const [sel, setSel] = useState<Set<number> | null>(null); const [lb, setLb] = useState(''); const [rec, setRec] = useState<null | { secs: number }>(null);
  const box = useRef<HTMLDivElement>(null), ta = useRef<HTMLTextAreaElement>(null), fCam = useRef<HTMLInputElement>(null), fGal = useRef<HTMLInputElement>(null), fAud = useRef<HTMLInputElement>(null);
  const srvMore = useRef(false), saving = useRef<Promise<unknown>>(Promise.resolve()), stick = useRef(true), want = useRef(true), anchor = useRef<number | null>(null), since = useRef(0), tick = useRef(0), busy = useRef(false), seq = useRef(0), prevKey = useRef(''), press = useRef<any>(0), held = useRef(false), lastIn = useRef(0);
  const recR = useRef<{ stop: (send: boolean) => void } | null>(null);
  const base = `/chats/${cu(user)}/messages`; const now = useNow(1000);

  const meta = (j: any) => {
    if (j.peer) setPeer(mkPeer(j.peer)); setByMe(j.blocked_by_me === true); setCan(j.can_send !== false);
    const d = { delivered: Number(j.peer_delivered) || 0, read: Number(j.peer_read) || 0 }; setRd(d); seen.set(user, d);
  };
  const apply = async (j: any, full: boolean) => {
    meta(j); save(arr(j.items)); const l = await Promise.all(arr(j.items).map(mkMsg)); if (Array.isArray(j.pending)) setSched(sortMsgs(await Promise.all(arr(j.pending).map(mkMsg))));
    if (typeof j.now === 'number') { since.current = j.now; ls.set(`hh_sync:${meName()}:${user}`, `${j.now}`); }
    // 5 terbaru selalu ada di server; yang hilang dari zona itu berarti dihapus. Yang lebih lama bisa jadi cuma sudah dipangkas.
    const vs = l.map((x) => x.vis).sort((a, b) => b - a), edge = vs.length >= 5 ? vs[4] : Infinity;
    if (full) { const ids = new Set(l.map((x) => x.id)); const lostIds = msgs.filter((x) => x.vis > edge && !ids.has(x.id)).map((x) => x.id); if (lostIds.length) H.forget(meName(), user, lostIds).catch(() => {}); }
    setMsgs((c) => { const m = new Map<number, Msg>(); for (const x of c) if (!full || x.vis <= edge) m.set(x.id, x); for (const x of l) m.set(x.id, x); return sortMsgs([...m.values()]); });
    const inc = l.filter((x) => !x.mine && x.kind !== 'react' && x.id > lastIn.current); if (inc.length) { lastIn.current = Math.max(...inc.map((x) => x.id)); markRead(); }
    return l;
  };
  const meName = () => store.me!.username;
  const save = (items: any[]) => { if (items.length) saving.current = saving.current.then(() => archive(user, items)).catch(() => {}); };
  // pesan lama dari perangkat (lebih lama dari `f`), paling banyak 60
  const localBefore = async (f: number) => { const all = (await H.history(meName(), user).catch(() => [])).filter((x) => x.vis < f); return { rows: all.slice(-60), more: all.length > 60 }; };
  const markRead = () => post(`/chats/${cu(user)}/read`).then(() => { if (store.unreadChat > 0) store.refresh(); }).catch(() => {});
  const first = async () => {
    try {
      pubCheck();
      const local = await localBefore(Infinity); if (local.rows.length) { const h = await Promise.all(local.rows.map(mkMsg)); setMsgs(sortMsgs(h)); setMore(local.more); want.current = true; setLoaded(true); }
      const last = ls.json<number>(`hh_sync:${meName()}:${user}`, 0);
      const j = await Api.req('GET', base); if (j.more === true) setMsgs([]); // ada antrean panjang: isi dari server dulu supaya tidak bolong
      const l = await apply(j, true); srvMore.current = j.more === true; setMore(j.more === true || local.more); want.current = true; setErr(null); setLoaded(true);
      if (last) Api.req('GET', `${base}?since=${Math.max(0, last - 2000)}`).then((x) => apply(x, false)).catch(() => {}); // hapus-untuk-semua yang terjadi selagi tertutup
      const inc = l.filter((x) => !x.mine && x.kind !== 'react'); lastIn.current = inc.length ? Math.max(...inc.map((x) => x.id)) : 0; markRead();
    } catch (e) { // offline: tetap tampilkan riwayat di perangkat
      const local = await localBefore(Infinity); if (!local.rows.length) setErr(cerr(s, e));
      const p = await cachedPeer(user).catch(() => undefined); if (p) setPeer(mkPeer(p));
      setLoaded(true);
    }
  };
  const pubCheck = () => { pubOf(user).then(() => setNoKey(false)).catch((e) => { if ((e as any)?.code === 'no_key') setNoKey(true); }); };
  useEffect(() => { if (key.st === 'ready') { setLoaded(false); first(); } }, [key.st, user]);
  const poll = async () => {
    if (busy.current || !loaded || err || key.st !== 'ready') return; busy.current = true;
    try { if (++tick.current % 20 === 0) await apply(await Api.req('GET', base), true); else await apply(await Api.req('GET', `${base}?since=${Math.max(0, since.current - 2000)}`), false); } catch {} finally { busy.current = false; }
  };
  usePoll(poll, 3000);
  const loadOlder = async () => {
    const f = msgs[0]; if (!more || older || !f) return; setOlder(true);
    try {
      const j = srvMore.current || msgs.length < 60 ? await Api.req('GET', `${base}?before=${f.id}`).catch(() => null) : null;
      const srv = arr(j?.items); save(srv); srvMore.current = j?.more === true;
      const local = await localBefore(f.vis); const lo = srvMore.current && srv.length ? Math.min(...srv.map((x: any) => Number(x.vis) || 0)) : 0;
      const rows = new Map<number, any>(); for (const x of local.rows) if (x.vis >= lo) rows.set(x.id, x); for (const x of srv) rows.set(Number(x.id), x);
      const l = await Promise.all([...rows.values()].map(mkMsg)); anchor.current = box.current?.scrollHeight ?? null;
      setMsgs((c) => { const m = new Map(c.map((x) => [x.id, x])); l.forEach((x) => m.set(x.id, x)); return sortMsgs([...m.values()]); }); setMore(srvMore.current || local.more);
    } catch (e) { toast(cerr(s, e), { bad: true }); }
    setOlder(false);
  };
  // pesan yang gemboknya baru lewat: muat ulang agar envelope-nya datang
  const unlockAt = useMemo(() => Math.min(Infinity, ...msgs.filter((m) => m.lockUntil > 0 && !m.hasEnv && !m.mine).map((m) => m.lockUntil)), [msgs]);
  useEffect(() => { if (unlockAt !== Infinity && now >= unlockAt) poll(); }, [now >= unlockAt]);

  const react = useMemo(() => { const o = new Map<number, { me?: string; peer?: string }>(); for (const m of [...msgs, ...pend]) if (m.kind === 'react' && m.body?.t === 'react') { const e = o.get(m.body.target) ?? {}; if (m.mine) e.me = m.body.emoji; else e.peer = m.body.emoji; o.set(m.body.target, e); } return o; }, [msgs, pend.map((m) => m.k).join()]);
  const vis = useMemo(() => [...msgs.filter((m) => m.kind !== 'react' && !isGone(m, now) || (m.gone && m.kind !== 'react')), ...pend.filter((m) => m.kind !== 'react')], [msgs, pend.map((m) => `${m.k}${m.st}`).join(), Math.floor(now / 1000)]);

  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    if (anchor.current != null) { el.scrollTop += el.scrollHeight - anchor.current; anchor.current = null; return; }
    const last = vis[vis.length - 1], k = last ? `${last.id}:${last.k ?? ''}` : '';
    if (k === prevKey.current && !want.current) return;
    const grew = k !== prevKey.current; prevKey.current = k;
    if (want.current || stick.current || last?.mine) { el.scrollTop = el.scrollHeight; want.current = false; setBelow(false); } else if (grew) setBelow(true);
  }, [vis.length, vis[vis.length - 1]?.id, loaded]);
  useLayoutEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [vv.h]);
  const onScroll = () => { const el = box.current!; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; if (stick.current) setBelow(false); if (el.scrollTop < 80 && more && !older) loadOlder(); };
  useEffect(() => { const v = window.visualViewport; if (!v) return; const f = () => setVv({ h: Math.round(v.height), top: Math.round(v.offsetTop) }); f(); v.addEventListener('resize', f); v.addEventListener('scroll', f); return () => { v.removeEventListener('resize', f); v.removeEventListener('scroll', f); }; }, []);
  useLayoutEffect(() => { const el = ta.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 118)}px`; }, [text, loaded, can, byMe, rec]);

  // ----- kirim -----
  const lost = (e: unknown) => { const c = (e as any)?.code; if (c === 'blocked_by_me' || c === 'cant_message' || c === 'no_key') { if (c === 'no_key') setNoKey(true); Api.req('GET', `${base}?since=${Date.now()}`).then(meta).catch(() => {}); } };
  // pesan antre disimpan di perangkat oleh lib/outbox, jadi tetap ada walau halaman ditutup atau offline
  useEffect(() => {
    const a = O.subscribe(() => setOb((n) => n + 1));
    const b = O.onSent((peer, done, scheduled) => {
      if (peer !== user) return;
      if (scheduled) setSched((c) => sortMsgs([...c, done])); else setMsgs((c) => sortMsgs([...c.filter((x) => x.id !== done.id), done]));
    });
    O.setErrorHandler((e) => { toast(cerr(s, e), { bad: true }); lost(e); });
    O.flush();
    return () => { a(); b(); O.setErrorHandler(() => {}); };
  }, [user]);
  const enqueue = (kind: string, body: Body, o: Opts, bytes?: Uint8Array) => {
    if (kind !== 'react') want.current = true;
    O.add(user, kind, body, o, bytes).catch((e) => toast(cerr(s, e), { bad: true }));
  };
  const opts = (media: boolean): Opts | null => {
    const n = Date.now(), o: Opts = {};
    if (chips.at) { if (chips.at <= n + 3000) { toast(t('chat_e_bad_time'), { bad: true }); setChips((c) => ({ ...c, at: 0 })); return null; } o.at = chips.at; }
    if (chips.lock) { if (chips.lock <= n + 3000) { toast(t('chat_e_bad_time'), { bad: true }); setChips((c) => ({ ...c, lock: 0 })); return null; } o.lock_until = chips.lock; }
    if (chips.ttl) { const d = chips.ttl - (o.at ?? n); if (d < 10000 || d > 30 * 864e5) { toast(t('chat_e_bad_time'), { bad: true }); setChips((c) => ({ ...c, ttl: 0 })); return null; } o.ttl = d; }
    if (media && chips.once) o.once = true; return o;
  };
  const clearAfter = (media: boolean) => setChips((c) => ({ ttl: 0, lock: 0, at: 0, once: media ? false : c.once }));
  const submit = () => {
    const v = text.trim(); if (!v || v.length > MAXLEN || !can || byMe || noKey) return; const o = opts(false); if (!o) return;
    enqueue('text', { t: 'text', text: v, reply }, o); setText(''); setReply(null); clearAfter(false);
  };
  const sendImage = async (f?: File | null) => {
    if (!f) return; if (!can || byMe || noKey) return; const o = opts(true); if (!o) return;
    try {
      if (f.type.startsWith('video')) {
        toast(t('chat_video_prep')); const r = await prepVideo(f); const bytes = new Uint8Array(await r.blob.arrayBuffer());
        enqueue('video', { t: 'video', media: '', key: '', mime: r.blob.type || 'video/mp4', secs: r.secs, w: r.w, h: r.h, reply }, o, bytes); setReply(null); clearAfter(true); return;
      }
      const { blob } = await prepImage(f); const bmp = await createImageBitmap(blob); const w = bmp.width, h = bmp.height; bmp.close?.(); const bytes = new Uint8Array(await blob.arrayBuffer());
      enqueue('image', { t: 'image', media: '', key: '', mime: blob.type || 'image/jpeg', w, h, reply }, o, bytes); setReply(null); clearAfter(true);
    } catch (e) { toast(t((e as any)?.message === 'too_big' ? 'chat_e_too_big' : 'chat_e_bad_file'), { bad: true }); }
  };
  const audLen = (f: Blob) => new Promise<number>((res) => { const u = URL.createObjectURL(f), a = new Audio(); a.preload = 'metadata'; const d = (v: number) => { URL.revokeObjectURL(u); res(v); }; a.onloadedmetadata = () => d(isFinite(a.duration) ? Math.round(a.duration) : 0); a.onerror = () => d(0); a.src = u; });
  const sendAudio = async (f?: File | null) => {
    if (!f || !can || byMe || noKey) return; const o = opts(true); if (!o) return;
    const secs = await audLen(f); const kecil = await perluKompres(secs, f.size, 4 * 1024 * 1024 - 64) ? await prepAudio(f) : null; const isi: Blob = kecil?.blob ?? f;
    if (isi.size > 4 * 1024 * 1024 - 64) { toast(t('chat_e_too_big'), { bad: true }); return; }
    const bytes = new Uint8Array(await isi.arrayBuffer());
    enqueue('audio', { t: 'audio', media: '', key: '', mime: isi.type || 'audio/mpeg', name: f.name.slice(0, 80), secs, reply }, o, bytes); setReply(null); clearAfter(true);
  };
  const startRec = async () => {
    if (!can || byMe || noKey) return; const MR = (window as any).MediaRecorder; if (!MR || !navigator.mediaDevices?.getUserMedia) { toast(t('chat_e_no_mic'), { bad: true }); return; }
    let st: MediaStream; try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast(t('chat_e_no_mic'), { bad: true }); return; }
    const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((x) => MR.isTypeSupported?.(x)) || ''; const mr: MediaRecorder = new MR(st, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    const chunks: Blob[] = [], amp: number[] = [], t0 = Date.now(); let ctx: AudioContext | null = null, an: AnalyserNode | null = null, go = false;
    try { ctx = new ((window as any).AudioContext || (window as any).webkitAudioContext)(); an = ctx!.createAnalyser(); an.fftSize = 512; ctx!.createMediaStreamSource(st).connect(an); } catch {}
    const buf = new Uint8Array(512), samp = setInterval(() => { if (!an) return; an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); amp.push(m / 128); }, 100);
    const tm = setInterval(() => { const sec = Math.floor((Date.now() - t0) / 1000); setRec({ secs: sec }); if (sec >= 900) recR.current?.stop(true); }, 250);
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = async () => {
      clearInterval(samp); clearInterval(tm); st.getTracks().forEach((x) => x.stop()); ctx?.close().catch(() => {}); setRec(null); recR.current = null; if (!go) return;
      const secs = Math.max(1, Math.round((Date.now() - t0) / 1000)), blob = new Blob(chunks, { type: (mr.mimeType || mime || 'audio/webm').split(';')[0] }), o = opts(true); if (!o) return;
      const wave = Array.from({ length: 40 }, (_, i) => { const a = Math.floor((i * amp.length) / 40), z = Math.max(a + 1, Math.floor(((i + 1) * amp.length) / 40)); let m = 0; for (let j = a; j < z && j < amp.length; j++) m = Math.max(m, amp[j]); return Math.min(31, Math.round(Math.sqrt(m) * 31)); });
      const bytes = new Uint8Array(await blob.arrayBuffer()); if (bytes.length > 4 * 1024 * 1024 - 64) { toast(t('chat_e_too_big'), { bad: true }); return; }
      enqueue('voice', { t: 'voice', media: '', key: '', mime: blob.type, secs, wave, reply }, o, bytes); setReply(null); clearAfter(true);
    };
    recR.current = { stop: (send) => { go = send; if (mr.state !== 'inactive') mr.stop(); } }; mr.start(); setRec({ secs: 0 });
  };
  useEffect(() => () => recR.current?.stop(false), []);
  const retry = (m: Msg) => m.k && O.retry(m.k);
  const discard = (m: Msg) => { if (m.k) O.drop(m.k); };

  // ----- aksi pesan -----
  const quoteText = (m: Msg) => (m.once ? t('chat_once_p') : snippet(m.body, s));
  const toQ = (m: Msg): Q => ({ id: m.id, text: clip(quoteText(m), 140), mine: m.mine });
  const doReact = (m: Msg, e: string) => { const cur = react.get(m.id)?.me; enqueue('react', reactBody(m.id, cur === e ? '' : e), {}); };
  const actions = async (m: Msg) => {
    if (m.st === 'sending') { // masih antre (belum ada internet): bisa dibatalkan
      const v = await sheet<string>((close) => <div><button className="tap opt" style={{ color: 'var(--heart)' }} onClick={() => close('del')}><TrashIc size={22} color="var(--heart)" /><span style={{ flex: 1 }}>{t('chat_delete')}</span></button></div>);
      if (v === 'del') discard(m); return;
    }
    if (m.gone || !m.id || m.st || (!m.body && !m.once)) return; const cur = react.get(m.id)?.me; const tx = m.body?.t === 'text' ? m.body.text : '';
    const v = await sheet<string>((close) => <div>
      <div className="sh-n" style={{ margin: '0 0 12px 4px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{clip(quoteText(m), 90)}</div>
      <ReactBar cur={cur} moreLabel={t('chat_react_more')} pick={(e) => close(`r:${e}`)}>
      <button className="tap opt" onClick={() => close('reply')}><ReplyIc size={22} /><span style={{ flex: 1 }}>{t('chat_reply')}</span></button>
      {tx ? <button className="tap opt" onClick={() => close('copy')}><Icon n="content_copy_rounded" size={22} /><span style={{ flex: 1 }}>{t('chat_copy')}</span></button> : null}</ReactBar></div>);
    if (v === 'reply') { setReply(toQ(m)); ta.current?.focus(); } else if (v === 'copy') toast(t((await copyText(tx)) ? 'chat_copied' : 'e_server')); else if (v?.startsWith('r:')) doReact(m, v.slice(2));
  };
  const hold = (m: Msg) => ({
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!sel && m.id) setSel(new Set([m.id])); },
    onPointerDown: (e: React.PointerEvent) => { held.current = false; if (e.pointerType === 'mouse' || !m.id) return; clearTimeout(press.current); press.current = setTimeout(() => { held.current = true; try { navigator.vibrate?.(8); } catch {} if (!sel) setSel(new Set([m.id])); }, 420); },
    onPointerUp: () => clearTimeout(press.current), onPointerCancel: () => clearTimeout(press.current), onPointerLeave: () => clearTimeout(press.current),
  });
  const tap = (m: Msg) => { if (held.current) { held.current = false; return; } if (m.st === 'failed') { retry(m); return; } if (sel) { if (m.id) setSel((c) => { const x = new Set(c); x.has(m.id) ? x.delete(m.id) : x.add(m.id); return x.size ? x : null; }); } else actions(m); };
  const jump = (id: number) => { const el = box.current?.querySelector(`[data-mid="${id}"]`); if (!el) return; el.scrollIntoView({ block: 'center', behavior: 'smooth' }); setFlash(id); setTimeout(() => setFlash((c) => (c === id ? 0 : c)), 1300); };
  const delSel = async () => {
    if (!sel?.size) return; const ids = [...sel], mine = ids.every((i) => msgs.find((m) => m.id === i)?.mine);
    const v = await sheet<string>((close) => <div><div className="sh-t" style={{ marginBottom: 12 }}>{t('chat_del_msgs_q').replace('{n}', `${ids.length}`)}</div>
      <button className="tap opt" style={{ color: 'var(--heart)' }} onClick={() => close('me')}><TrashIc size={22} color="var(--heart)" /><span style={{ flex: 1 }}>{t('chat_del_me')}</span></button>
      {mine ? <button className="tap opt" style={{ color: 'var(--heart)' }} onClick={() => close('all')}><TrashIc size={22} color="var(--heart)" /><span style={{ flex: 1 }}>{t('chat_del_all')}</span></button> : null}
      <button className="tap opt" onClick={() => close()}><span style={{ flex: 1 }}>{t('cancel')}</span></button></div>);
    if (!v) return;
    try {
      await post('/chats/messages/delete', { ids, scope: v });
      if (v === 'me') H.forget(meName(), user, ids).catch(() => {});
      setMsgs((c) => (v === 'me' ? c.filter((m) => !ids.includes(m.id)) : c.map((m) => (ids.includes(m.id) ? { ...m, gone: true, goneAt: Date.now(), body: null } : m)))); setSel(null); toast(t('chat_deleted'));
    } catch (e) { toast(cerr(s, e), { bad: true }); }
  };
  const cancelSched = async (m: Msg) => { try { await Api.req('DELETE', `/chats/scheduled/${m.id}`); setSched((c) => c.filter((x) => x.id !== m.id)); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  const unblock = async () => { try { await Api.req('DELETE', `/users/${cu(user)}/block`); setByMe(false); Api.req('GET', `${base}?since=${Date.now()}`).then(meta).catch(() => {}); toast(t('chat_unblocked')); } catch (e) { toast(cerr(s, e), { bad: true }); } };
  const menu = async () => {
    const v = await sheet<string>((close) => <div><div className="sh-t" style={{ marginBottom: 12 }}>@{peer?.username ?? user}</div>
      <button className="tap opt" onClick={() => close('log')}><Icon n="history_rounded" size={22} /><span style={{ flex: 1 }}>{t('call_history')}</span></button>
      <button className="tap opt" onClick={() => close('set')}><Icon n="tune_rounded" size={22} /><span style={{ flex: 1 }}>{t('chat_settings')}</span></button>
      <button className="tap opt" onClick={() => close('del')}><TrashIc size={22} /><span style={{ flex: 1 }}>{t('chat_delete')}</span></button></div>);
    if (v === 'log') r.push(`/calls?u=${cu(uname)}`); else if (v === 'set') r.push(`/chat/${cu(user)}/settings`); else if (v === 'del') setSel(new Set());
  };
  const plus = async () => {
    const it = (k: string, ic: React.ReactNode, l: string) => <button key={k} className="tap opt" onClick={() => close_(k)}>{ic}<span style={{ flex: 1 }}>{t(l)}</span></button>; let close_: (v?: string) => void = () => {};
    const v = await sheet<string>((close) => { close_ = close; return <div><div className="sh-t" style={{ marginBottom: 12 }}>{t('chat_plus')}</div>
      {it('cam', <Icon n="photo_camera_outlined" size={22} />, 'chat_m_cam')}{it('gal', <Icon n="photo_library_outlined" size={22} />, 'chat_m_gal')}{it('aud', <Icon n="audio_file_outlined" size={22} />, 'chat_m_aud')}
      {it('ttl', <TtlIc />, 'chat_m_ttl')}{it('lock', <LockIc size={22} />, 'chat_m_lock')}{it('at', <Icon n="event_rounded" size={22} />, 'chat_m_at')}{it('once', <OnceIc />, 'chat_m_once')}</div>; });
    if (v === 'cam') fCam.current?.click(); else if (v === 'gal') fGal.current?.click(); else if (v === 'aud') fAud.current?.click(); else if (v === 'once') setChips((c) => ({ ...c, once: !c.once }));
    else if (v === 'ttl' || v === 'lock' || v === 'at') { const w = await pickTime(t(`chat_m_${v}`), t(`chat_h_${v}`)); if (w) setChips((c) => ({ ...c, [v]: w })); }
  };
  const dial = () => {
    if (byMe || !can || noKey) { toast(t(byMe ? 'chat_e_blocked_by_me' : noKey ? 'chat_e_no_key' : 'chat_e_cant_message'), { bad: true }); return; }
    startCall({ username: uname, name, avatar: peer?.avatar ?? null }).catch((e) => toast(cerr(s, e), { bad: true }));
  };
  const back = () => (history.length > 1 ? r.back() : r.push('/chat'));

  const name = peer?.name ?? user, uname = peer?.username ?? user, len = text.length, ok = text.trim().length > 0 && len <= MAXLEN;
  const head = sel ? <div className="topbar" style={{ paddingRight: 6, flex: 'none' }}><IconBtn n="close_rounded" onClick={() => setSel(null)} label={t('cancel')} /><b style={{ flex: 1, fontSize: 17 }}>{t('chat_n_sel').replace('{n}', `${sel.size}`)}</b>
    <button className="tap ibtn" aria-label={t('chat_delete')} disabled={!sel.size} style={{ opacity: sel.size ? 1 : .4 }} onClick={delSel}><TrashIc size={24} color="var(--heart)" /></button></div>
    : <div className="topbar" style={{ paddingRight: 2, flex: 'none' }}>
      <IconBtn n="arrow_back_ios_new_rounded" onClick={back} label={t('chat_back')} />
      <Link href={`/@${uname}`} className="tap row2" style={{ flex: 1, minWidth: 0, gap: 10, textDecoration: 'none', color: 'inherit', textAlign: 'left' }}>
        <Avatar url={peer?.avatar} name={name} size={38} />
        <div style={{ minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center' }}><b style={{ fontSize: 16, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</b>{peer?.verified ? <Verified u={uname} /> : null}</div>
          {peer?.online && s.online ? <div style={{ fontSize: 12.5, fontWeight: 700, color: '#16a34a' }}>{t('chat_online')}</div> : null}</div></Link>
      {CALLS_ENABLED ? <button className="tap" aria-label={t('chat_call')} onClick={dial} style={{ display: 'grid', justifyItems: 'center', gap: 1, padding: '2px 8px', fontSize: 10, fontWeight: 700 }}><PhoneIc />{t('chat_call')}</button> : null}
      <IconBtn n="more_vert_rounded" onClick={menu} label={t('chat_menu')} /></div>;

  const bar = (children: React.ReactNode) => <div className="row2" style={{ justifyContent: 'center', gap: 12, padding: '14px 16px', margin: '6px 12px calc(10px + env(safe-area-inset-bottom))', borderRadius: 22, background: 'var(--soft)', color: 'var(--sub)', fontSize: 14, fontWeight: 600, textAlign: 'center' }}>{children}</div>;
  const chip = (k: keyof Chips, ic: React.ReactNode, label: string) => <span key={k} className="row2" style={{ gap: 6, padding: '6px 6px 6px 12px', borderRadius: 16, background: 'var(--soft)', fontSize: 12.5, fontWeight: 700, maxWidth: '100%' }}>{ic}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
    <button className="tap" aria-label={t('cancel')} onClick={() => setChips((c) => ({ ...c, [k]: k === 'once' ? false : 0 }))} style={{ width: 24, height: 24, display: 'grid', placeItems: 'center' }}><Icon n="close_rounded" size={16} /></button></span>;
  const dt = (ms: number) => new Date(ms).toLocaleString(loc(s.lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const composer = byMe ? bar(<><BlockIc size={18} /><span style={{ flex: 1, textAlign: 'left' }}>{t('chat_blocked_bar')}</span><button className="tap" style={{ padding: '9px 14px', borderRadius: 18, background: 'var(--ink)', color: 'var(--bg)', fontWeight: 800, fontSize: 13 }} onClick={unblock}>{t('chat_unblock_btn')}</button></>)
    : noKey ? bar(<span>{t('chat_no_key').replace('{n}', name)}</span>) : !can ? bar(<span>{t('chat_cant_bar')}</span>)
    : <div style={{ padding: '6px 12px calc(10px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--hair)' }}>
      {reply ? <div className="row2" style={{ gap: 10, padding: '8px 8px 8px 14px', marginBottom: 8, borderRadius: 18, background: 'var(--soft)', borderLeft: '3px solid var(--brand)' }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--brand)' }}>{t('chat_replying').replace('{n}', reply.mine ? t('chat_you') : name)}</div>
          <div style={{ fontSize: 13.5, color: 'var(--sub)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{reply.text}</div></div>
        <IconBtn n="close_rounded" label={t('chat_reply_cancel')} onClick={() => setReply(null)} /></div> : null}
      {chips.ttl || chips.lock || chips.at || chips.once ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {chips.at ? chip('at', <Icon n="event_rounded" size={16} />, t('chat_c_at').replace('{d}', dt(chips.at))) : null}{chips.lock ? chip('lock', <LockIc size={16} />, t('chat_c_lock').replace('{d}', dt(chips.lock))) : null}
        {chips.ttl ? chip('ttl', <TtlIc size={16} />, t('chat_c_ttl').replace('{d}', dt(chips.ttl))) : null}{chips.once ? chip('once', <OnceIc size={16} />, t('chat_c_once')) : null}</div> : null}
      {len > 1800 ? <div style={{ textAlign: 'right', fontSize: 11.5, fontWeight: 700, padding: '0 10px 4px', color: len >= MAXLEN ? 'var(--heart)' : 'var(--sub)' }}>{len}/{MAXLEN}</div> : null}
      {rec ? <div className="row2" style={{ gap: 10 }}>
        <button className="tap" aria-label={t('cancel')} onClick={() => recR.current?.stop(false)} style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--soft)', display: 'grid', placeItems: 'center' }}><TrashIc size={22} color="var(--heart)" /></button>
        <div className="row2" style={{ flex: 1, height: 46, borderRadius: 23, background: 'var(--soft)', padding: '0 18px', gap: 10, fontWeight: 700 }}><i style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--heart)', animation: 'pop .9s infinite alternate' }} />{mmss(rec.secs)}<span style={{ color: 'var(--sub)', fontWeight: 600, fontSize: 13 }}>{t('chat_recording')}</span></div>
        <button className="tap" aria-label={t('chat_send')} onClick={() => recR.current?.stop(true)} style={{ width: 46, height: 46, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--brand)', color: '#fff' }}><Icon n="arrow_upward_rounded" size={22} /></button></div>
      : <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
        <button className="tap" aria-label={t('chat_plus')} onClick={plus} style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--soft)', display: 'grid', placeItems: 'center', flex: 'none' }}><Icon n="add_rounded" size={26} /></button>
        <div style={{ flex: 1, minWidth: 0, background: 'var(--soft)', borderRadius: 24, padding: '0 18px', display: 'flex' }}>
          <LinkArea ref={ta} rows={1} value={text} maxLength={MAXLEN} placeholder={t('chat_ph')} aria-label={t('chat_ph')} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(hover:hover) and (pointer:fine)').matches) { e.preventDefault(); submit(); } }}
            style={{ flex: 1, minWidth: 0, width: '100%', border: 0, outline: 'none', background: 'none', resize: 'none', font: 'inherit', fontSize: 16, lineHeight: '22px', padding: '11px 0', color: 'inherit', maxHeight: 118 }} /></div>
        {ok ? <button className="tap" aria-label={t('chat_send')} onPointerDown={(e) => e.preventDefault()} onClick={submit} style={{ width: 46, height: 46, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--brand)', color: '#fff', flex: 'none' }}><Icon n="arrow_upward_rounded" size={22} /></button>
          : <button className="tap" aria-label={t('chat_mic')} onClick={startRec} style={{ width: 46, height: 46, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'var(--soft)', flex: 'none' }}><Icon n="mic_rounded" size={24} /></button>}</div>}
      <input ref={fCam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { sendImage(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={fGal} type="file" accept="image/*,video/*" hidden onChange={(e) => { sendImage(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={fAud} type="file" accept="audio/*" hidden onChange={(e) => { sendAudio(e.target.files?.[0]); e.target.value = ''; }} /></div>;

  const quote = (m: Msg, q: Q) => { const qm = m.mine ? q.mine : !q.mine; return <div onClick={(e) => { e.stopPropagation(); q.id && jump(q.id); }} role="button" style={{ margin: '-2px -6px 6px', padding: '6px 10px', borderRadius: 12, borderLeft: '3px solid currentColor', background: m.mine ? 'color-mix(in srgb, var(--bg) 16%, transparent)' : 'color-mix(in srgb, var(--ink) 8%, transparent)', cursor: 'pointer', fontSize: 13.5, lineHeight: 1.3 }}>
    <div style={{ fontWeight: 800, opacity: .8, fontSize: 12 }}>{qm ? t('chat_you') : name}</div><div style={{ opacity: .85, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{clip(q.text, 160)}</div></div>; };
  const content = (m: Msg): { node: React.ReactNode; bare?: boolean } => {
    const b = m.body, mine = m.mine;
    if (m.gone) return { node: <div className="row2" style={{ gap: 10 }}><TrashIc size={20} /><div><div style={{ fontStyle: 'italic' }}>{t('chat_gone')}</div>{m.goneAt ? <div style={{ fontSize: 12, opacity: .8 }}>{t('chat_gone_at').replace('{t}', hm(m.goneAt, s.lang))}</div> : null}</div></div> };
    if (m.once) return mine ? { node: <div className="row2" style={{ gap: 10 }}><OnceIc size={22} /><div><div style={{ fontWeight: 700 }}>{t('chat_once_p')}</div><div style={{ fontSize: 12, opacity: .8 }}>{t(m.opened ? 'chat_once_opened' : 'chat_once_unopened')}</div></div></div> }
      : { node: <div className="row2" style={{ gap: 10 }}><OnceIc size={24} /><div><div style={{ fontWeight: 700 }}>{t(m.opened ? 'chat_once_done' : 'chat_once_card')}</div>{m.opened ? null : <div style={{ fontSize: 12.5, opacity: .85 }}>{t('chat_once_app')}</div>}</div></div> };
    if (m.lockUntil > now && !b) return { node: <div className="row2" style={{ gap: 10 }}><span style={{ width: 34, height: 34, borderRadius: '50%', background: 'color-mix(in srgb, var(--ink) 12%, transparent)', display: 'grid', placeItems: 'center' }}><LockIc size={18} /></span><div><div style={{ fontWeight: 700 }}>{t('chat_locked')}</div><div style={{ fontSize: 12, opacity: .85 }}>{t('chat_locked_until').replace('{t}', dt(m.lockUntil))}</div></div></div> };
    if (!b) return { node: <span style={{ fontStyle: 'italic' }}>{t('chat_undecryptable')}</span> };
    const rp = 'reply' in b && b.reply ? quote(m, b.reply) : null;
    if (b.t === 'text') return onlyEmoji(b.text) && !rp ? { bare: true, node: <span style={{ fontSize: 44, lineHeight: 1.15 }}>{b.text}</span> } : { node: <>{rp}<MentionText text={b.text} hideQuote style={{ fontSize: 15.5, lineHeight: 1.4 }} />{firstUrl(b.text) ? <div className="cembed"><PostMedia text={b.text} /></div> : null}</> };
    if (b.t === 'video') return { bare: !rp, node: <>{rp}<EncVid b={b} /></> };
    if (b.t === 'image') return { bare: !rp, node: <>{rp}<EncImg b={b} mine={mine} onOpen={setLb} /></> };
    if (b.t === 'audio' || b.t === 'voice') return { node: <>{rp}<AudioPill b={b} mine={mine} /></> };
    return { node: null };
  };

  const body = () => {
    if (!loaded) return <div aria-busy="true" style={{ padding: 14, display: 'grid', gap: 10 }}>{[['58%', 0], ['40%', 1], ['66%', 1], ['34%', 0], ['52%', 1]].map(([w, m], i) => <div key={i} style={{ display: 'flex', justifyContent: m ? 'flex-end' : 'flex-start' }}><Sk w={w as string} h={i % 2 ? 40 : 54} r={20} /></div>)}</div>;
    if (err) return <Empty icon="cloud_off_rounded" text={err} action={<button className="tap pbtn" style={{ width: 160 }} onClick={() => { setErr(null); setLoaded(false); first(); }}>{t('retry')}</button>} />;
    const schedBox = sched.length ? <div style={{ margin: '4px 0 12px', padding: '10px 12px', borderRadius: 20, background: 'var(--soft)' }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--sub)', margin: '0 0 6px 4px' }}>{t('chat_sched')}</div>
      {sched.map((m) => <div key={m.id} className="row2" style={{ gap: 10, padding: '6px 4px' }}><Icon n="event_rounded" size={18} color="var(--sub)" /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.body ? snippet(m.body, s) : t('chat_undecryptable')}</div><div className="hsub">{dt(m.vis)}</div></div>
        <button className="tap" onClick={() => cancelSched(m)} style={{ padding: '7px 12px', borderRadius: 16, background: 'var(--bg)', fontWeight: 700, fontSize: 12.5 }}>{t('cancel')}</button></div>)}</div> : null;
    if (!vis.length && !schedBox) return <div className="empty" style={{ minHeight: '100%', justifyContent: 'center' }}><Avatar url={peer?.avatar} name={name} size={76} /><b style={{ color: 'var(--ink)', fontSize: 18 }}>{name}</b><div>{t('chat_start_with').replace('{n}', name)}<br />{t('chat_start_hint')}</div></div>;
    return <div style={{ padding: '8px 14px 12px' }}>{schedBox}
      {more ? <div style={{ textAlign: 'center', padding: '6px 0 10px' }}><button className="tap" disabled={older} onClick={loadOlder} style={{ padding: '8px 16px', borderRadius: 18, background: 'var(--soft)', color: 'var(--sub)', fontWeight: 700, fontSize: 13 }}>{older ? <span className="spin" style={{ width: 14, height: 14, display: 'inline-block' }} /> : t('chat_older')}</button></div> : null}
      {vis.map((m, i) => {
        const pv = vis[i - 1], nx = vis[i + 1], newDay = !pv || dayKey(pv.vis) !== dayKey(m.vis), nxDay = !nx || dayKey(nx.vis) !== dayKey(m.vis);
        const head1 = newDay || pv.mine !== m.mine || m.vis - pv.vis > 300000, tail = nxDay || nx.mine !== m.mine || nx.vis - m.vis > 300000;
        const today = dayKey(Date.now()), dl = dayKey(m.vis) === today ? t('chat_today') : dayKey(m.vis) === dayKey(Date.now() - 864e5) ? t('chat_yesterday') : new Date(m.vis).toLocaleDateString(loc(s.lang), { weekday: 'long', day: 'numeric', month: 'long', year: new Date(m.vis).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
        const R = 20, T = 6, mine = m.mine, badm = m.st === 'failed', c = content(m), plain = m.gone || (!!m.once && !mine) || !m.body || (m.lockUntil > now && !m.body);
        const bubble: React.CSSProperties = c.bare ? { padding: 0, background: 'none', color: 'inherit' } : { maxWidth: sel ? '78%' : '100%', minWidth: 0, padding: '9px 14px', fontSize: 15.5, lineHeight: 1.4, borderRadius: mine ? `${R}px ${R}px ${tail ? T : R}px ${R}px` : `${R}px ${R}px ${R}px ${tail ? T : R}px`, background: plain ? 'var(--soft)' : mine ? 'var(--ink)' : 'var(--soft)', color: plain ? 'var(--ink)' : mine ? 'var(--bg)' : 'var(--ink)', overflowWrap: 'anywhere' };
        const rx = m.id ? react.get(m.id) : undefined, emo = [rx?.peer, rx?.me].filter(Boolean) as string[], chosen = !!sel?.has(m.id), tk = mine && !m.st ? tickOf(m, rd.delivered, rd.read) : 0;
        return <div key={m.k ? `p${m.k}` : m.id}>
          {newDay ? <div style={{ textAlign: 'center', margin: i ? '16px 0 8px' : '4px 0 8px' }}><span style={{ background: 'var(--soft)', color: 'var(--sub)', fontSize: 12, fontWeight: 700, padding: '4px 12px', borderRadius: 12 }}>{dl} {hm(m.vis, s.lang)}</span></div> : null}
          <div className="cmsg row2" data-mid={m.id || undefined} onClick={sel ? () => tap(m) : undefined} style={{ gap: 10, marginTop: head1 && !newDay && i ? 10 : 2, justifyContent: mine ? 'flex-end' : 'flex-start', alignItems: 'flex-start' }}>
            {sel ? <span role="checkbox" aria-checked={chosen} style={{ width: 24, height: 24, borderRadius: '50%', flex: 'none', alignSelf: 'center', border: `2px solid ${chosen ? 'var(--brand)' : 'var(--sub)'}`, background: chosen ? 'var(--brand)' : 'transparent', display: 'grid', placeItems: 'center', color: '#fff', order: -1 }}>{chosen ? <Icon n="check_rounded" size={16} /> : null}</span> : null}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', minWidth: 0, maxWidth: sel ? '100%' : '78%', flex: sel ? 1 : undefined }}>
              <div className={`cb${mine && !plain ? ' cmine' : ''}`} style={{ ...bubble, position: 'relative', boxShadow: flash === m.id && m.id ? '0 0 0 3px color-mix(in srgb, var(--brand) 45%, transparent)' : badm ? 'inset 0 0 0 1.5px var(--heart)' : 'none', marginBottom: emo.length ? 10 : 0, cursor: 'pointer' }}
                {...(sel ? {} : hold(m))} onClick={sel ? undefined : () => tap(m)}>
                {c.node}
                {emo.length ? <span aria-label={emo.join(' ')} style={{ position: 'absolute', bottom: -12, [mine ? 'left' : 'right']: 8, display: 'flex', gap: 2, padding: '1px 5px', borderRadius: 11, background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.28)', fontSize: 14, lineHeight: '20px' }}>{emo.map((e, k) => <span key={k}>{e}</span>)}</span> : null}</div>
              {m.expires > now && !m.gone ? <div className="row2" style={{ gap: 4, margin: '4px 6px 0', fontSize: 11.5, color: 'var(--sub)', fontWeight: 600 }}><TtlIc size={13} />{t('chat_expires').replace('{d}', dur(m.expires - now, t))}</div> : null}
              {m.lockUntil > now && m.body && mine ? <div className="row2" style={{ gap: 4, margin: '4px 6px 0', fontSize: 11.5, color: 'var(--sub)', fontWeight: 600 }}><LockIc size={13} />{t('chat_locked_until').replace('{t}', dt(m.lockUntil))}</div> : null}
              {tail || m.st ? <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '3px 4px 0', fontSize: 11.5, color: badm ? 'var(--heart)' : 'var(--sub)', fontWeight: 600 }}>
                {m.st === 'sending' ? <><span>{hm(m.vis, s.lang)}</span><span aria-label={t('chat_sending')} title={t('chat_sending')} style={{ display: 'grid' }}><Icon n="schedule_rounded" size={13} /></span></> : badm ? <><span>{t('chat_failed')}</span><button className="tap" style={{ fontWeight: 800, textDecoration: 'underline' }} onClick={() => retry(m)}>{t('chat_retry')}</button><button className="tap" style={{ fontWeight: 800, textDecoration: 'underline' }} onClick={() => discard(m)}>{t('chat_discard')}</button></>
                  : <><span>{hm(m.vis, s.lang)}</span>{tk ? <Ticks n={tk as 1 | 2 | 3} /> : null}</>}</div> : null}</div></div></div>;
      })}</div>;
  };

  return <div className="app" style={{ position: 'fixed', left: 0, right: 0, top: vv.h ? vv.top : 0, ...(vv.h ? { height: vv.h } : { bottom: 0 }), minHeight: 0 }}>
    {head}
    <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
      <div ref={box} onScroll={onScroll} style={{ position: 'absolute', inset: 0, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain' }}>{body()}</div>
      {below ? <button className="tap" onClick={() => { const el = box.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); setBelow(false); }} style={{ position: 'absolute', bottom: 12, left: '50%', transform: 'translateX(-50%)', padding: '9px 16px', borderRadius: 20, background: 'var(--brand)', color: '#fff', fontWeight: 800, fontSize: 13.5, boxShadow: '0 6px 18px rgba(0,0,0,.28)', whiteSpace: 'nowrap' }}>{t('chat_new_below')} ↓</button> : null}</div>
    {loaded && !err && !sel ? composer : null}
    {lb ? <Lightbox url={lb} close={() => setLb('')} /> : null}
  </div>;
}

export function ChatScreen({ user }: { user: string }) {
  const s = useStore(); const r = useRouter();
  if (s.ready && !s.me) return <Screen title={s.t('chat_tab')}><Empty icon="person_outline_rounded" text={`${s.t('guest')}\n${s.t('guest_note')}`} action={<button className="tap pbtn" style={{ width: 200 }} onClick={() => r.push('/login')}>{s.t('login')}</button>} /></Screen>;
  if (!s.ready || !s.me) return <Screen title={s.t('chat_tab')}><div /></Screen>;
  if (s.me.username === user) return <Screen title={s.t('chat_tab')}><Empty icon="info_outline_rounded" text={s.t('chat_self')} /></Screen>;
  return <KeyGate><Screen2 user={user} /></KeyGate>;
}
