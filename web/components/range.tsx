'use client';
import { useEffect, useRef, useState } from 'react';
import { PBtn, sheet, toast } from './ui';
import { Icon } from './Icon';
import { mmss } from './post';
import { Api, useStore } from '@/lib/store';
import { API } from '@/lib/api';
import type { Range } from '@/lib/clip';

/** Pilih mulai–selesai (detik) dari audio. `src` = berkas yang baru dibuat (Blob) atau URL di server. */
function RangeSheet({ src, secs, init, close }: { src: Blob | string; secs: number; init?: Range; close: (v?: Range) => void }) {
  const s = useStore();
  const [a, setA] = useState(init ? Math.floor(init[0] / 1000) : 0), [b, setB] = useState(init ? Math.min(secs, Math.ceil(init[1] / 1000)) : secs), [on, setOn] = useState(false);
  const au = useRef<HTMLAudioElement | null>(null), url = useRef(''), timer = useRef<any>(0), tok = useRef(0);
  const stop = () => { tok.current++; clearInterval(timer.current); au.current?.pause(); setOn(false); };
  useEffect(() => () => { stop(); if (url.current.startsWith('blob:')) URL.revokeObjectURL(url.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = async () => {
    if (on) return stop();
    const id = ++tok.current; setOn(true);
    try {
      if (!url.current) {
        if (typeof src !== 'string') url.current = URL.createObjectURL(src);
        else { const x = await Api.bytes(src); url.current = x ? URL.createObjectURL(x) : (src.startsWith('/') ? API + src : src); }
      }
      if (id !== tok.current) return;
      const p = au.current ?? (au.current = new Audio()); p.src = url.current; p.onended = stop;
      p.onloadedmetadata = () => { p.currentTime = a; }; await p.play();
      clearInterval(timer.current); timer.current = setInterval(() => { if (p.currentTime >= b) stop(); }, 50);
    } catch (e) { stop(); toast(s.err(e), { bad: true }); }
  };
  const slider = (label: string, v: number, set: (x: number) => void) => <label style={{ display: 'block', marginBottom: 12 }}>
    <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700 }}><span>{label}</span><span>{mmss(v)}</span></span>
    <input type="range" min={0} max={secs} step={1} value={v} onChange={(e) => { stop(); set(+e.target.value); }} style={{ width: '100%' }} /></label>;
  return <div><div className="sh-t" style={{ marginBottom: 6 }}>{s.t('rg_title')}</div>
    <div style={{ color: 'var(--sub)', fontSize: 14, marginBottom: 16 }}>{s.t('rg_note')}</div>
    {slider(s.t('rg_from'), a, (x) => { const v = Math.min(x, secs - 1); setA(v); if (b <= v) setB(v + 1); })}
    {slider(s.t('rg_to'), b, (x) => { const v = Math.max(x, 1); setB(v); if (a >= v) setA(v - 1); })}
    <PBtn ghost icon={on ? 'pause_rounded' : 'play_arrow_rounded'} onClick={preview}>{`${s.t('preview')} ${mmss(a)} – ${mmss(b)}`}</PBtn>
    <div style={{ display: 'flex', gap: 10, marginTop: 10 }}><PBtn ghost onClick={() => close([0, secs * 1000])}>{s.t('rg_all')}</PBtn><PBtn icon="check_rounded" onClick={() => close([a * 1000, b * 1000])}>{s.t('rg_use')}</PBtn></div></div>;
}

/** Baris "bagian yang diputar" (opsional); membuka lembar pemilih. */
export function RangeRow({ src, secs, value, on }: { src: Blob | string; secs: number; value?: Range; on: (v: Range) => void }) {
  const s = useStore();
  if (secs < 2) return null;
  const part = value && !(value[0] === 0 && value[1] >= secs * 1000);
  return <button type="button" className="tap" onClick={async () => { const r = await sheet<Range>((close) => <RangeSheet src={src} secs={secs} init={value} close={close as any} />); if (r) on(r); }}
    style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 2px 2px', fontSize: 13.5, fontWeight: 700, color: part ? 'var(--ink)' : 'var(--sub)', textAlign: 'left' }}>
    <Icon n="tune_rounded" size={18} /><span style={{ flex: 1 }}>{s.t('rg_row')}</span><span>{part ? `${mmss(Math.floor(value![0] / 1000))} – ${mmss(Math.ceil(value![1] / 1000))}` : s.t('rg_all')}</span></button>;
}
