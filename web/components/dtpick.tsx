'use client';
import { useEffect, useState } from 'react';
import { useStore } from '@/lib/store';

const pad = (n: number) => String(n).padStart(2, '0');
/** Pilih tanggal, bulan, tahun, jam, dan menit satu per satu. */
export function DateTimePick({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  const s = useStore(); const d = new Date(value);
  const Y = d.getFullYear(), M = d.getMonth(), D = d.getDate(), h = d.getHours(), m = d.getMinutes();
  const dim = new Date(Y, M + 1, 0).getDate();
  const loc = s.lang === 'en' ? 'en-US' : 'id-ID';
  const set = (p: Partial<{ Y: number; M: number; D: number; h: number; m: number }>) => {
    const y = p.Y ?? Y, mo = p.M ?? M, md = new Date(y, mo + 1, 0).getDate();
    onChange(new Date(y, mo, Math.min(p.D ?? D, md), p.h ?? h, p.m ?? m, 0, 0).getTime());
  };
  const sel = (label: string, v: number, opts: [number, string][], on: (n: number) => void, w: number) =>
    <label className="dtp-f" style={{ flex: `${w} 1 0` }}><span>{label}</span>
      <select className="dtp-s" value={v} aria-label={label} onChange={(e) => on(Number(e.target.value))}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>;
  return <div className="dtp">
    {sel(s.t('dt_day'), D, Array.from({ length: dim }, (_, i) => [i + 1, String(i + 1)] as [number, string]), (n) => set({ D: n }), 1)}
    {sel(s.t('dt_month'), M, Array.from({ length: 12 }, (_, i) => [i, new Date(2000, i, 1).toLocaleString(loc, { month: 'long' })] as [number, string]), (n) => set({ M: n }), 2.2)}
    <YearBox label={s.t('dt_year')} y={Y} on={(n) => set({ Y: n })} />
    {sel(s.t('dt_hour'), h, Array.from({ length: 24 }, (_, i) => [i, pad(i)] as [number, string]), (n) => set({ h: n }), 1)}
    {sel(s.t('dt_min'), m, Array.from({ length: 60 }, (_, i) => [i, pad(i)] as [number, string]), (n) => set({ m: n }), 1)}
  </div>;
}
export const fmtFull = (ms: number, lang: string) => new Date(ms).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Tahun diketik bebas (4 angka), tanpa batas atas dari daftar pilihan. */
function YearBox({ label, y, on }: { label: string; y: number; on: (n: number) => void }) {
  const [t, setT] = useState(String(y));
  useEffect(() => { setT(String(y)); }, [y]);
  return <label className="dtp-f" style={{ flex: '1.3 1 0' }}><span>{label}</span>
    <input className="dtp-s" inputMode="numeric" maxLength={4} value={t} aria-label={label} style={{ textAlign: 'center' }}
      onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setT(v); if (v.length === 4 && Number(v) >= 1970) on(Number(v)); }}
      onBlur={() => setT(String(y))} /></label>;
}
