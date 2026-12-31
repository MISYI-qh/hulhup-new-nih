'use client';
import { LockedParts } from './lock';
import { GuestHide } from './guest';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Icon, HIcon } from './Icon';
import { Api, arr, store, useStore } from '@/lib/store';

import { useRouter } from 'next/navigation';
import { firstUrl, kindOfUrl, linkRe, linkUri, proxied, trimLink, mediaUrl, quoteRef, mediaRefs, embedOf, socialHost, postCode } from '@/lib/links';
import { A } from '@/lib/store';
import { FileBar, Pics, fileKey } from './post';
import { PollView, ExpiryChip, PinTag } from './pollx';
import { VPlayer } from './vplayer';

/** PP bawaan: logo Hulhup putih abu-abu (sama dengan app NoAvatar). */
export const NoAvatar = () => <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" style={{ display: 'block' }}><rect width="100" height="100" fill="#8E8E96" />
  <ellipse cx="37.7" cy="45.3" rx="10.4" ry="12.5" fill="#fff" /><ellipse cx="62.6" cy="45.3" rx="10.4" ry="12.5" fill="#fff" /><circle cx="40" cy="42.1" r="4.6" fill="#8E8E96" /><circle cx="65.2" cy="42.1" r="4.6" fill="#8E8E96" />
  <rect x="20.2" y="50" width="59.9" height="17.5" rx="5.8" fill="#DDDDE2" /></svg>;
export function Avatar({ url, name, size }: { url?: string | null; name: string; size: number }) {
  const [bad, setBad] = useState(false);
  const off = !!url && /\/users\/(ddouq|misyi|hulhup)\/avatar/.test(url);
  return <span className="avatar" role="img" aria-label={name} style={{ width: size, height: size, ...(off ? { background: 'var(--bg)' } : {}) }}>
    {url && !bad ? <img src={mediaUrl(url)} alt="" width={size} height={size} loading="lazy" decoding="async" style={off ? { objectFit: 'contain' } : undefined} onError={() => setBad(true)} /> : <NoAvatar />}</span>;
}
/** Warna centang dari server (GET /badges): ungu = segelintir akun, biru = organisasi/perusahaan >2 orang, oranye = pengguna biasa. */
const BADGE_MAP: Record<string, string> = {};
if (typeof window !== 'undefined') Api.req('GET', '/badges').then((j: any) => { Object.assign(BADGE_MAP, j.badges || {}); store.poke(); }).catch(() => {});
export const badgeColor = (u?: string) => '#8B5CF6';
export const Verified = ({ size = 15, u }: { size?: number; u?: string }) => <Icon n="verified_rounded" size={size} color={badgeColor(u)} style={{ marginLeft: 4 }} />;

export function AiTag({ label }: { label: string }) { return <div className="aitag"><Icon n="auto_awesome_rounded" size={13} color="#d6336c" />{label}</div>; }

/** Buka tautan: halaman Hulhup dibuka di dalam situs, situs lain di tab baru. */

