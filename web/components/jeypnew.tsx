'use client';
import { useEffect, useRef, useState } from 'react';
import { HIcon, Icon } from './Icon';
import { Screen, NeedLogin, useNav } from './shell';
import { PBtn, sheet, toast } from './ui';
import { RecordSheet, clipBody, type Clip } from './postpage';
import { RangeRow } from './range';
import type { Range } from '@/lib/clip';
import { Api, store, useStore } from '@/lib/store';
import { prepImage } from '@/lib/mediaprep';

/** Buat album Jeyp: audio + foto sampul + judul (seperti Spotify / YouTube Music). */
export function JeypCompose() {
  const s = useStore(); const n = useNav();
  const [clip, setClip] = useState<Clip | null>(null); const [cover, setCover] = useState<{ blob: Blob; url: string } | null>(null);
  const [title, setTitle] = useState(''); const [busy, setBusy] = useState(false); const [range, setRange] = useState<Range | undefined>(undefined); const fi = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (cover) URL.revokeObjectURL(cover.url); }, [cover]);
  if (!s.me) return <NeedLogin />;
  const onFile = async (f?: File) => {
    if (!f) return;
    try { const r = await prepImage(f); setCover({ blob: r.blob, url: URL.createObjectURL(r.blob) }); } catch { toast(s.t('media_fail'), { bad: true }); }
  };
  const pickAudio = async () => { const c = await sheet<Clip>((close) => <RecordSheet close={close as any} />); if (c) { setClip(c); setRange(undefined); } };
  const send = async () => {
    if (!clip) { toast(s.t('jeyp_need_audio'), { bad: true }); return; }
    if (!cover) { toast(s.t('jeyp_need_cover'), { bad: true }); return; }
    if (!title.trim()) { toast(s.t('jeyp_need_title'), { bad: true }); return; }
    setBusy(true);
    try {
      const r = await Api.send(`/jeyp?secs=${clip.secs}${range ? `&from=${range[0]}&to=${range[1]}` : ''}&album=1&title=${encodeURIComponent(title.trim())}`, await clipBody(clip), 'application/octet-stream');
      if (r?.id) await Api.send(`/jeyp/${r.id}/cover`, cover.blob, 'application/octet-stream');
      toast(s.t('jeyp_posted')); n.back();
    } catch (e) { toast(store.err(e), { bad: true }); setBusy(false); }
  };
  return <Screen title={s.t('jeyp_new')}>
    <div style={{ padding: '8px 20px 20px', display: 'flex', flexDirection: 'column', gap: 10, width: '100%', maxWidth: 520, margin: '0 auto', boxSizing: 'border-box' }}>
      <input ref={fi} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="tap" onClick={() => fi.current?.click()} style={{ width: '100%', maxWidth: 360, alignSelf: 'center', aspectRatio: '1', borderRadius: 26, background: cover ? `center/cover url(${cover.url})` : 'var(--soft)', display: 'grid', placeItems: 'center', color: 'var(--sub)', fontWeight: 600 }}>
        {cover ? null : <span style={{ display: 'grid', placeItems: 'center', gap: 8 }}><Icon n="image_rounded" size={40} />{s.t('jeyp_cover')}</span>}
      </button>
      <div style={{ background: 'var(--soft)', borderRadius: 18, padding: '13px 16px', display: 'flex', gap: 8 }}>
        <input value={title} maxLength={50} onChange={(e) => setTitle(e.target.value)} placeholder={s.t('jeyp_title_ph')} style={{ flex: 1, border: 0, background: 'none', outline: 'none', fontSize: 16, fontWeight: 700, color: 'var(--ink)', fontFamily: 'inherit', minWidth: 0 }} />
        <small style={{ color: 'var(--sub)' }}>{title.length}/50</small>
      </div>
      <button className="tap" onClick={pickAudio} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--soft)', borderRadius: 18, padding: '14px 16px', fontWeight: 600, fontSize: 15, textAlign: 'left' }}><HIcon k="jeyp" size={22} />{clip ? `${s.t('jeyp_audio_ok')} · ${clip.secs}s` : s.t('jeyp_pick_audio')}</button>
      {clip ? <RangeRow src={clip.blob} secs={clip.secs} value={range} on={setRange} /> : null}
      <PBtn onClick={send} loading={busy}>{s.t('jeyp_publish')}</PBtn>
    </div>
  </Screen>;
}
