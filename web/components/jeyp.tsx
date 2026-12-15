'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Api, store, useStore } from '@/lib/store';
import { API } from '@/lib/api';
import { HIcon, Icon } from './Icon';
import { FileBar } from './post';
import { IconBtn, confirmDlg, sheet, toast } from './ui';

const fmtDate = (ms: number) => { try { return new Date(ms).toLocaleString(store.lang === 'en' ? 'en' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

export type JeypItem = { id: number; title: string; secs: number; created: number; owner: string; name: string; mine: boolean; album: boolean; cover: boolean; saved: boolean };
const toItem = (e: any): JeypItem => ({ id: Number(e.id), title: `${e.title ?? ''}`, secs: Number(e.secs ?? 0), created: Number(e.created ?? 0), owner: `${e.owner ?? ''}`, name: `${e.name ?? ''}`, mine: e.mine === true, album: e.album === true, cover: e.cover === true, saved: e.saved === true });
/** Muat daftar Jeyp (semua, atau milik satu akun lewat `by`). */
export async function loadJeyp(by: string | null, q: string, off: number, kind = 'all', lim = 20): Promise<{ items: JeypItem[]; next: number }> {
  const j = await Api.req('GET', `/jeyp?off=${off}&kind=${kind}&lim=${lim}${by ? `&by=${encodeURIComponent(by)}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
  return { items: (Array.isArray(j.items) ? j.items : []).map(toItem), next: Number(j.next) || 0 };
}
export async function removeJeyp(a: JeypItem): Promise<boolean> {
  if (!(await confirmDlg(store.t('jeyp_del'), store.t('jeyp_del_q'), store.t('jeyp_del'), true))) return false;
  try { await Api.req('DELETE', `/jeyp/${a.id}`); toast(store.t('jeyp_deleted')); return true; } catch (e) { toast(store.err(e), { bad: true }); return false; }
}

export function JeypRow({ a, onPick, onDelete }: { a: JeypItem; onPick?: (a: JeypItem) => void; onDelete?: () => void }) {
  const s = useStore(); const r = useRouter(); const [saved, setSaved] = useState(a.saved);
  const login = () => { if (store.me) return false; r.push('/login'); return true; };
  const toggleSave = async () => { if (login()) return; const on = !saved; try { await Api.req(on ? 'POST' : 'DELETE', `/jeyp/${a.id}/save`); setSaved(on); a.saved = on; } catch (e) { toast(store.err(e), { bad: true }); } };
  return <div style={{ border: '1px solid color-mix(in srgb,var(--ink) 10%,transparent)', borderRadius: 20, padding: '12px 14px 14px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      {a.cover ? <img src={`${API}/jeyp/${a.id}/cover`} alt="" width={64} height={64} style={{ width: 64, height: 64, borderRadius: 14, objectFit: 'cover', background: 'var(--soft)', flex: 'none' }} /> : null}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>{a.title}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12.5, marginTop: 2 }}>{s.t('jeyp_by')} @{a.owner} · #{a.id}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12 }}>{s.t('jeyp_in')} {fmtDate(a.created)}</div>
      </div>
      {onDelete && a.mine ? <IconBtn n="close_rounded" color="var(--sub)" onClick={onDelete} /> : null}
    </div>
    <div onClickCapture={(e) => { if (!store.me) { e.stopPropagation(); e.preventDefault(); r.push('/login'); } }}><FileBar keyId={-a.id} url={`/jeyp/${a.id}/file`} secs={a.secs} /></div>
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
  useEffect(() => { qRef.current = q; const t = setTimeout(() => load(0), q ? 350 : 0); return () => clearTimeout(t); }, [q, load]);
  useEffect(() => () => { if (sh.running) stopShuffle(); else store.stop(); }, []);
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
    try { await store.playUrl(-it.id, `/jeyp/${it.id}/file`, { force: true, loop: false }); } catch { await new Promise((r) => setTimeout(r, 800)); continue; }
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