/** Teks polos (halaman Tentang, Kebijakan, dll.) dengan tautan yang bisa diketuk. */
export function Linked({ text }: { text: string }) {
  const out: React.ReactNode[] = []; let last = 0, k = 0;
  for (const m of text.matchAll(linkRe())) {
    const shown = trimLink(m[0]), u = linkUri(shown); if (!shown || !u) continue;
    const ours = u.hostname === 'hulhup.my.id';
    out.push(text.slice(last, m.index), <a key={k++} className="hlink" href={ours ? u.pathname : u.toString()} {...(ours ? {} : { target: '_blank', rel: 'noopener' })}>{shown}</a>);
    last = m.index! + shown.length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

/** Tag khusus @ddouq (ala Meta AI di Threads): hanya untuk akun yang punya akses. */
export const PhTag = () => <Link href="/@ddouq" className="phtag" onClick={(e) => e.stopPropagation()}><img src="/ddouq.png" alt="" width={18} height={18} />ddouq</Link>;
/** Baris "ddouq lagi mikir/nyari" (animasi). label = "run:<jenis>|<teks>". */
export function PhRun({ label, size = 26 }: { label?: string; size?: number }) {
  const m = /^run:([a-z]+)(?:\|(.*))?$/.exec(label ?? ''); const k = m?.[1] ?? 'mikir'; const t = m?.[2] || 'mikir…';
  const ic = k === 'web' ? 'language_rounded' : k === 'page' ? 'link_rounded' : k === 'audio' || k === 'media' ? 'headphones_rounded' : k === 'image' ? 'image_rounded' : k === 'video' ? 'videocam_rounded' : null;
  return <div className="phrun"><span className="phlogo" style={{ width: size, height: size }}><img src="/ddouq.png" alt="" width={size} height={size} /></span>{ic ? <Icon n={ic} size={16} color="var(--sub)" /> : null}<span className="phl">{t}</span><i /><i /><i /></div>;
}
/** Teks balasan ddouq yang muncul perlahan (mengetik); from0 = mulai dari kosong. */
export function Typed({ text, from0, ...rest }: { text: string; from0: boolean; [k: string]: any }) {
  const [n, setN] = useState(from0 ? 0 : text.length);
  useEffect(() => {
    if (n >= text.length) return;
    const t = setTimeout(() => setN((x) => Math.min(text.length, x + Math.max(1, Math.ceil((text.length - x) / 8)))), 28);
    return () => clearTimeout(t);
  }, [n, text]);
  return <MentionText text={n >= text.length ? text : text.slice(0, n)} {...rest} />;
}
export function MentionText({ text, className, style, clamp, hideQuote, ptag }: { text: string; className?: string; style?: React.CSSProperties; clamp?: number; hideQuote?: boolean; ptag?: boolean }) {
  const out: React.ReactNode[] = []; let last = 0, k = 0; const qr = hideQuote ? quoteRef(text) : null; const hid = hideQuote ? (qr ? [qr] : mediaRefs(text, !!store.me)) : []; const hat = new Set(hid.map((x) => x.at)); const q = hid.length ? hid[0] : null;
  const re = new RegExp(`${linkRe().source}|@([a-z0-9_]{3,20})`, 'gi');
  for (const m of text.matchAll(re)) {
    const raw = m[0], tag = m[2] != null, shown = tag ? raw : trimLink(raw);
    if (!shown) continue;
    const at = m.index!;
    if (hat.size && !tag && hat.has(at)) { if (at > last) out.push(text.slice(last, at).replace(/\s+$/, '')); last = at + shown.length; continue; }
    if (at > last) out.push(text.slice(last, at));
    out.push(tag && ptag && m[2].toLowerCase() === 'ddouq' ? <PhTag key={k++} />
      : tag
      ? <Link key={k++} href={`/@${m[2].toLowerCase()}`} className="mention" onClick={(e) => e.stopPropagation()}>{shown}</Link>
      : <a key={k++} className="hlink" href={linkUri(shown)?.toString() ?? '#'} target="_blank" rel="noopener noreferrer nofollow ugc" onClick={(e) => e.stopPropagation()}>{shown}</a>);
    last = at + shown.length;
  }
  if (last < text.length) out.push(q ? text.slice(last).replace(/^\s+/, '') : text.slice(last));
  if (q && !out.some((x) => typeof x !== 'string' || x.trim())) return null;
  return <div className={className ?? 'htext'} style={{ ...(clamp ? { display: '-webkit-box', WebkitLineClamp: clamp, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}), ...style }}>{out}</div>;
}

/** Saran akun saat mengetik @… di kolom teks. */
export function MentionBar({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  const [users, setUsers] = useState<any[]>([]); const [done, setDone] = useState(''); const q = useRef(''); const seq = useRef(0); const t = useRef<any>(null); const s = useStore();
  useEffect(() => {
    const m = /@([a-z0-9_]{1,20})$/.exec(value), nq = m?.[1] ?? '';
    if (nq === q.current) return; q.current = nq; clearTimeout(t.current);
    if (!nq) { setUsers([]); setDone(''); return; }
    const my = ++seq.current;
    t.current = setTimeout(async () => { try { const j = await Api.req('GET', `/search?q=${encodeURIComponent(nq)}&m=1`); if (my === seq.current) { setUsers(arr(j.users).slice(0, 6)); setDone(nq); } } catch {} }, 280);
  }, [value]);
  useEffect(() => () => clearTimeout(t.current), []);
  const m0 = /@([a-z0-9_]{1,20})$/.exec(value), cur = m0?.[1] ?? '';
  const locked = !!s.me && cur.length >= 2 && done === cur && 'ddouq'.startsWith(cur) && !users.some((u) => u.username === 'ddouq');
  if (!users.length && !locked) return null;
  return <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>{locked ? <div className="chip" style={{ flex: 'none', padding: '4px 14px 4px 6px', opacity: .65 }}><img src="/ddouq.png" alt="" width={28} height={28} style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--bg)' }} /><span style={{ fontWeight: 700 }}>{s.t('pz_locked_tag')}</span></div> : null}{users.map((u) => (
    <button key={u.username} className="tap chip" style={{ padding: '4px 14px 4px 6px', flex: 'none' }} onClick={() => { const m = /@([a-z0-9_]{1,20})$/.exec(value); if (m) { onPick(`${value.slice(0, m.index)}@${u.username} `); setUsers([]); } }}>
      <Avatar url={u.avatar} name={u.name} size={28} /><span style={{ fontWeight: 700 }}>@{u.username}</span></button>))}</div>;
}

