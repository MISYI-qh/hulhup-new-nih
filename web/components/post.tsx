'use client';
import { useEffect, useRef, useState } from 'react';
import { GuestHide, useGuest, GuestCover } from './guest';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon, HIcon } from './Icon';
import { Api, store, useStore, type A, type File } from '@/lib/store';
import { PBtn, IconBtn, sheet, toast, confirmDlg } from './ui';
import { AudChip, reportSheet } from './aud';
import { Avatar, AiTag, ImageEmbed, VideoEmbed, PostMedia, MentionText, Verified, Lightbox } from './rich';
import { postCode, ORIGIN_URL } from '@/lib/links';
import { PollView, ExpiryChip, PinTag } from './pollx';
import { LockedParts, UnlockChip, useUnlock } from './lock';
import { TakedownCard } from './banned';

export const postLink = (id: number) => `${ORIGIN_URL}/p/${postCode(id)}`;
export const commentLink = (post: number, c: number) => `${ORIGIN_URL}/p/${postCode(post)}/c/${c}`;

async function shareOut(text: string) {
  try { if (navigator.share) { await navigator.share({ text, title: 'Hulhup' }); return; } throw 0; } catch (e) {
    if ((e as any)?.name === 'AbortError') return;
    try { await navigator.clipboard.writeText(text); } catch {} toast(store.t('link_copied'));
  }
}
function ShareBody({ text, chats, done }: { text: string; chats: any[]; done: () => void }) {
  const [state, setState] = useState<Record<string, number>>({});
  const send = async (u: string) => {
    if (state[u]) return;
    setState((x) => ({ ...x, [u]: 1 }));
    try { const o = await import('@/lib/outbox'); await o.add(u, 'text', { t: 'text', text }, {}); setState((x) => ({ ...x, [u]: 2 })); }
    catch (e) { setState((x) => ({ ...x, [u]: 0 })); toast(store.err(e), { bad: true }); }
  };
  return <>
    <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 10 }}>{store.t('share_chat')}</div>
    <div style={{ maxHeight: '46vh', overflowY: 'auto' }}>
      {chats.map((c) => <div key={c.username} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }}>
        <Avatar url={c.avatar} name={c.name} size={44} />
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</div><div style={{ fontSize: 13, color: 'var(--sub)' }}>{c.username}</div></div>
        <PBtn ghost={!!state[c.username]} onClick={() => send(c.username)}>{store.t(state[c.username] === 2 ? 'sent_title' : state[c.username] ? 'chat_sending' : 'send')}</PBtn>
      </div>)}
    </div>
    <div style={{ marginTop: 12 }}><PBtn ghost hk="share" onClick={() => { done(); shareOut(text); }}>{store.t('share_outside')}</PBtn></div>
  </>;
}
/* Bagikan: pilih chat di Hulhup, atau ke aplikasi lain. Tamu / belum ada chat → langsung bagikan ke luar. */
export async function shareText(text: string) {
  if (!store.me) return shareOut(text);
  let chats: any[] = [];
  try { chats = ((await Api.req('GET', '/chats')).items || []).filter((x: any) => !x.blocked); } catch {}
  if (!chats.length) return shareOut(text);
  sheet((close) => <ShareBody text={text} chats={chats} done={() => close()} />);
}
export const shareUrl = (u: string) => shareText(u);
export const sharePost = (a: A) => shareText(postLink(a.id));
export async function savePost(a: A) {
  if (!store.me) { toast(store.t('need_login')); return; }
  try { const j = await Api.req('POST', `/audios/${a.id}/save`); a.saved = j.saved === true; store.poke(); toast(store.t(a.saved ? 'saved_post' : 'unsaved_post')); if (a.saved !== store.isOffline(a.id)) store.toggleOffline(a).catch(() => {}); /* simpan = juga tersedia offline */ } catch (e) { toast(store.err(e), { bad: true }); }
}
export async function likeAudio(a: A) {
  if (!store.me) { toast(store.t('need_login')); return; }
  try { await store.like(a); } catch (e) { toast(store.err(e), { bad: true }); }
}
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/* ───── gelombang suara (WavePainter) ───── */
export function waveShape(seed: number, n: number): number[] {
  const M = BigInt(0x7fffffff);
  let x = BigInt.asUintN(64, BigInt(seed) * 2654435761n + 40503n) & M;
  const rnd = () => { x = (x * 1103515245n + 12345n) & M; return Number(x) / 0x7fffffff; };
  const raw = Array.from({ length: n }, () => rnd());
  return raw.map((a, i) => { const b = raw[(i + 1) % n], c = raw[(i + n - 1) % n], env = .55 + .45 * Math.sin(Math.PI * (i + .5) / n); return (.18 + .82 * (a * .6 + b * .2 + c * .2)) * env; });
}
/** Satu loop rAF yang menulis langsung ke DOM (tanpa setState) selama audio `on` diputar. */
export function useRaf(on: boolean, fallbackMs: number, f: (ms: number, dur: number) => void) {
  const fr = useRef(f); fr.current = f;
  useEffect(() => {
    if (!on) { fr.current(0, fallbackMs); return; }
    let r = 0; const loop = () => { fr.current(store.nowSmooth, store.dur > 0 ? store.dur : fallbackMs); r = requestAnimationFrame(loop); };
    r = requestAnimationFrame(loop); return () => cancelAnimationFrame(r);
  }, [on, fallbackMs]);
}
/** Gelombang: gambar sekali (dua kanvas), kemajuan lewat clip-path yang diubah lewat ref. */
export function Wave({ seed, on = false, totalMs = 15000, height = 32 }: { seed: number; on?: boolean; totalMs?: number; height?: number }) {
  const base = useRef<HTMLCanvasElement>(null), top = useRef<HTMLCanvasElement>(null), mover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = base.current!, h = height, dpr = Math.min(devicePixelRatio || 1, 2);
    // Digambar ulang tiap lebar berubah (lebar 0 saat pertama dipasang membuat gelombang kosong); tanpa color-mix/roundRect agar jalan di semua peramban.
    const draw = () => {
      const w = el.clientWidth; if (!w) return;
      const ink = getComputedStyle(el).getPropertyValue('--ink').trim() || '#111';
      const gap = 3, bw = 3, n = Math.min(80, Math.max(8, Math.floor((w + gap) / (bw + gap)))), hs = waveShape(seed, n);
      for (const [c, alpha] of [[base.current!, 0.2], [top.current!, 1]] as const) {
        if (!c) continue;
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = ink; g.globalAlpha = alpha;
        for (let i = 0; i < n; i++) {
          const bh = Math.min(h, Math.max(4, h * hs[i])), x = i * (bw + gap), y = (h - bh) / 2;
          g.beginPath(); if ((g as any).roundRect) (g as any).roundRect(x, y, bw, bh, 2); else g.rect(x, y, bw, bh); g.fill();
        }
      }
    };
    draw();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(draw) : null; ro?.observe(el);
    return () => ro?.disconnect();
  }, [seed, height]);
  // kemajuan hanya lewat transform (dua lapis saling berlawanan): tidak memicu layout maupun paint ulang kanvas
  useRaf(on, totalMs, (ms, dur) => { const m = mover.current, t = top.current; if (!m || !t) return; const q = (1 - Math.min(1, Math.max(0, ms / dur))) * 100; m.style.transform = `translate3d(${-q}%,0,0)`; t.style.transform = `translate3d(${q}%,0,0)`; });
  return <div style={{ position: 'relative', width: '100%', height }} aria-hidden>
    <canvas ref={base} className="wave" style={{ position: 'absolute', inset: 0, width: '100%', height }} />
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}><div ref={mover} style={{ position: 'absolute', inset: 0, overflow: 'hidden', transform: 'translate3d(-100%,0,0)', willChange: 'transform' }}>
      <canvas ref={top} className="wave" style={{ position: 'absolute', inset: 0, width: '100%', height, transform: 'translate3d(100%,0,0)', willChange: 'transform' }} /></div></div></div>;
}
/** Teks waktu yang berubah sekali per detik langsung di DOM. */
export function TimeText({ on, secs, full = false }: { on: boolean; secs: number; full?: boolean }) {
  const el = useRef<HTMLSpanElement>(null), last = useRef(-1);
  const idle = secs > 0 ? mmss(secs) : '·';
  useRaf(on, 0, (ms) => { const e = el.current; if (!e) return; const sec = on ? Math.floor(ms / 1000) : -2; if (sec === last.current) return; last.current = sec; e.textContent = on ? (full ? `${mmss(sec)} / ${mmss(secs)}` : mmss(sec)) : idle; });
  return <span ref={el} style={{ fontVariantNumeric: 'tabular-nums' }}>{idle}</span>;
}
/** Batang kemajuan: hanya transform (scaleX) lewat ref. */
export function ProgBar({ on, totalMs }: { on: boolean; totalMs: number }) {
  const el = useRef<HTMLDivElement>(null);
  useRaf(on, totalMs, (ms, dur) => { const e = el.current; if (e) e.style.transform = `scaleX(${on ? Math.min(1, Math.max(0, ms / dur)) : 0})`; });
  return <div ref={el} style={{ height: '100%', background: 'var(--ink)', transformOrigin: 'left', transform: 'scaleX(0)', willChange: 'transform' }} />;
}

