'use client';
import { setClip } from '@/lib/clip';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Screen } from './shell';
import { Api, ApiErr, JeypOff, ls, store, useStore , tracks } from '@/lib/store';
import { API } from '@/lib/api';
import { HIcon, Icon } from './Icon';
import { ActBtn, FileBar } from './post';
import { CommentTile, Thread } from './cmt';
import { ORIGIN_URL } from '@/lib/links';
import { IconBtn, confirmDlg, sheet, toast } from './ui';

const fmtDate = (ms: number) => { try { return new Date(ms).toLocaleString(store.lang === 'en' ? 'en' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

export const jeypLink = (id: number) => `${ORIGIN_URL}/jeyp/${id}`;
/** Bagikan: judul + pemilik + tautan; bila perangkat tak bisa berbagi, tautan disalin. */
export async function shareJeyp(a: JeypItem) {
  const url = jeypLink(a.id);
  try { if (navigator.share) { await navigator.share({ text: `${a.title}\n${store.t('jeyp_by')} @${a.owner}\n\n${url}`, title: 'Hulhup' }); return; } throw 0; } catch (e) {
    if ((e as any)?.name === 'AbortError') return;
    try { await navigator.clipboard.writeText(url); } catch {} toast(store.t('link_copied'));
  }
}
export type JeypItem = { id: number; title: string; secs: number; fullSecs?: number; from?: number; to?: number; created: number; owner: string; name: string; mine: boolean; album: boolean; cover: boolean; saved: boolean; liked?: boolean; likes?: number; comments?: number; uses?: number; plays?: number };
const toItem = (e: any): JeypItem => (setClip(`/jeyp/${Number(e.id)}/file`, e.from, e.to), tracks.set(`/jeyp/${Number(e.id)}/file`, { title: `${e.title ?? ''}`, artist: `@${e.owner ?? ''}`, cover: e.cover === true ? `/jeyp/${Number(e.id)}/cover` : null }), {
  fullSecs: Number(e.full_secs ?? e.secs ?? 0), from: e.from, to: e.to, id: Number(e.id), title: `${e.title ?? ''}`, secs: Number(e.secs ?? 0), created: Number(e.created ?? 0), owner: `${e.owner ?? ''}`, name: `${e.name ?? ''}`, mine: e.mine === true, album: e.album === true, cover: e.cover === true, saved: e.saved === true, liked: e.liked === true, likes: Number(e.likes ?? 0), comments: Number(e.comments ?? 0), uses: Number(e.uses ?? 0), plays: Number(e.plays ?? 0) });

/** Hitung putar: antre di localStorage (id -> jumlah), kirim ulang saat online / app dibuka / Jeyp berikutnya. */
let flushing = false;
export async function flushPlays() {
  if (flushing || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  flushing = true;
  try {
    for (const id of Object.keys(ls.json<Record<string, number>>('jeyp_plays', {}))) {
      for (;;) {
        const q = ls.json<Record<string, number>>('jeyp_plays', {}); const c = q[id] || 0; if (c <= 0) { delete q[id]; ls.set('jeyp_plays', JSON.stringify(q)); break; }
        const n = Math.min(50, c); let drop = false;
        try { await Api.req('POST', `/jeyp/${id}/play`, { n }); drop = true; } catch (e) { if (e instanceof ApiErr) drop = true; else return; }
        const q2 = ls.json<Record<string, number>>('jeyp_plays', {}); const left = (q2[id] || 0) - n; if (left > 0) q2[id] = left; else delete q2[id]; ls.set('jeyp_plays', JSON.stringify(q2));
        if (!drop || left <= 0) break;
      }
    }
  } finally { flushing = false; }
}
export function countJeypPlay(id: number) {
  const q = ls.json<Record<string, number>>('jeyp_plays', {}); q[id] = (q[id] || 0) + 1; ls.set('jeyp_plays', JSON.stringify(q)); flushPlays();
}

/** Sheet komentar Jeyp: tampilan dan fitur sama dengan komentar post (balas, sorot, sematkan, hapus, ddouq). */
function JeypComments({ a, onCount, inline }: { a: JeypItem; onCount: (n: number) => void; inline?: boolean }) {
  const s = useStore(); const r = useRouter();
  const [items, setItems] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [txt, setTxt] = useState(''); const [busy, setBusy] = useState(false); const [replyTo, setReplyTo] = useState<any>(null); const autoTag = useRef('');
  const load = async () => { try { const j = await Api.req('GET', `/jeyp/${a.id}/comments`); setItems((Array.isArray(j.items) ? j.items : []).map((c: any) => ({ ...c }))); } catch (e) { if (!(e instanceof Error && e.message === 'network')) toast(store.err(e), { bad: true }); } setLoading(false); };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // balasan ddouq: polling cepat selama ada komentar yang sedang diproses, atau 25 dtk setelah menandai @ddouq
  const fastUntil = useRef(0); const itemsRef = useRef<any[]>([]); itemsRef.current = items; const polling = useRef(false);
  useEffect(() => {
    const t = setInterval(async () => {
      if (polling.current || document.visibilityState !== 'visible' || !(fastUntil.current > Date.now() || itemsRef.current.some((c) => c.ph))) return;
      polling.current = true; try { await load(); } catch {} polling.current = false;
    }, 700); return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    const b = txt.trim(); if (!b || b === autoTag.current.trim() || busy) return; if (!store.me) { r.push('/login'); return; } if (/@ddouq/i.test(b)) fastUntil.current = Date.now() + 25000; setBusy(true);
    try { const j = await Api.req('POST', `/jeyp/${a.id}/comments`, { text: b.slice(0, 500), parent: replyTo?.id }); setTxt(''); setReplyTo(null); autoTag.current = ''; if (j.comments != null) onCount(Number(j.comments)); await load(); } catch (e) { toast(store.err(e), { bad: true }); }
    setBusy(false);
  };
  const reply = (c: any) => { const tag = `@${c.username} `; const body = txt.startsWith(autoTag.current) ? txt.slice(autoTag.current.length) : txt; autoTag.current = tag; setTxt(tag + body); setReplyTo(c); };
  const del = async (c: any) => {
    if (!(await confirmDlg(s.t('delete'), s.t('delete_cmt_q'), s.t('delete'), true))) return;
    try { const j = await Api.req('DELETE', `/jeyp/comments/${c.id}`); if (replyTo?.id === c.id) setReplyTo(null); await load(); if (j?.comments != null) onCount(Number(j.comments)); } catch (e) { toast(store.err(e), { bad: true }); }
  };
  const pin = async (c: any) => { try { const j = await Api.req('POST', `/jeyp/comments/${c.id}/pin`); setItems((l) => l.map((e) => ({ ...e, pinned: e.id === c.id ? j.pinned === true : false }))); toast(s.t(j.pinned === true ? 'pinned' : 'unpin')); } catch (e) { toast(store.err(e), { bad: true }); } };
  const like = async (c: any) => { if (!store.me) { toast(s.t('need_login')); return; } try { const j = await Api.req('POST', `/jeyp/comments/${c.id}/like`); setItems((l) => l.map((e) => (e.id === c.id ? { ...e, liked: j.liked, likes: j.likes } : e))); } catch (e) { toast(store.err(e), { bad: true }); } };
  return <div style={{ padding: '4px 0 8px' }}>
    <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 10 }}>{s.t('comments')}</div>
    <div style={inline ? undefined : { maxHeight: '48vh', overflow: 'auto' }}>
      {!loading && !items.length ? <div style={{ color: 'var(--sub)', textAlign: 'center', padding: '24px 0' }}>{s.t('jeyp_cmt_empty')}</div> : null}
      <Thread cmts={items} tile={(c, d) => <CommentTile c={c} depth={d} postOwner={a.owner} onReply={() => reply(c)} onLike={() => like(c)} onDelete={() => del(c)} onPin={() => pin(c)} />} />
    </div>
    {replyTo ? <div className="row2" style={{ paddingTop: 8 }}><div className="rplsnip" style={{ flex: 1 }}><b>{s.t('replying').replace('{n}', `${replyTo.name}`)}</b><span>{String(replyTo.text ?? '').replace(/\s+/g, ' ').slice(0, 120) || '…'}</span></div>
      <button className="tap" aria-label="Batal" onClick={() => { if (txt.startsWith(autoTag.current)) setTxt(txt.slice(autoTag.current.length)); autoTag.current = ''; setReplyTo(null); }} style={{ color: 'var(--sub)' }}><Icon n="close_rounded" size={18} /></button></div> : null}
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, background: 'var(--soft)', borderRadius: 24, padding: '6px 6px 6px 14px' }}>
      <input value={txt} maxLength={500} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} placeholder={s.t('comment_ph')} style={{ flex: 1, minWidth: 0, border: 0, background: 'none', outline: 'none', fontSize: 15, color: 'var(--ink)', fontFamily: 'inherit' }} />
      <IconBtn n="send_rounded" onClick={send} />
    </div>
  </div>;
}
/** Muat daftar Jeyp (semua, atau milik satu akun lewat `by`). */
export async function loadJeyp(by: string | null, q: string, off: number, kind = 'all', lim = 20): Promise<{ items: JeypItem[]; next: number }> {
  const j = await Api.req('GET', `/jeyp?off=${off}&kind=${kind}&lim=${lim}${by ? `&by=${encodeURIComponent(by)}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
  return { items: (Array.isArray(j.items) ? j.items : []).map(toItem), next: Number(j.next) || 0 };
}
export async function removeJeyp(a: JeypItem): Promise<boolean> {
  if (!(await confirmDlg(store.t('jeyp_del'), store.t('jeyp_del_q'), store.t('jeyp_del'), true))) return false;
  try { await Api.req('DELETE', `/jeyp/${a.id}`); toast(store.t('jeyp_deleted')); return true; } catch (e) { toast(store.err(e), { bad: true }); return false; }
}

export function JeypRow({ a, onPick, onDelete, detail }: { a: JeypItem; onPick?: (a: JeypItem) => void; onDelete?: () => void; detail?: boolean }) {
  const s = useStore(); const r = useRouter(); const [saved, setSaved] = useState(a.saved); const [liked, setLiked] = useState(a.liked === true); const [likes, setLikes] = useState(a.likes ?? 0); const [cmts, setCmts] = useState(a.comments ?? 0); const [plays, setPlays] = useState(a.plays ?? 0);
  useEffect(() => { setLikes(a.likes ?? 0); setCmts(a.comments ?? 0); setPlays(a.plays ?? 0); setLiked(a.liked === true); }, [a.likes, a.comments, a.plays, a.liked]);
  const login = () => { if (store.me) return false; r.push('/login'); return true; };
  const toggleSave = async () => { if (login()) return; const on = !saved; try { await Api.req(on ? 'POST' : 'DELETE', `/jeyp/${a.id}/save`); setSaved(on); a.saved = on; JeypOff.pin(a.id, on); } catch (e) { toast(store.err(e), { bad: true }); } };
  const toggleLike = async () => {
    if (login()) return; const on = !liked; const pl = likes;
    setLiked(on); setLikes(Math.max(0, pl + (on ? 1 : -1)));
    try { const j = await Api.req(on ? 'POST' : 'DELETE', `/jeyp/${a.id}/like`); setLiked(j.liked === true); setLikes(Number(j.likes ?? 0)); a.liked = j.liked === true; a.likes = Number(j.likes ?? 0); }
    catch (e) { setLiked(!on); setLikes(pl); toast(store.err(e), { bad: true }); }
  };
  // ketuk kartu: halaman Jeyp dengan komentar, seperti post biasa (tidak saat memilih backsound)
  const openable = !onPick && !detail;
  const openCard = (e: React.MouseEvent) => { if (!openable || (e.target as HTMLElement).closest('button,a,input,textarea,[role=slider],.fbar')) return; r.push(`/jeyp/${a.id}`); };
  const openCmts = () => { if (detail) { document.querySelector<HTMLInputElement>('.jeyp-cmts input')?.focus(); return; } sheet<void>(() => <JeypComments a={{ ...a, comments: cmts }} onCount={(n) => { setCmts(n); a.comments = n; }} />); };
  return <div onClick={openCard} style={{ border: '1px solid color-mix(in srgb,var(--ink) 10%,transparent)', borderRadius: 20, padding: '12px 14px 14px', cursor: openable ? 'pointer' : undefined }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      {a.cover ? <img src={`${API}/jeyp/${a.id}/cover`} alt="" width={64} height={64} style={{ width: 64, height: 64, borderRadius: 14, objectFit: 'cover', background: 'var(--soft)', flex: 'none' }} /> : null}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>{a.title}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12.5, marginTop: 2 }}>{s.t('jeyp_by')} @{a.owner} · #{a.id}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12 }}>{s.t('jeyp_in')} {fmtDate(a.created)}</div>
      </div>
      {onDelete && a.mine ? <IconBtn n="close_rounded" color="var(--sub)" onClick={onDelete} /> : null}
    </div>
    <div onClickCapture={(e) => { if (!store.me) { e.stopPropagation(); e.preventDefault(); r.push('/login'); } }}><FileBar keep keyId={-a.id} url={`/jeyp/${a.id}/file`} secs={a.secs} onStart={() => { countJeypPlay(a.id); setPlays((n) => n + 1); }} /></div>
    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><ActBtn k="sorot" on={liked} count={likes} onClick={toggleLike} /><ActBtn k="comment" count={cmts} onClick={openCmts} /><span style={{ flex: 1 }} /><ActBtn k="share" onClick={() => shareJeyp(a)} /></div>
    <div style={{ color: 'var(--sub)', fontSize: 12, marginTop: 2 }}>{s.t('jeyp_uses').replace('{n}', store.fmt(a.uses ?? 0))} · {s.t('jeyp_plays').replace('{n}', store.fmt(plays))}</div>
    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}><button className="tap" onClick={() => { if (onPick) onPick(a); else { if (login()) return; store.pendingJeyp = a; r.push('/new'); } }} style={{ background: 'var(--ink)', color: 'var(--bg)', borderRadius: 50, padding: '8px 16px', fontWeight: 800, fontSize: 13.5 }}>{s.t(onPick ? 'jeyp_use' : 'jeyp_use2')}</button>
      <button className="tap" onClick={toggleSave} style={{ background: saved ? 'color-mix(in srgb,var(--ink) 12%,transparent)' : 'var(--soft)', borderRadius: 50, padding: '8px 16px', fontWeight: 800, fontSize: 13.5 }}>{s.t(saved ? 'jeyp_saved' : 'jeyp_save')}</button></div>
  </div>;
}