const quotes = new Map<string, Promise<A | null>>();
function fetchQuote(id: number) {
  const key = `${id}:${store.me?.username ?? ''}`; let p = quotes.get(key);
  if (!p) { p = Api.req('GET', `/posts/${id}`).then((j) => (j.post ? new A(j.post) : null)).catch((e) => { const c = `${e?.code ?? e?.message ?? ''}`; if (/server|network|offline|fetch/i.test(c)) quotes.delete(key); return null; }); quotes.set(key, p); }
  return p;
}

/** Kutipan post Hulhup di dalam post lain (seperti Threads): langsung tampil, tanpa mengetuk. Dimuat saat mendekati layar. */
export function QuoteCard({ id }: { id: number }) {
  const s = useStore(); const r = useRouter(); const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false); const [a, setA] = useState<A | null | undefined>(undefined);
  useEffect(() => {
    const el = ref.current; if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); setSeen(true); } }, { rootMargin: '500px 0px' });
    io.observe(el); return () => io.disconnect();
  }, [seen]);
  useEffect(() => { if (!seen) return; let on = true; setA(undefined); fetchQuote(id).then((x) => on && setA(x)); return () => { on = false; }; }, [seen, id, s.me?.username]);
  if (a === undefined) return <div ref={ref} className="embed quote"><div className="sk" style={{ height: 112, borderRadius: 0 }} /></div>;
  if (a === null) return <div ref={ref} className="embed quote na" onClick={(e) => e.stopPropagation()}><Icon n="lock_outline_rounded" size={18} color="var(--sub)" /><span>{s.t('quote_na')}</span></div>;
  const text = (a.text ?? a.desc ?? '').trim(); const go = (e: React.SyntheticEvent) => { e.stopPropagation(); r.push(`/p/${postCode(a.id)}`); };
  return <div ref={ref} className="embed quote tap" role="link" tabIndex={0} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter') go(e); }}>
    {a.pprof ? <div className="qh"><Avatar url={a.ownerAvatar} name={a.ownerName} size={26} />
      <b>{a.ownerName}</b>{a.ownerVerified ? <Verified size={14} u={a.owner} /> : null}<span className="qs">{a.owner} · {s.when(a.created)}</span></div> : null}
    {text ? <div className="qt"><MentionText text={text.replace(/\s+$/, '')} hideQuote ptag={a.ptag} /></div> : null}
    {quoteRef(text) ? <MediaStrip items={a.media ?? []} /> : <div className="qm"><PostMedia text={text} media={a.media} /></div>}
    {a.hidden.length ? <LockedParts a={a} /> : null}
    <Pics a={a} />
    {(() => { const i = a.files.findIndex((f) => f.kind === 'audio' && !f.bgm); return i >= 0 ? <div style={{ padding: '4px 0 0' }}><FileBar keyId={fileKey(a, i)} url={a.files[i].url} secs={a.files[i].secs ?? 0} onStart={() => store.countPlay(a)} /></div> : null; })()}
    {a.poll || a.pinned || a.expiresAt ? <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} style={{ cursor: 'default' }}>{a.poll ? <PollView a={a} /> : null}<div style={{ display: 'flex', flexWrap: 'wrap' }}>{a.pinned ? <PinTag /> : null}<ExpiryChip a={a} /></div></div> : null}
    <div className="qf"><span><HIcon k="sorot" size={16} />{a.likes}</span><span><HIcon k="comment" size={16} />{a.comments}</span></div>
  </div>;
}