const rateText = (r: number) => (Number.isInteger(r) ? `${r}×` : `${String(r).replace(/0+$/, '')}×`);
/** Pemutar satu audio: tombol putar, gelombang suara, waktu, dan kecepatan (0.5×–2×). */
export function FileBar({ keyId, url, secs, scope, onStart, keep }: { keyId: number; url: string; secs: number; scope?: unknown; onStart?: () => void; keep?: boolean }) {
  const s = useStore(); const on = s.playing === keyId;
  const box = useRef<HTMLDivElement>(null);
  // berhenti sendiri saat bar hilang dari layar (scroll) atau komponen dilepas (popup/halaman ditutup)
  useEffect(() => {
    if (keep) return;
    const el = box.current; let io: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') { io = new IntersectionObserver(([e]) => { if (!e.isIntersecting && store.playing === keyId) store.stop(); }, { threshold: 0 }); io.observe(el); }
    return () => { io?.disconnect(); if (store.playing === keyId) queueMicrotask(() => { if (store.playing === keyId) store.stop(); }); };
  }, [keyId, keep]);
  const total = Math.max(1, on && s.dur > 0 ? s.dur : secs > 0 ? secs * 1000 : 15000);
  return <div ref={box} className={`fbar${on ? ' on' : ''}`} onClick={(e) => e.stopPropagation()}>
    <button className={`tap pbtn2${on ? ' on' : ''}`} aria-label={on ? 'Jeda' : 'Putar'} onClick={() => { if (!on) onStart?.(); s.playUrl(keyId, url, { scope }).catch(() => toast(s.t('e_server'), { bad: true })); }}><Icon n={on ? 'pause_rounded' : 'play_arrow_rounded'} size={24} /></button>
    <div style={{ flex: 1, minWidth: 0 }}><Wave seed={keyId} on={on} totalMs={total} /></div>
    <span style={{ fontSize: 12.5, fontWeight: 700, color: on ? 'var(--ink)' : 'var(--sub)' }}><TimeText on={on} secs={secs} /></span>
    <button className="tap rate" onClick={() => s.cycleRate()} style={{ color: s.rate === 1 ? 'var(--sub)' : 'var(--acc)' }}>{rateText(s.rate)}</button>
  </div>;
}
export const TopicTag = ({ t }: { t: string }) => t ? <div style={{ padding: '8px 8px 0 0' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: '100%', background: 'var(--soft)', borderRadius: 12, padding: '4px 10px', fontSize: 12.5, fontWeight: 700, color: 'var(--sub)' }}><Icon n="label_outline_rounded" size={14} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t}</span></span></div> : null;
export const fileKey = (a: A, i: number) => (i === 0 ? a.id : -(a.id * 20 + i));
export const bgmUrl = (a: A) => (a.files.find((f) => f.bgm) ?? a.files[0]).url;
/** Foto/video post (upload langsung): berkas diambil dengan sesi login, lalu tampil PERSIS seperti media dari URL (ImageEmbed / VideoEmbed). */
export function MediaView({ a, file }: { a: A; file?: File }) {
  const [src, setSrc] = useState<string | null>(null); const [err, setErr] = useState(false);
  useEffect(() => { if (a.gone) return; let u = ''; let live = true; Api.bytes((file ?? a.files[0])?.url ?? a.url).then((b) => { if (!live) return; if (b) { u = URL.createObjectURL(b); setSrc(u); } else setErr(true); }).catch(() => live && setErr(true)); return () => { live = false; if (u) URL.revokeObjectURL(u); }; }, [a.id, file?.url]);
  if (a.gone) return <div className="embed" style={{ display: 'grid', placeItems: 'center', minHeight: 90, marginRight: 8, padding: 14, textAlign: 'center', color: 'var(--sub)', fontWeight: 600, fontSize: 14 }}>{store.t('video_gone')}</div>;
  if (err) return <div className="embed" style={{ display: 'grid', placeItems: 'center', height: 120, marginRight: 8, color: 'var(--sub)' }}><Icon n="broken_image_outlined" size={28} /></div>;
  if (!src) return <div className="embed" style={{ marginRight: 8, aspectRatio: '4/3', overflow: 'hidden', background: a.blur ? `url(data:image/jpeg;base64,${a.blur}) center/cover` : 'var(--soft)', filter: a.blur ? 'blur(6px)' : undefined }} />;
  return <div>{a.kind === 'video' ? <VideoEmbed url={src} /> : <ImageEmbed src={src} orig="" />}
    {a.ai && (!file || file === a.files[0]) ? <AiTag label={store.t(a.kind === 'video' ? (a.aiKind === 'edited' ? 'ai_video_edit' : 'ai_video') : (a.aiKind === 'edited' ? 'ai_photo_edit' : 'ai_photo'))} /> : null}</div>;
}
/** Foto post: satu foto (atau video lama) seperti biasa; 2-3 foto jadi petak rapi. */
export function Pics({ a }: { a: A }) {
  const pics = a.files.filter((f) => f.kind === 'image' && !f.bgm);
  if (a.kind === 'video' || (a.kind === 'image' && pics.length <= 1)) return a.files.length ? <MediaView a={a} /> : null;
  if (pics.length === 1) return <MediaView a={a} file={pics[0]} />;
  return pics.length ? <PhotoGrid a={a} pics={pics} /> : null;
}
function PhotoTile({ url, blur, wide }: { url: string; blur: string; wide: boolean }) {
  const [src, setSrc] = useState<string | null>(null), [err, setErr] = useState(false), [full, setFull] = useState(false);
  useEffect(() => { let u = '', live = true; Api.bytes(url).then((b) => { if (!live) return; if (b) { u = URL.createObjectURL(b); setSrc(u); } else setErr(true); }).catch(() => live && setErr(true)); return () => { live = false; if (u) URL.revokeObjectURL(u); }; }, [url]);
  return <button className="tap embed" aria-label="Perbesar" disabled={!src} onClick={(e) => { e.stopPropagation(); setFull(true); }} style={{ margin: 0, padding: 0, display: 'grid', placeItems: 'center', aspectRatio: wide ? '2/1' : '1/1', gridColumn: wide ? '1 / -1' : undefined, background: blur ? `url(data:image/jpeg;base64,${blur}) center/cover` : undefined }}>
    {src ? <img src={src} alt="" decoding="async" style={{ width: '100%', height: '100%', maxHeight: 'none', objectFit: 'cover' }} /> : err ? <Icon n="broken_image_outlined" size={28} color="var(--sub)" /> : null}
    {full && src ? <Lightbox src={src} onClose={() => setFull(false)} /> : null}</button>;
}
function PhotoGrid({ a, pics }: { a: A; pics: File[] }) {
  return <div style={{ marginTop: 10 }}>
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginRight: 8 }}>{pics.map((f, i) => <PhotoTile key={f.url} url={f.url} blur={a.blur} wide={pics.length === 3 && i === 0} />)}</div>
    {a.ai && a.files[0]?.kind === 'image' ? <AiTag label={store.t(a.aiKind === 'edited' ? 'ai_photo_edit' : 'ai_photo')} /> : null}</div>;
}
/** Isi berkas post: backsound, foto, lalu tiap audio biasa. Post lama (satu jenis berkas) tampil seperti dulu. */
function PostFilesRaw({ a, scope }: { a: A; scope?: unknown }) {
  const aud = a.files.map((f, i) => ({ f, i })).filter(({ f }) => f.kind === 'audio' && !f.bgm);
  return <>
    {a.bgm ? <BgmBarRaw a={a} /> : null}
    <Pics a={a} />
    {aud.length ? <div>{aud.map(({ f, i }) => <FileBar key={i} keyId={fileKey(a, i)} url={f.url} secs={f.secs ?? 0} scope={scope} onStart={() => store.countPlay(a)} />)}
      {a.ai && a.files[0]?.kind !== 'image' ? <AiTag label={store.t(a.aiKind === 'edited' ? 'ai_audio_edit' : 'ai_audio')} /> : null}</div> : null}
  </>;
}
/** Penanda backsound: terputar otomatis saat post terlihat; pembaca bisa mematikannya. */
function BgmBarRaw({ a }: { a: A }) {
  const s = useStore(); const live = s.bgmKey === a.id && !s.bgmMuted;
  useEffect(() => () => { if (store.bgmKey === a.id) store.stopBgm(); }, [a.id]);
  return <div className="bgm" onClick={(e) => e.stopPropagation()}>
    <Icon n="music_note_rounded" size={18} color={live ? 'var(--acc)' : 'var(--sub)'} />
    <span style={{ flex: 1, color: live ? 'var(--ink)' : 'var(--sub)' }}>{a.bgmSrc > 0 ? `${a.bgmTitle || s.t('jeyp_from')} · @${a.bgmBy} · #${a.bgmSrc}` : s.t('bgm_tag')}</span>
    <button className="tap" style={{ padding: 8 }} aria-label="Backsound" onClick={() => { s.setBgmMuted(!s.bgmMuted); if (s.bgmKey !== a.id && !s.bgmMuted && a.files.length) s.playBgm(a.id, bgmUrl(a)); }}><Icon n={s.bgmMuted ? 'volume_off_rounded' : 'volume_up_rounded'} size={20} color={live ? 'var(--ink)' : 'var(--sub)'} /></button>
  </div>;
}

