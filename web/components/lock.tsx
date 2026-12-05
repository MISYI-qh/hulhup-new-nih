'use client';
import { useEffect, useState } from 'react';
import { GuestHide } from './guest';
import { A, Api, useStore } from '@/lib/store';
import { Icon } from './Icon';
import { fmtFull } from './dtpick';
import { leftText } from './pollx';

const hasVisible = (a: A) => !!(a.desc.trim() || (a.text ?? '').trim() || a.files.length || a.media.length || a.poll);
/** Saat waktu buka tiba, ambil isi post lalu perbarui kartu. */
export function useUnlock(a: A | null | undefined) {
  const [, bump] = useState(0);
  const at = a?.unlockAt ?? 0, id = a?.id, hid = a?.hidden.length ?? 0;
  useEffect(() => {
    if (!a || !at || !hid) return;
    let dead = false, t: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (dead) return;
      if (Date.now() < at) { t = setTimeout(check, Math.min(at - Date.now() + 400, 30000)); return; }
      try {
        const j = await Api.req('GET', `/posts/${id}`); const n = new A(j.post);
        if (n.hidden.length === 0 || n.unlockAt <= Date.now()) { Object.assign(a, { desc: n.desc, text: j.text ?? n.text, files: n.files, url: n.url, media: n.media, poll: n.poll, hidden: n.hidden, bgm: n.bgm, long: n.long }); if (!dead) bump((x) => x + 1); return; }
      } catch {}
      if (!dead) t = setTimeout(check, 5000);
    };
    check(); return () => { dead = true; clearTimeout(t); };
  }, [id, at, hid]);
}
function useTick(on: boolean, ms: number) {
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const i = setInterval(() => tick((x) => x + 1), ms - Date.now() < 86400000 ? 1000 : 30000); return () => clearInterval(i); }, [on, ms]);
}
const label = (s: ReturnType<typeof useStore>, k: string) => s.t(`lock_${k}`);
/** Bagian yang digembok: satu gembok besar bila semua terkunci, selain itu penanda di tempat bagian itu. */
function LockedPartsRaw({ a }: { a: A }) {
  const s = useStore(); const locked = a.hidden.length > 0 && a.unlockAt > Date.now(); useTick(locked, a.unlockAt);
  if (!a.hidden.length) return null;
  const when = fmtFull(a.unlockAt, s.lang), left = a.unlockAt - Date.now();
  const sub = <><span className="s">{s.t('unlock_at').replace('{w}', when)}</span>{left > 0 ? <span className="s" style={{ fontWeight: 600 }}>{s.t('lock_left').replace('{t}', leftText(left, true))}</span> : null}</>;
  if (!hasVisible(a)) return <div className="lkb"><div className="lki"><Icon n="lock_rounded" size={32} /></div><b>{a.hidden.length > 1 ? s.t('lock_all') : label(s, a.hidden[0])}</b>{sub}</div>;
  return <>{a.hidden.map((k, i) => k === 'media' ? <div key={k} className="lkt"><Icon n="lock_rounded" size={28} />{label(s, k)}{i === a.hidden.length - 1 ? sub : null}</div>
    : <div key={k} className="lkr"><Icon n="lock_rounded" size={20} /><div style={{ display: 'flex', flexDirection: 'column' }}><span>{label(s, k)}</span>{i === a.hidden.length - 1 ? sub : null}</div></div>)}</>;
}
/** Penanda "Dibuka ..." (masih terkunci) atau "Terbuka ..." (sudah terbuka). Tidak ditampilkan bila gembok besar sudah memuat tulisannya. */
export function UnlockChip({ a }: { a: A }) {
  const s = useStore();
  if (!a.unlockAt) return null;
  const open = a.unlockAt <= Date.now() && a.hidden.length === 0;
  if (!open && a.hidden.length > 0 && !hasVisible(a)) return null;
  return <div className="pxchip"><Icon n={open ? 'lock_open_rounded' : 'lock_rounded'} size={14} />{s.t(open ? 'unlocked_at' : 'unlock_at').replace('{w}', fmtFull(a.unlockAt, s.lang))}</div>;
}

export const LockedParts = (p: React.ComponentProps<typeof LockedPartsRaw>) => <GuestHide><LockedPartsRaw {...p} /></GuestHide>;
