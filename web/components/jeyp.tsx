'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { A, Api, store, useStore } from '@/lib/store';
import { HIcon, Icon } from './Icon';
import { Avatar } from './rich';
import { FileBar } from './post';
import { sheet } from './ui';

const fmtDate = (ms: number) => { try { return new Date(ms).toLocaleString(store.lang === 'en' ? 'en' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

function Row({ a, onPick }: { a: A; onPick?: (a: A) => void }) {
  const s = useStore();
  return <div style={{ border: '1px solid color-mix(in srgb,var(--ink) 10%,transparent)', borderRadius: 20, padding: '12px 14px 14px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <Avatar url={a.ownerAvatar} name={a.ownerName} size={30} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.t('jeyp_by')} @{a.owner}</div>
        <div style={{ color: 'var(--sub)', fontSize: 12.5 }}>{s.t('jeyp_in')} {fmtDate(a.jeypAt || a.created)}</div>
      </div>
      {onPick ? <button className="tap" onClick={() => onPick(a)} style={{ background: 'var(--ink)', color: 'var(--bg)', borderRadius: 50, padding: '8px 16px', fontWeight: 800, fontSize: 13.5 }}>{s.t('jeyp_use')}</button> : null}
    </div>
    {a.url ? <FileBar keyId={a.id} url={a.url} secs={a.secs} onStart={() => store.countPlay(a)} /> : null}
    {a.desc.trim() ? <div style={{ color: 'var(--sub)', fontSize: 13.5, marginTop: 8, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{a.desc.slice(0, 120)}</div> : null}
  </div>;
}

/** Jeyp: galeri audio. Audio yang pemiliknya izinkan muncul di sini dan boleh dipakai siapa pun sebagai backsound. */
export function JeypFeed({ onPick }: { onPick?: (a: A) => void }) {
  const s = useStore();
  const [q, setQ] = useState(''); const [items, setItems] = useState<A[]>([]); const [loading, setLoading] = useState(true); const [failed, setFailed] = useState(false);
  const qRef = useRef(''); const next = useRef(0); const more = useRef(false);
  const load = useCallback(async (off: number) => {
    try {
      const j = await Api.req('GET', `/jeyp?off=${off}${qRef.current.trim() ? `&q=${encodeURIComponent(qRef.current.trim())}` : ''}`); const got = (Array.isArray(j.items) ? j.items : []).map((e: unknown) => new A(e));
      setItems((cur) => off === 0 ? got : [...cur, ...got.filter((n: A) => !cur.some((o) => o.id === n.id))]); next.current = Number(j.next) || 0; setFailed(false);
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
    {items.map((a) => <Row key={a.id} a={a} onPick={onPick} />)}
    <div ref={end} style={{ height: 1 }} />
  </div>;
}

export const pickJeyp = () => sheet<A>((close) => <div style={{ maxHeight: '70vh', overflow: 'auto', margin: '0 -20px' }}><JeypFeed onPick={(a) => close(a)} /></div>);