const previews = new Map<string, Promise<any | null>>();
function fetchPreview(url: string) {
  if (!store.me) return Promise.resolve(null);
  let p = previews.get(url);
  if (!p) { p = Api.req('GET', `/preview?url=${encodeURIComponent(url)}`).then((j) => (j.preview && typeof j.preview === 'object' ? j.preview : null)).catch(() => { previews.delete(url); return null; }); previews.set(url, p); }
  return p;
}
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Tampilan otomatis untuk tautan di post: gambar, video, audio, atau kartu halaman, tanpa mengetuk tautannya. */
export function LinkEmbed({ url }: { url: string }) {
  const s = useStore(); const [p, setP] = useState<any | null>(null); const [done, setDone] = useState(false);
  const k = kindOfUrl(url), fr = embedOf(url);
  useEffect(() => { let on = true; if (!fr && (k === 'page' || k === 'image')) fetchPreview(url).then((x) => { if (on) { setP(x); setDone(true); } }); return () => { on = false; }; }, [url, k, s.me?.username]);
  if (fr) return <FrameEmbedView e={fr} url={url} />;
  if (k === 'video') return <VideoEmbed url={url} />;
  if (k === 'audio') return <AudioEmbed url={url} host={host(url)} />;
  if (!p) return done && socialHost(url) ? <OpenCard url={url} /> : done ? <ImageEmbed src={url} orig={url} quiet={k !== 'image'} /> : null; // pratinjau gagal: gambar langsung dimuat dari alamat aslinya
  if (p.quote) return <SiteQuote url={url} p={p} />;
  if (p.video) return <VideoEmbed url={`${p.video}`} poster={p.image ? proxied(`${p.image}`) : undefined} tall={socialHost(url)} orig={url} />;
  switch (`${p.kind}`) {
    case 'image': return <ImageEmbed src={proxied(`${p.src}`)} orig={`${p.url}`} />;
    case 'video': return <VideoEmbed url={`${p.url}`} />;
    case 'audio': return <AudioEmbed url={`${p.url}`} host={host(url)} />;
  }
  return <PageCard url={url} p={p} />;
}

