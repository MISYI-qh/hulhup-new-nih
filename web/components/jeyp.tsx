'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Api, store, useStore } from '@/lib/store';
import { HIcon, Icon } from './Icon';
import { FileBar } from './post';
import { IconBtn, confirmDlg, sheet, toast } from './ui';

const fmtDate = (ms: number) => { try { return new Date(ms).toLocaleString(store.lang === 'en' ? 'en' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

export type JeypItem = { id: number; title: string; secs: number; created: number; owner: string; name: string; mine: boolean };
const toItem = (e: any): JeypItem => ({ id: Number(e.id), title: `${e.title ?? ''}`, secs: Number(e.secs ?? 0), created: Number(e.created ?? 0), owner: `${e.owner ?? ''}`, name: `${e.name ?? ''}`, mine: e.mine === true });
/** Muat daftar Jeyp (semua, atau milik satu akun lewat `by`). */
export async function loadJeyp(by: string | null, q: string, off: number): Promise<{ items: JeypItem[]; next: number }> {
  const j = await Api.req('GET', `/jeyp?off=${off}${by ? `&by=${encodeURIComponent(by)}` : ''}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
  return { items: (Array.isArray(j.items) ? j.items : []).map(toItem), next: Number(j.next) || 0 };
}
export async function removeJeyp(a: JeypItem): Promise<boolean> {
  if (!(await confirmDlg(store.t('jeyp_del'), store.t('jeyp_del_q'), store.t('jeyp_del'), true))) return false;
  try { await Api.req('DELETE', `/jeyp/${a.id}`); toast(store.t('jeyp_deleted')); return true; } catch (e) { toast(store.err(e), { bad: true }); return false; }
}

export function JeypRow({ a, onPick, onDelete }: { a: JeypItem; onPick?: (a: JeypItem) => void; onDelete?: () => void }) {
  const s = useStore(); const r = useRouter();
  return <div style={{ border: '1px solid color-mix(in srgb,var(--ink) 10%,transparent)', borderRadius: 20, padding: '12px 14px 14px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 16 }}>{a.title}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12.5, marginTop: 2 }}>{s.t('jeyp_by')} @{a.owner} · #{a.id}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12 }}>{s.t('jeyp_in')} {fmtDate(a.created)}</div>
      </div>
      {onDelete && a.mine ? <IconBtn n="close_rounded" color="var(--sub)" onClick={onDelete} /> : null}
    </div>
    <FileBar keyId={-a.id} url={`/jeyp/${a.id}/file`} secs={a.secs} />
    <button className="tap" onClick={() => { if (onPick) onPick(a); else { store.pendingJeyp = a; r.push('/new'); } }} style={{ marginTop: 10, background: 'var(--ink)', color: 'var(--bg)', borderRadius: 50, padding: '8px 16px', fontWeight: 800, fontSize: 13.5 }}>{s.t(onPick ? 'jeyp_use' : 'jeyp_use2')}</button>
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
  useEffect(() => () => { store.stop(); }, []);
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
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--soft)', borderRadius: 24, padding: '11px 14px' }}><Icon n="search_rounded" size={19} color="var(--sub)" /><input value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder={s.t('jeyp_search')} style={{ flex: 1, minWidth: 0, border: 0, background: 'none', outline: 'none', fontSize: 15, color: 'var(--ink)', fontFamily: 'inherit' }} />{q ? <button className="tap" aria-label="Hapus" onClick={() => setQ('')} style={{ display: 'grid', placeItems: 'center' }}><Icon n="close_rounded" size={18} color="var(--sub)" /></button> : null}</div>
    {!loading && !items.length ? <div style={{ textAlign: 'center', color: 'var(--sub)', padding: '50px 0' }}>{s.t(failed ? 'e_server' : 'jeyp_empty')}</div> : null}
    {items.map((a) => <JeypRow key={a.id} a={a} onPick={onPick} onDelete={async () => { if (await removeJeyp(a)) setItems((c) => c.filter((x) => x.id !== a.id)); }} />)}
    <div ref={end} style={{ height: 1 }} />
  </div>;
}

export const pickJeyp = () => sheet<JeypItem>((close) => <div style={{ maxHeight: '70vh', overflow: 'auto', margin: '0 -20px' }}><JeypFeed onPick={(a) => close(a)} /></div>);