export function OwnerRow({ a, more }: { a: A; more?: () => void }) {
  const s = useStore(); const guest = useGuest(); const r = useRouter();
  const gl = (e: React.MouseEvent) => { if (guest) { e.preventDefault(); e.stopPropagation(); r.push('/login'); } };
  return <div className="hrow" onClickCapture={gl}>
    <Link href={`/@${a.owner}`} onClick={(e) => e.stopPropagation()}><Avatar url={a.ownerAvatar} name={a.ownerName} size={42} /></Link>
    <Link href={`/@${a.owner}`} onClick={(e) => e.stopPropagation()} style={{ flex: 1, minWidth: 0, textDecoration: 'none', color: 'inherit' }}>
      <div style={{ display: 'flex', alignItems: 'center' }}><span className="hname" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.owner}</span>{a.ownerVerified ? <Verified u={a.owner} /> : null}</div>
      <div className="hsub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.when(a.created)}{a.edited > 0 ? ` · ${s.t('edited')}` : ''}</div></Link>
    {more ? <IconBtn n="more_horiz_rounded" color="var(--sub)" onClick={more} label="Menu" /> : null}
  </div>;
}

export function ActBtn({ k, onClick, on, count }: { k: 'sorot' | 'comment' | 'save' | 'share'; onClick: () => void; on?: boolean; count?: number }) {
  const label = { sorot: 'Sorot', comment: 'Komentar', save: 'Simpan', share: 'Bagikan' }[k];
  return <button className={`tap act${on ? ` on ${k}` : ''}`} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }}>
    <span key={String(on)} style={{ display: 'inline-flex', animation: on ? 'pop .5s cubic-bezier(.2,.8,.2,1)' : undefined }}><HIcon k={k} filled={on && (k === 'sorot' || k === 'save')} size={22} /></span>
    {count != null ? <span>{store.fmt(count)}</span> : null}</button>;
}
/** Aksi di bawah post: sorot, komentar, simpan, bagikan. */
export function PostActions({ a, onComments }: { a: A; onComments?: () => void }) {
  const s = useStore(); const r = useRouter(); const guest = useGuest();
  return <div>
    <div className="actrow" onClickCapture={(e) => { if (guest) { e.stopPropagation(); e.preventDefault(); r.push('/login'); } }}>
      <ActBtn k="sorot" on={a.liked} count={a.likes} onClick={() => likeAudio(a)} />
      <ActBtn k="comment" count={a.comments} onClick={onComments ?? (() => r.push(`/p/${postCode(a.id)}`))} />
      <span style={{ flex: 1 }} />
      <ActBtn k="save" on={a.saved} onClick={() => savePost(a)} />
      <ActBtn k="share" onClick={() => sharePost(a)} />
    </div>
    <div className="cnts">{a.files.some((f) => f.kind === 'audio' && !f.bgm) ? `${s.fmt(a.views)} ${s.t('views')} · ${s.fmt(a.plays)} ${s.t('plays')}` : `${s.fmt(a.views)} ${s.t('views')}`}</div>
  </div>;
}