/** Post X / Threads: tampil seperti kutipan, dengan tulisan asal situsnya. */
function SiteQuote({ url, p }: { url: string; p: any }) {
  const q = p.quote, from = q.source === 'x' ? 'X' : 'Threads', photos: string[] = (q.photos ?? []).filter(Boolean);
  const [full, setFull] = useState('');
  const hide = (e: React.SyntheticEvent) => ((e.target as HTMLElement).style.visibility = 'hidden');
  return <div className="embed" style={{ marginRight: 8, padding: 12, cursor: 'default' }} onClick={(e) => e.stopPropagation()}>
    <a className="tap" href={linkUri(url)?.toString()} target="_blank" rel="noopener noreferrer nofollow ugc" style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {q.avatar ? <img src={proxied(q.avatar)} alt="" width={24} height={24} onError={hide} style={{ width: 24, height: 24, borderRadius: '50%', flex: 'none' }} /> : null}
        <b style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{q.name}</b>
        <span style={{ fontSize: 13, color: 'var(--sub)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>@{q.user}</span>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--sub)', flex: 'none' }}>{store.t('from_site').replace('{s}', from)}</span></div>
      {q.text ? <div style={{ marginTop: 6, fontSize: 14.5, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 8, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{q.text}</div> : null}
    </a>
    {p.video ? <div style={{ marginTop: 8, marginRight: -8 }}><VideoEmbed url={`${p.video}`} poster={p.image ? proxied(`${p.image}`) : undefined} orig={url} /></div>
      : photos.length ? <div style={{ display: 'grid', gridTemplateColumns: photos.length > 1 ? '1fr 1fr' : '1fr', gap: 4, marginTop: 8 }}>{photos.slice(0, 4).map((f) => <img key={f} src={proxied(f)} alt="" loading="lazy" decoding="async" onClick={() => setFull(proxied(f))} style={{ width: '100%', maxHeight: 420, aspectRatio: photos.length > 1 ? '1' : undefined, objectFit: 'cover', borderRadius: 14, cursor: 'zoom-in' }} />)}</div> : null}
    {full ? <Lightbox src={full} onClose={() => setFull('')} /> : null}
  </div>;
}

/** Pemutar sematan situs lain langsung tampil di dalam post (iframe resmi, dimuat malas saat mendekati layar). */
function FrameEmbedView({ e, url }: { e: import('@/lib/links').FrameEmbed; url: string }) {
  const ref = useRef<HTMLDivElement>(null); const [seen, setSeen] = useState(false);
  const yt = e.host === 'YouTube' ? (e.src.match(/\/embed\/([\w-]+)/)?.[1] ?? '') : ''; const [go, setGo] = useState(false);
  useEffect(() => { // dimuat saat mendekati layar; dilepas (berhenti memutar) saat sudah jauh keluar layar
    const el = ref.current; if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver(([x]) => setSeen(x.isIntersecting), { rootMargin: '0px 0px' });
    io.observe(el); return () => io.disconnect();
  }, []);
  return <div ref={ref} className="embed frame" style={{ marginRight: 8, background: 'var(--soft)', position: 'relative', ...(e.ratio ? { aspectRatio: e.ratio, maxHeight: 440 } : { height: e.h }) }} onClick={(x) => x.stopPropagation()}>
    {seen && yt && !go ? <button type="button" aria-label="Putar" onClick={(x) => { x.stopPropagation(); setGo(true); }} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, padding: 0, cursor: 'pointer', background: `#000 url(https://i.ytimg.com/vi/${yt}/hqdefault.jpg) center/cover` }}><span style={{ position: 'absolute', left: '50%', top: '50%', width: 64, height: 64, marginLeft: -32, marginTop: -32, borderRadius: '50%', background: 'rgba(0,0,0,.62)', display: 'grid', placeItems: 'center' }}><Icon n="play_arrow_rounded" size={38} color="#fff" /></span><span style={{ position: 'absolute', left: 8, right: 8, bottom: 8, color: 'rgba(255,255,255,.8)', fontSize: 11.5, textAlign: 'center' }}>{store.t('ext_note').replace('{h}', e.host)}</span></button> : null}
    {seen && (!yt || go) ? <iframe src={go ? e.src + '&autoplay=1' : e.src} title={e.host} loading="lazy" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }} /> : null}
    {!yt ? <a href={url} target="_blank" rel="noopener noreferrer nofollow ugc" aria-label={e.host} className="frame-open" onClick={(x) => x.stopPropagation()}><Icon n="open_in_new_rounded" size={16} /></a> : null}
  </div>;
}

/** Cadangan bila pratinjau situs sosial tidak bisa diambil: kartu kecil yang membuka tautan aslinya. */
function OpenCard({ url }: { url: string }) {
  return <a className="tap embed" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 14, marginRight: 8, textDecoration: 'none', color: 'inherit' }} href={linkUri(url)?.toString()} target="_blank" rel="noopener noreferrer nofollow ugc" onClick={(e) => e.stopPropagation()}>
    <Icon n="open_in_new_rounded" size={20} color="var(--sub)" /><span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{host(url)}</span></a>;
}

