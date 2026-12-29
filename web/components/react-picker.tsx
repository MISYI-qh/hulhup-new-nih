'use client';
// Popup aksi pesan: baris reaksi cepat; ditarik ke atas (atau tombol +) membuka semua emoji perangkat.
import { useRef, useState } from 'react';
import { EMOJI } from '@/lib/emoji';
import { Icon } from './Icon';

const QUICK = ['❤️', '😂', '👍', '😮', '😢', '🙏'];

export function ReactBar({ cur, pick, moreLabel, children }: { cur?: string; pick: (e: string) => void; moreLabel: string; children: React.ReactNode }) {
  const [all, setAll] = useState(false); const [tab, setTab] = useState(0); const y = useRef<number | null>(null);
  const cell = (e: string, size: number) => <button key={e} className="tap" onClick={() => pick(e)} aria-label={e} style={{ height: size, borderRadius: size / 2, fontSize: size * .58, lineHeight: 1, display: 'grid', placeItems: 'center', background: cur === e ? 'color-mix(in srgb, var(--brand) 24%, transparent)' : 'transparent', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.18))' }}>{e}</button>;
  return <div onTouchStart={(e) => { y.current = all ? null : e.touches[0].clientY; }} onTouchMove={(e) => { if (y.current != null && y.current - e.touches[0].clientY > 30) { y.current = null; setAll(true); } }}
    onWheel={(e) => { if (!all && e.deltaY > 20) setAll(true); }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: 5, marginBottom: 12, borderRadius: 30, background: 'var(--soft)', boxShadow: 'inset 0 0 0 1px var(--hair)' }}>
      {QUICK.map((e) => <div key={e} style={{ flex: 1, display: 'grid' }}>{cell(e, 46)}</div>)}
      <button className="tap" aria-label={moreLabel} aria-expanded={all} onClick={() => setAll((v) => !v)} style={{ width: 40, height: 40, flex: 'none', borderRadius: '50%', background: 'var(--bg)', display: 'grid', placeItems: 'center' }}><Icon n={all ? 'close_rounded' : 'add_rounded'} size={22} /></button></div>
    {all ? <div>
      <div role="tablist" style={{ display: 'flex', gap: 2, marginBottom: 6 }}>{EMOJI.map(([ic], i) => <button key={ic} role="tab" aria-selected={tab === i} className="tap" onClick={() => setTab(i)} style={{ flex: 1, height: 38, borderRadius: 19, fontSize: 20, background: tab === i ? 'var(--soft)' : 'transparent', opacity: tab === i ? 1 : .55 }}>{ic}</button>)}</div>
      <div key={tab} style={{ height: '42dvh', overflowY: 'auto', overscrollBehavior: 'contain', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(46px, 1fr))', alignContent: 'start', gap: 2 }}>{EMOJI[tab][1].split(' ').map((e) => cell(e, 48))}</div>
    </div> : children}</div>;
}