/** Tombol kutip: pindah halaman lewat router (SPA), tanpa memuat ulang. */
function QuoteBtn({ a, close }: { a: A; close: () => void }) {
  const s = useStore(); const r = useRouter();
  return <PBtn ghost icon="format_quote_rounded" onClick={() => { close(); r.push(`/new?quote=${encodeURIComponent(postLink(a.id))}`); }}>{s.t('quote_act')}</PBtn>;
}
function EditBtn({ a, close }: { a: A; close: () => void }) {
  const s = useStore(); const r = useRouter();
  return <PBtn ghost icon="edit_outlined" onClick={() => { close(); r.push(`/new?edit=${a.id}`); }}>{s.t('edit_post')}</PBtn>;
}
export function postMenu(a: A, onDeleted?: () => void) {
  const s = store, mine = s.me?.username === a.owner;
  return sheet((close) => <div className="stack" style={{ gap: 10 }}>
    {mine ? <div style={{ background: 'var(--soft, rgba(0,0,0,.05))', borderRadius: 18, padding: '12px 16px', display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--sub)' }}>{s.t('posted_to')}</div>
      <AudChip rand={a.rand} to={a.to.map((u: any) => u.username ?? u)} />
      <div style={{ fontSize: 14, fontWeight: 700 }}>{[a.inRand ? s.t('where_rand') : '', a.inHups ? s.t('where_hups') : ''].filter(Boolean).join(' · ')}</div>
    </div> : null}
    <PBtn ghost hk="share" onClick={() => { close(); sharePost(a); }}>{s.t('share')}</PBtn>
    {s.me ? <QuoteBtn a={a} close={close} /> : null}
    {mine && Date.now() - a.created <= 600000 ? <EditBtn a={a} close={close} /> : null}
    {mine ? <PBtn ghost icon="delete_outline_rounded" fg="var(--heart)" onClick={async () => {
      close();
      if (!(await confirmDlg(s.t('delete'), s.t('delete_audio_q'), s.t('delete'), true))) return;
      try { await Api.req('DELETE', `/audios/${a.id}`); onDeleted?.(); } catch (e) { toast(s.err(e), { bad: true }); }
    }}>{s.t('delete')}</PBtn> : s.me ? <PBtn ghost icon="flag_outlined" onClick={() => { close(); reportSheet({ audio: a.id }); }}>{s.t('report')}</PBtn> : null}
  </div>);
}

/** Kartu post (daftar Hups, profil): teks dipangkas 6 baris; teks lengkap di halaman post. */
const fullTexts = new Map<number, Promise<string | null>>();
const loadFullText = (id: number) => { let p = fullTexts.get(id); if (!p) { p = Api.req('GET', `/posts/${id}`).then((j) => (typeof j.text === 'string' ? j.text : null)).catch(() => { fullTexts.delete(id); return null; }); fullTexts.set(id, p); } return p; };
/** Di daftar Hups teks tampil penuh; post panjang diambil utuh saat kartu mendekati layar. */
export function PostCard({ a, scope, onDeleted }: { a: A; scope?: unknown; onDeleted?: () => void }) {
  const s = useStore(); const r = useRouter(); useUnlock(a); const guest = useGuest();
  const ref = useRef<HTMLDivElement>(null); const [full, setFull] = useState<string | null>(null);
  const text = (full ?? a.text ?? a.desc).trim();
  useEffect(() => { store.countView(a); }, [a.id]);
  useEffect(() => {
    if (!a.long || a.text || full != null) return; const el = ref.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); loadFullText(a.id).then((t) => t != null && setFull(t)); } }, { rootMargin: '700px 0px' });
    io.observe(el); return () => io.disconnect();
  }, [a.id, a.long, a.text, full]);
  return <article ref={ref} className="hcard tap" style={{ display: 'block', cursor: 'pointer', textAlign: 'left' }} data-id={a.id} onClick={() => r.push(guest ? '/login' : `/p/${postCode(a.id)}`)}
    itemScope itemType="https://schema.org/SocialMediaPosting">
    <OwnerRow a={a} more={() => postMenu(a, onDeleted)} />
    {a.takedown ? <TakedownCard td={a.takedown} kind="post" id={a.id} mine={s.me?.username === a.owner} /> : <>
    <div style={{ padding: '8px 8px 0 0' }}><AudChip rand={a.rand} to={a.to} /></div>
    <TopicTag t={a.topic} />
    {text ? <div style={{ padding: '10px 8px 0 0' }}><MentionText text={text} hideQuote ptag={a.ptag} /></div> : null}
    <PostMedia text={text} media={a.media} />
    <LockedParts a={a} /><GuestCover a={a} text={text} />
    <PollView a={a} />
    {a.files.length ? <div style={{ paddingRight: 8 }}><PostFiles a={a} scope={scope} /></div> : a.bgmGone ? <div className="bgm" style={{ color: 'var(--sub)' }}><Icon n="volume_off_rounded" size={18} color="var(--sub)" /><span style={{ flex: 1 }}>{s.t('bgm_gone')}</span></div> : null}
    <div style={{ display: 'flex', flexWrap: 'wrap', paddingTop: 2 }}>{a.pinned ? <PinTag /> : null}<UnlockChip a={a} /><ExpiryChip a={a} /></div>
    <div style={{ height: 4 }} />
    <PostActions a={a} />
    </>}
  </article>;
}

export const PostFiles = (p: React.ComponentProps<typeof PostFilesRaw>) => <GuestHide><PostFilesRaw {...p} /></GuestHide>;