function PageCard({ url, p }: { url: string; p: any }) {
  const img = proxied(`${p.image ?? ''}`), icon = proxied(`${p.icon ?? ''}`), site = `${p.site ?? ''}` || `${p.host ?? ''}`;
  const hide = (e: React.SyntheticEvent) => ((e.target as HTMLElement).style.display = 'none');
  return <a className="tap embed" style={{ display: 'block', marginRight: 8, textDecoration: 'none', color: 'inherit' }} href={linkUri(url)?.toString()} target="_blank" rel="noopener noreferrer nofollow ugc" onClick={(e) => e.stopPropagation()}>
    {img ? <img className="pimg" src={img} alt="" loading="lazy" decoding="async" onError={hide} /> : null}
    <div className="pg">
      <div className="site">{icon ? <img src={icon} alt="" width={14} height={14} style={{ borderRadius: 4, width: 14, height: 14, flex: 'none', background: 'none', objectFit: 'contain' }} onError={hide} /> : null}<span>{site}</span></div>
      {p.title ? <b>{p.title}</b> : null}
      {p.desc ? <div className="ds">{p.desc}</div> : null}
    </div></a>;
}
export function ImageEmbed({ src, orig, quiet }: { src: string; orig: string; quiet?: boolean }) {
  const [bad, setBad] = useState(false), [full, setFull] = useState(false);
  if (bad && quiet) return null;
  if (bad) return <div className="embed" style={{ padding: 14, marginRight: 8, display: 'flex', gap: 10, color: 'var(--sub)' }}><Icon n="broken_image_outlined" />{host(orig || src)}</div>;
  return <>
    <button className="tap embed im nat" style={{ display: 'block', marginRight: 8, padding: 0, width: '100%' }} aria-label="Perbesar" onClick={(e) => { e.stopPropagation(); setFull(true); }}><img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBad(true)} /></button>
    {full ? <Lightbox src={src} onClose={() => setFull(false)} /> : null}
  </>;
}
/** Zoom: cubit 2 jari, roda mouse, ketuk 2x; geser saat diperbesar. */
export function ZoomBox({ children }: { children: React.ReactNode }) {
  const [t, setT] = useState({ s: 1, x: 0, y: 0 }); const T = useRef(t); T.current = t;
  const pts = useRef(new Map<number, { x: number; y: number }>()); const last = useRef({ d: 0, x: 0, y: 0, tap: 0 });
  const set = (n: { s: number; x: number; y: number }) => { const s = Math.min(6, Math.max(1, n.s)); setT(s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: n.x, y: n.y }); };
  const dist = () => { const p = [...pts.current.values()]; return p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; };
  return <div onClick={(e) => e.stopPropagation()}
    onWheel={(e) => set({ ...T.current, s: T.current.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15) })}
    onDoubleClick={() => set(T.current.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 })}
    onPointerDown={(e) => { pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); last.current.d = dist(); last.current.x = e.clientX; last.current.y = e.clientY; }}
    onPointerMove={(e) => { if (!pts.current.has(e.pointerId)) return; pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.current.size > 1) { const d = dist(); if (last.current.d) set({ ...T.current, s: T.current.s * d / last.current.d }); last.current.d = d; }
      else if (T.current.s > 1) { set({ ...T.current, x: T.current.x + e.clientX - last.current.x, y: T.current.y + e.clientY - last.current.y }); last.current.x = e.clientX; last.current.y = e.clientY; } }}
    onPointerUp={(e) => { pts.current.delete(e.pointerId); last.current.d = 0; }} onPointerCancel={(e) => { pts.current.delete(e.pointerId); last.current.d = 0; }}
    style={{ touchAction: 'none', transform: `translate(${t.x}px,${t.y}px) scale(${t.s})`, transition: pts.current.size ? 'none' : 'transform .15s', cursor: t.s > 1 ? 'grab' : 'zoom-in' }}>{children}</div>;
}
export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { window.removeEventListener('keydown', k); document.body.style.overflow = o; }; }, []);
  return createPortal(<div className="lbx" onClick={(e) => { e.stopPropagation(); onClose(); }}><ZoomBox><img src={src} alt="" draggable={false} /></ZoomBox><button className="lbx-x tap" aria-label="Tutup" onClick={(e) => { e.stopPropagation(); onClose(); }}><Icon n="close_rounded" size={24} /></button></div>, document.body);
}
/** Video dari URL: tidak diunduh sampai diketuk (hemat kuota), lalu langsung diputar di tempat. */
export function VideoEmbed({ url, poster, orig }: { url: string; poster?: string; tall?: boolean; orig?: string }) {
  const [on, setOn] = useState(false), [bad, setBad] = useState(false), [ratio, setRatio] = useState(0);
  // video.twimg.com menolak permintaan yang membawa alamat situs lain, jadi diputar dalam bingkai tanpa referrer
  if (/^https:\/\/video\.twimg\.com\//i.test(url)) return <div className="embed" style={{ marginRight: 8, background: '#000' }} onClick={(e) => e.stopPropagation()}>
    <iframe title="video" sandbox="allow-same-origin" allow="fullscreen" allowFullScreen srcDoc={`<meta name="referrer" content="no-referrer"><body style="margin:0;background:#000"><video controls playsinline preload="metadata" style="width:100%;height:100vh" src="${url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}#t=0.4"${poster ? ` poster="${poster.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : ''}></video>`} style={{ display: 'block', width: '100%', aspectRatio: '16/9', border: 0 }} /></div>;
  if (bad) return <a className="embed" style={{ display: 'grid', placeItems: 'center', height: 120, marginRight: 8, background: 'var(--soft)', color: 'var(--ink)' }} href={orig ?? url} target="_blank" rel="noopener noreferrer"><Icon n="open_in_new_rounded" size={34} /></a>;
  return <div className="embed vemb" style={{ marginRight: 8 }} onClick={(e) => e.stopPropagation()}>
    {on ? <VPlayer url={url} poster={poster} maxH={440} onBad={() => setBad(true)} /> : <div className={'vpre' + (poster ? '' : ' np')} style={poster ? undefined : ratio ? { width: `min(100%, calc(min(70vh,560px) * ${ratio}))`, aspectRatio: String(ratio) } : { width: '100%' }}>
      {poster ? <img src={poster} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} /> : <video src={mediaUrl(url) + '#t=0.4'} preload="metadata" muted playsInline onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setRatio(v.videoWidth / v.videoHeight); }} style={ratio ? { display: 'block', width: '100%', height: '100%', maxHeight: 'none', objectFit: 'cover', background: '#000' } : { display: 'block', width: '100%', maxHeight: 'min(70vh,560px)', objectFit: 'contain', background: '#000' }} />}
      <button className="vp-big tap" aria-label="Putar" onClick={() => { store.stop(); setOn(true); }}><Icon n="play_arrow_rounded" size={40} /></button></div>}
  </div>;
}
function hashCode(s: string) { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h; }
function AudioEmbed({ url, host: h }: { url: string; host: string }) {
  const key = -(hashCode(url) & 0x3fffffff) - 1000;
  let name = h; try { name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || h); } catch {}
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { // keluar dari layar -> hentikan audio ini
    const el = ref.current; if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([x]) => { if (!x.isIntersecting && store.playing === key) store.stop(); }, { threshold: 0 });
    io.observe(el); return () => io.disconnect();
  }, [key]);
  return <div ref={ref} style={{ paddingRight: 8 }}><FileBar keyId={key} url={url} secs={0} />
    <div style={{ padding: '4px 0 0 6px', color: 'var(--sub)', fontSize: 11.5 }}>{name} · {store.t('ext_note').replace('{h}', h)}</div></div>;
}
/** Deretan media dari URL: digeser ke samping seperti Threads, tiap item tampil langsung. */
function PostMediaRaw({ text, media }: { text: string; media?: string[] }) {
  const s = useStore(); const q = quoteRef(text);
  const list: string[] = [...(media ?? [])];
  if (!q) for (const r of mediaRefs(text, !!s.me)) if (!list.includes(r.url)) list.push(r.url);
  if (!q) { // tautan halaman biasa (kartu) menyusul di belakang media
    for (const m of text.matchAll(linkRe())) { const raw = trimLink(m[0]); if (!raw || raw.startsWith('@')) continue; const u = linkUri(raw)?.toString(); if (u && !list.includes(u)) list.push(u); }
  }
  return <>{q ? <QuoteCard id={q.id} /> : null}<MediaStrip items={list} /></>;
}
export function MediaStrip({ items }: { items: string[] }) {
  if (!items?.length) return null;
  const one = items.length === 1;
  return <div className="mstrip" onClick={(e) => e.stopPropagation()}>
    {items.map((u, i) => <div key={u + i} className="msi" style={one ? { width: '100%' } : undefined}><LinkEmbed url={u} /></div>)}
  </div>;
}
/** Kartu kutipan di penulis (ala Threads): tautan post Hulhup keluar dari kolom teks dan jadi kartu dengan tombol hapus. */
export function QuoteSlot({ url, onClear }: { url: string; onClear: () => void }) {
  const q = quoteRef(url); if (!q) return null;
  return <div className="qslot"><QuoteCard id={q.id} /><button className="tap" aria-label="Hapus kutipan" onClick={onClear}><Icon n="close_rounded" size={16} /></button></div>;
}
/** Pisahkan tautan post Hulhup pertama dari teks (kalau belum ada kutipan terpasang). */
export function pullQuote(text: string): { text: string; quote: string | null } {
  const q = quoteRef(text); if (!q) return { text, quote: null };
  const url = text.slice(q.at, q.at + q.len);
  return { text: (text.slice(0, q.at) + text.slice(q.at + q.len)).replace(/[ \t]+\n/g, '\n').replace(/^\s+/, '').replace(/ {2,}/g, ' '), quote: url };
}
export { firstUrl, quoteRef };

export const PostMedia = (p: React.ComponentProps<typeof PostMediaRaw>) => <GuestHide><PostMediaRaw {...p} /></GuestHide>;