/** Jeyp: galeri audio. Audio yang pemiliknya izinkan muncul di sini dan boleh dipakai siapa pun sebagai backsound. */
export function JeypFeed({ onPick }: { onPick?: (a: JeypItem) => void }) {
  const s = useStore();
  const [q, setQ] = useState(''); const [items, setItems] = useState<JeypItem[]>([]); const [loading, setLoading] = useState(true); const [failed, setFailed] = useState(false);
  const qRef = useRef(''); const next = useRef(0); const more = useRef(false);
  const load = useCallback(async (off: number) => {
    try {
      const { items: got, next: nx } = await loadJeyp(null, qRef.current, off);
      setItems((cur) => off === 0 ? got : [...cur, ...got.filter((n) => !cur.some((o) => o.id === n.id))]); next.current = nx; setFailed(false);
    } catch { if (off === 0) setFailed(true); }
    setLoading(false); more.current = false;
  }, []);
  useEffect(() => {
    const t = setInterval(async () => {
      if (document.hidden) return;
      try { const { items: got } = await loadJeyp(null, qRef.current, 0); setItems((cur) => cur.map((o) => { const g = got.find((x) => x.id === o.id); return g ? { ...o, likes: g.likes, comments: g.comments, uses: g.uses, plays: g.plays, liked: g.liked } : o; })); } catch {}
    }, 10000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { qRef.current = q; const t = setTimeout(() => load(0), q ? 350 : 0); return () => clearTimeout(t); }, [q, load]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting && next.current > 0 && !more.current) { more.current = true; load(next.current); } }, { rootMargin: '500px 0px' });
    io.observe(el); return () => io.disconnect();
  }, [items.length, load]);
  return <div style={{ padding: '6px 20px 110px', display: 'flex', flexDirection: 'column', gap: 10 }}>
    <div style={{ paddingBottom: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 800, fontSize: 26, letterSpacing: -.6 }}><HIcon k="jeyp" size={26} />{s.t('jeyp')}</div>
      <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 4, lineHeight: 1.4 }}>{s.t('jeyp_sub')}</div>
      {onPick ? null : <div style={{ marginTop: 10 }}><ShuffleBtn by={null} /><NowBar /></div>}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--soft)', borderRadius: 24, padding: '11px 14px' }}><Icon n="search_rounded" size={19} color="var(--sub)" /><input value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder={s.t('jeyp_search')} style={{ flex: 1, minWidth: 0, border: 0, background: 'none', outline: 'none', fontSize: 15, color: 'var(--ink)', fontFamily: 'inherit' }} />{q ? <button className="tap" aria-label="Hapus" onClick={() => setQ('')} style={{ display: 'grid', placeItems: 'center' }}><Icon n="close_rounded" size={18} color="var(--sub)" /></button> : null}</div>
    {!loading && !items.length ? <div style={{ textAlign: 'center', color: 'var(--sub)', padding: '50px 0' }}>{s.t(failed ? 'e_server' : 'jeyp_empty')}</div> : null}
    {items.map((a) => <JeypRow key={a.id} a={a} onPick={onPick} onDelete={async () => { if (await removeJeyp(a)) setItems((c) => c.filter((x) => x.id !== a.id)); }} />)}
    <div ref={end} style={{ height: 1 }} />
  </div>;
}

export const pickJeyp = () => sheet<JeypItem>((close) => <div style={{ maxHeight: '70vh', overflow: 'auto', margin: '0 -20px' }}><JeypFeed onPick={(a) => close(a)} /></div>);


/** Putar acak seluruh Jeyp, terus-menerus, urutan diacak tanpa pola (tiap lagu sekali sebelum diacak ulang). */
let sh: { running: boolean; cur: JeypItem | null } = { running: false, cur: null };
const subs = new Set<() => void>(); let runId = 0;
const emit = (v: { running: boolean; cur: JeypItem | null }) => { sh = v; subs.forEach((f) => f()); };
export const useShuffle = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => sh, () => sh);
export function stopShuffle() { runId++; emit({ running: false, cur: null }); store.stop(); }
export function nextShuffle() { if (sh.running) store.stop(); }
const mix = <T,>(a: T[]) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
export async function startShuffle(by: string | null, kind: string) {
  stopShuffle(); const id = ++runId;
  let pool: JeypItem[] = [];
  try { pool = (await loadJeyp(by, '', 0, kind, 300)).items; } catch (e) { toast(store.err(e), { bad: true }); return; }
  if (!pool.length) { toast(store.t('jeyp_empty')); return; }
  let bag = mix(pool), last = -1;
  while (runId === id) {
    if (!bag.length) { bag = mix(pool); if (bag.length > 1 && bag[0].id === last) bag.push(bag.shift()!); }
    const it = bag.shift()!; last = it.id; emit({ running: true, cur: it });
    try { await store.playUrl(-it.id, `/jeyp/${it.id}/file`, { force: true, loop: false }); countJeypPlay(it.id); } catch { await new Promise((r) => setTimeout(r, 800)); continue; }
    while (runId === id && store.playing === -it.id) await new Promise((r) => setTimeout(r, 400));
    if (runId === id && store.playing != null) break; // pengguna memutar audio lain
  }
  if (runId === id) emit({ running: false, cur: null });
}
export async function pickShuffle(by: string | null) {
  const k = await sheet<string>((close) => <div style={{ padding: '4px 4px 8px' }}>
    <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 10 }}>{store.t('jeyp_shuffle')}</div>
    {[['saved', 'jeyp_k_album'], ['mine', 'jeyp_k_post'], ['all', 'jeyp_k_all']].map(([v, l]) => <button key={v} className="tap" onClick={() => close(v)} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'var(--soft)', borderRadius: 16, padding: '14px 16px', marginBottom: 8, fontWeight: 600, fontSize: 15.5 }}>{store.t(l)}</button>)}
  </div>);
  if (k) startShuffle(by, k);
}
export function ShuffleBtn({ by }: { by: string | null }) {
  const s = useStore(); const w = useShuffle(); const r = useRouter();
  return <button className="tap" onClick={() => { if (w.running) stopShuffle(); else if (!s.me) r.push('/login'); else pickShuffle(by); }} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: w.running ? 'var(--ink)' : 'var(--soft)', color: w.running ? 'var(--bg)' : 'var(--ink)', borderRadius: 50, padding: '8px 14px', fontWeight: 800, fontSize: 13.5 }}><Icon n={w.running ? 'stop_rounded' : 'shuffle_rounded'} size={18} />{s.t(w.running ? 'jeyp_stop' : 'jeyp_shuffle')}</button>;
}
export function NowBar() {
  const w = useShuffle(); const c = w.cur; if (!c) return null;
  return <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--soft)', borderRadius: 20, padding: '10px 14px', marginTop: 10 }}>
    {c.cover ? <img src={`${API}/jeyp/${c.id}/cover`} alt="" width={44} height={44} style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} /> : null}
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 800, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</div><div style={{ color: 'var(--sub)', fontSize: 12 }}>@{c.owner} · #{c.id}</div></div>
    <IconBtn n="skip_next_rounded" onClick={nextShuffle} /><IconBtn n="stop_rounded" onClick={stopShuffle} />
  </div>;
}

/** Halaman satu Jeyp (tautan bagikan): kartu lengkap + jalan ke seluruh Jeyp. */
export function JeypPage({ id, initial }: { id: number; initial: JeypItem }) {
  const s = useStore(); const [a, setA] = useState(initial);
  useEffect(() => { if (!s.ready) return; Api.req('GET', `/jeyp?id=${id}`).then((j) => { const e = Array.isArray(j.items) ? j.items[0] : null; if (e) setA(toItem(e)); }).catch(() => {}); }, [id, s.ready, s.me?.username]);
  return <Screen title={s.t('jeyp')}><div style={{ padding: '6px 20px 40px', display: 'flex', flexDirection: 'column', gap: 14 }}>
    <JeypRow a={a} detail />
    <div className="jeyp-cmts"><JeypComments key={a.id} inline a={a} onCount={(n) => setA((x) => ({ ...x, comments: n }))} /></div>
    <Link href="/jeyp" className="tap" style={{ alignSelf: 'center', background: 'var(--soft)', borderRadius: 50, padding: '10px 18px', fontWeight: 800, fontSize: 14 }}>{s.t('jeyp_all')}</Link>
  </div></Screen>;
}
