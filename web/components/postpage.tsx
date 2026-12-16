'use client';
import { pickJeyp, type JeypItem } from './jeyp';
import { useEffect, useRef, useState } from 'react';
import { GuestCover } from './guest';
import { Icon, HIcon } from './Icon';
import { NeedLogin, Screen, useNav } from './shell';
import { Empty, Field, IconBtn, Loader, PBtn, Toggle, confirmDlg, sheet, toast } from './ui';
import { Pick, askLabel, reportSheet, uploadAud, audSplit, withLabels } from './aud';
import { Avatar, LinkEmbed, PostMedia, QuoteCard, MentionBar, MentionText, PhRun, QuoteSlot, pullQuote, firstUrl, quoteRef, badgeColor } from './rich';
import { ActBtn, TopicTag, AudioBars, BgmBar, FileBar, OwnerRow, PostActions, Wave, commentLink, mmss, postMenu, shareUrl } from './post';
import { A, ApiErr, Api, arr, store, useStore } from '@/lib/store';
import { mp4Meta, packMeta, prepAudio, prepImage, prepVideo } from '@/lib/mediaprep';
import { packAvatar } from './screens2';
import { kindOfUrl, proxied } from '@/lib/links';
import { fmtFull } from './dtpick';
import { LockedParts, UnlockChip, useUnlock } from './lock';
import { ExpiryEditor, fmtWhen, PollEditor, expMs, newExp, newPoll, pollError, leftText, ExpiryChip, PollView, PinTag, type ExpDraft, type PollDraft } from './pollx';

// ---------- kolom media (hanya URL yang disimpan) ----------
function MediaEditor({ items, set }: { items: string[]; set: (v: string[]) => void }) {
  const s = useStore(); const [open, setOpen] = useState(false), [v, setV] = useState('');
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const label = (u: string) => { const k = kindOfUrl(u); return k === 'image' ? ['open_in_new_rounded', 'Foto'] : k === 'video' ? ['play_arrow_rounded', 'Video'] : k === 'audio' ? ['music_note_rounded', 'Audio'] : ['open_in_new_rounded', 'Link']; };
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= items.length) return; const n = items.slice(); [n[i], n[j]] = [n[j], n[i]]; set(n); };
  const commit = () => {
    const t = v.trim(); if (!t) { setOpen(false); return; }
    if (!/^https?:\/\/[^\s]+$/i.test(t) || t.length > 2048) { toast(s.t('media_bad'), { bad: true }); return; }
    if (!items.includes(t)) set([...items, t]); setV(''); setOpen(false);
  };
  const circ: React.CSSProperties = { width: 24, height: 24, borderRadius: 12, background: 'rgba(0,0,0,.6)', color: '#fff', display: 'grid', placeItems: 'center' };
  return <div style={{ margin: '12px 0 14px' }}>
    <div style={{ fontSize: 14, fontWeight: 700, padding: '0 6px 8px' }}>{s.t('media_title')}</div>
    <div className="med" style={{ gap: 10 }}>
      {items.map((u, i) => { const k = kindOfUrl(u); return <div key={u} style={{ position: 'relative', flex: 'none', width: 112, height: 112, borderRadius: 18, overflow: 'hidden', background: 'var(--soft)', border: '1px solid color-mix(in srgb, var(--ink) 8%, transparent)', scrollSnapAlign: 'start' }}>
        {k === 'image' ? <img src={proxied(u)} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} /> : null}
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 8, textAlign: 'center', pointerEvents: 'none' }}>
          {k === 'image' ? null : <><Icon n={k === 'video' ? 'videocam_rounded' : k === 'audio' ? 'music_note_rounded' : 'link_rounded'} size={26} /><span style={{ fontSize: 11, fontWeight: 600, color: 'var(--sub)', marginTop: 4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', wordBreak: 'break-all' }}>{host(u)}</span></>}</div>
        <div style={{ ...circ, position: 'absolute', top: 6, left: 6, width: 22, height: 22, borderRadius: 11, fontSize: 11, fontWeight: 800 }}>{i + 1}</div>
        <button className="tap" aria-label="Hapus" style={{ ...circ, position: 'absolute', top: 6, right: 6 }} onClick={() => set(items.filter((_, q) => q !== i))}><Icon n="close_rounded" size={15} /></button>
        <div style={{ position: 'absolute', bottom: 6, left: 0, right: 0, display: 'flex', justifyContent: 'center', gap: 8 }}>
          {i > 0 ? <button className="tap" aria-label="Geser ke kiri" style={{ ...circ, width: 26, height: 26, borderRadius: 13 }} onClick={() => move(i, -1)}><Icon n="chevron_left_rounded" size={18} /></button> : null}
          {i < items.length - 1 ? <button className="tap" aria-label="Geser ke kanan" style={{ ...circ, width: 26, height: 26, borderRadius: 13 }} onClick={() => move(i, 1)}><Icon n="chevron_right_rounded" size={18} /></button> : null}</div>
      </div>; })}
      <button className="tap" onClick={() => setOpen(true)} style={{ flex: 'none', width: 112, height: 112, borderRadius: 18, border: '1.5px solid color-mix(in srgb, var(--ink) 18%, transparent)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, fontWeight: 700, fontSize: 13 }}><Icon n="add_rounded" size={28} /><span>{s.t('media_add')}</span></button>
    </div>
    {open ? <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', background: 'var(--soft)', borderRadius: 18, padding: '0 6px 0 16px' }}>
      <input autoFocus value={v} placeholder={s.t('media_url_ph')} inputMode="url" autoCapitalize="none" autoCorrect="off" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} style={{ flex: 1, minWidth: 0, background: 'transparent', border: 0, outline: 0, fontSize: 14.5, padding: '14px 0', color: 'var(--ink)', fontFamily: 'inherit' }} />
      <button className="tap" aria-label="OK" style={{ padding: 10 }} onClick={commit}><Icon n="check_rounded" size={22} /></button>
      <button className="tap" aria-label="Batal" style={{ padding: 10, color: 'var(--sub)' }} onClick={() => { setOpen(false); setV(''); }}><Icon n="close_rounded" size={20} /></button></div> : null}
    <div style={{ fontSize: 12.5, color: 'var(--sub)', padding: '8px 6px 0' }}>{s.t('media_sub')}</div>
  </div>;
}

// ---------- komentar ----------
/** Jawaban ddouq muncul bertahap seperti diketik; teks lama (sudah selesai) langsung tampil utuh. */
function Typed({ text, from0, ...rest }: { text: string; from0: boolean; [k: string]: any }) {
  const [n, setN] = useState(from0 ? 0 : text.length);
  useEffect(() => {
    if (n >= text.length) return;
    const t = setTimeout(() => setN((x) => Math.min(text.length, x + Math.max(1, Math.ceil((text.length - x) / 8)))), 28);
    return () => clearTimeout(t);
  }, [n, text]);
  return <MentionText text={n >= text.length ? text : text.slice(0, n)} {...rest} />;
}
function CommentTile({ c, depth, postId, postOwner, scope, onReply, onLike, onDelete, onPin }: { c: any; depth: number; postId: number; postOwner: string; scope: unknown; onReply: () => void; onLike: () => void; onDelete: () => void; onPin: () => void }) {
  const s = useStore(); const n = useNav(); const [full, setFull] = useState<string | null>(null); const [lf, setLf] = useState(false);
  const wasRun = useRef(false); if (c.ph) wasRun.current = true;
  const iAmOwner = s.me?.username === postOwner; const isAuthor = `${c.username}` === postOwner; const shown = full ?? `${c.text}`;
  const loadFull = async () => { setLf(true); try { setFull((await Api.req('GET', `/comments/${c.id}/text`)).text); } catch (e) { toast(store.err(e), { bad: true }); } setLf(false); };
  const menu = () => sheet((close) => <div className="stack" style={{ gap: 10 }}>
    <PBtn ghost hk="share" onClick={() => { close(); shareUrl(commentLink(postId, c.id)); }}>{s.t('share')}</PBtn>
    {iAmOwner && c.parent === 0 ? <PBtn ghost icon="push_pin_outlined" onClick={() => { close(); onPin(); }}>{s.t(c.pinned ? 'unpin' : 'pin')}</PBtn> : null}
    {c.mine === true || iAmOwner ? <PBtn ghost icon="delete_outline_rounded" fg="var(--heart)" onClick={() => { close(); onDelete(); }}>{s.t('delete')}</PBtn> : null}
    {c.mine !== true && s.me ? <PBtn ghost icon="flag_outlined" onClick={() => { close(); reportSheet({ comment: c.id }); }}>{s.t('report_cmt')}</PBtn> : null}</div>);
  return <div style={{ paddingLeft: depth * 16, paddingBottom: 14, display: 'flex', alignItems: 'flex-start' }}>
    {depth > 0 ? <span style={{ width: 2, height: 34, margin: '4px 10px 0 0', background: 'color-mix(in srgb, var(--ink) 12%, transparent)', borderRadius: 1, flex: 'none' }} /> : null}
    <button className="tap" onClick={() => n.push(`/@${c.username}`)} aria-label={c.name}><Avatar url={c.avatar} name={`${c.name}`} size={34} /></button>
    <div style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
      <div className="row2" style={{ gap: 0, flexWrap: 'wrap' }}><b style={{ fontWeight: 800, fontSize: 14.5 }}>{c.username}</b>{c.verified === true ? <Icon n="verified_rounded" size={14} color={badgeColor(`${c.username}`)} style={{ marginLeft: 3 }} /> : null}
        {isAuthor ? <span style={{ marginLeft: 6, padding: '2px 7px', borderRadius: 8, background: 'var(--ink)', color: 'var(--bg)', fontSize: 10.5, fontWeight: 800 }}>{s.t('author')}</span> : null}
        <span style={{ marginLeft: 8, color: 'var(--sub)', fontSize: 12 }}>{s.when(Number(c.created))}</span></div>
      {c.pinned ? <div className="row2" style={{ gap: 4, marginTop: 2, color: 'var(--sub)', fontSize: 11.5, fontWeight: 700 }}><Icon n="push_pin_rounded" size={12} />{s.t('pinned')}</div> : null}
      {c.ph && !shown ? <PhRun label={`${c.ph}`} /> : null}
      {shown ? <div style={{ marginTop: 3 }}>{c.username === 'ddouq' ? <Typed text={shown} from0={wasRun.current} ptag={c.ptag === true} hideQuote style={{ fontSize: 15, lineHeight: 1.45 }} /> : <MentionText text={shown} ptag={c.ptag === true} hideQuote={false} style={{ fontSize: 15, lineHeight: 1.45 }} />}</div> : null}
      {!c.ph && c.username === 'ddouq' && shown ? <div style={{ marginTop: 6 }}><PostMedia text={shown} /></div> : null}
      {c.long === true && full == null ? <button className="tap" style={{ paddingTop: 4, color: 'var(--acc)', fontWeight: 700, fontSize: 13.5 }} onClick={lf ? undefined : loadFull}>{lf ? '…' : s.t('read_more')}</button> : null}
      {arr(c.audios).map((x, i) => <FileBar key={i} keyId={-(1000000000 + c.id * 4 + i)} url={`${x.url}`} secs={Number(x.secs)} scope={scope} />)}
      <div className="row2" style={{ gap: 0 }}><ActBtn k="sorot" onClick={onLike} on={c.liked === true} count={Number(c.likes)} />
        <button className="tap" style={{ padding: 8, color: 'var(--sub)', fontWeight: 700, fontSize: 13 }} onClick={s.me ? onReply : () => toast(s.t('need_login'))}>{s.t('reply')}</button>
        <span style={{ flex: 1 }} /><button className="tap" style={{ padding: 8, color: 'var(--sub)' }} onClick={menu} aria-label="Menu"><Icon n="more_horiz_rounded" size={20} /></button></div>
    </div></div>;
}

// ---------- halaman post ----------
export function PostScreen({ id, comment, seed, initial }: { id: number; comment?: number; seed?: A | null; initial?: { post?: any; text?: string | null; comments?: unknown[] } | null }) {
  const s = useStore(); const n = useNav();
  const [a, setA] = useState<A | null>(() => seed ?? (initial?.post ? new A(initial.post) : null)); const [text, setText] = useState(seed?.text ?? initial?.text ?? initial?.post?.desc ?? seed?.desc ?? ''); const [cmts, setCmts] = useState<any[]>(() => arr(initial?.comments).map((c: any) => ({ ...c })));
  const [loading, setLoading] = useState(!initial?.post), [sending, setSending] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [input, setInput] = useState(''); const [replyTo, setReplyTo] = useState<any>(null); const autoTag = useRef(''); const [hl, setHl] = useState<number | null>(comment ?? null); const [openT, setOpenT] = useState<Set<number>>(new Set());
  const scope = useRef({}); const ta = useRef<HTMLTextAreaElement>(null); const busy = useRef(false);
  const comments = async () => setCmts(arr((await Api.req('GET', `/posts/${id}/comments`)).items).map((c) => ({ ...c })));
  const bgm = (p: A) => { if (p.bgm && p.files.length) store.playBgm(p.id, p.files[Math.min(p.files.length - 1, Math.max(0, p.bgmIdx))].url, scope.current); };
  const load = async () => {
    try {
      const j = await Api.req('GET', `/posts/${id}`); const p = new A(j.post); setA(p); setText(j.text || p.text || p.desc || ''); store.countView(p); await comments(); setErr(null); bgm(p);
      if (comment != null) { setTimeout(() => document.getElementById(`c${comment}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250); setTimeout(() => setHl(null), 3000); }
    } catch (e) { setErr(e instanceof ApiErr && e.code === 'not_found' ? store.t('post_gone') : store.err(e)); }
    setLoading(false);
  };
  useEffect(() => { if (!s.ready) return; if (seed) store.countView(seed); load(); const sc = scope.current; return () => { store.leave(sc); store.leaveBgm(sc); }; }, [id, s.ready]); // eslint-disable-line
  const fastUntil = useRef(0); const cmtsRef = useRef<any[]>([]); cmtsRef.current = cmts;
  useEffect(() => {
    let last = 0;
    const t = setInterval(async () => {
      const fast = fastUntil.current > Date.now() || cmtsRef.current.some((c) => c.ph);
      if (!fast && Date.now() - last < 5000) return;
      if (loading || sending || busy.current || document.visibilityState !== 'visible') return; busy.current = true; last = Date.now();
      try { const p = await Api.req('GET', `/posts/${id}`); const cm = await Api.req('GET', `/posts/${id}/comments`); if (!sending) { { const np = new A(p.post); setA(np); setText((x: string) => p.text || np.text || np.desc || x); } setCmts(arr(cm.items).map((c) => ({ ...c }))); } } catch {}
      busy.current = false;
    }, 700); return () => clearInterval(t);
  }, [id, loading, sending]);
  useEffect(() => { const e = ta.current; if (e) { e.style.height = 'auto'; e.style.height = Math.min(140, e.scrollHeight) + 'px'; } }, [input]);

  const refreshPost = async () => { const p = await Api.req('GET', `/posts/${id}`); setA(new A(p.post)); };
  const sendLock = useRef(false);
  const [cq, setCq] = useState<string | null>(null);
  const onInput = (v: string) => { if (!cq) { const r = pullQuote(v); if (r.quote) { setCq(r.quote); setInput(r.text); return; } } setInput(v); };
  const send = async () => {
    if (/@ddouq/i.test(input)) fastUntil.current = Date.now() + 25000;
    const t0 = input.trim(); const t = (t0 + (cq ? `${t0 ? '\n' : ''}${cq}` : '')).trim(); if (sendLock.current || !t0 && !cq || t0 === autoTag.current.trim() && !cq) return; sendLock.current = true; setSending(true); let cid: number | null = null;
    try { const j = await Api.req('POST', `/posts/${id}/comments`, { text: t, parent: replyTo?.id }); cid = Number(j.id); setInput(''); setCq(null); setReplyTo(null); autoTag.current = ''; await comments(); await refreshPost(); }
    catch (e) { if (cid != null) { try { await Api.req('DELETE', `/comments/${cid}`); } catch {} } toast(s.err(e), { bad: true }); }
    sendLock.current = false; setSending(false);
  };
  const reply = (c: any) => { const tag = `@${c.username} `; const cur = input; const body = cur.startsWith(autoTag.current) ? cur.slice(autoTag.current.length) : cur; autoTag.current = tag; setInput(tag + body); setReplyTo(c); ta.current?.focus(); };
  const del = async (c: any) => {
    if (!(await confirmDlg(s.t('delete'), s.t('delete_cmt_q'), s.t('delete'), true))) return;
    try { await Api.req('DELETE', `/comments/${c.id}`); setCmts((l) => l.filter((e) => e.id !== c.id)); await comments(); await refreshPost(); if (replyTo && replyTo.id === c.id) setReplyTo(null); } catch (e) { toast(s.err(e), { bad: true }); }
  };
  const pin = async (c: any) => { try { const j = await Api.req('POST', `/comments/${c.id}/pin`); setCmts((l) => l.map((e) => ({ ...e, pinned: e.id === c.id ? j.pinned === true : false }))); toast(s.t(j.pinned === true ? 'pinned' : 'unpin')); } catch (e) { toast(s.err(e), { bad: true }); } };
  const like = async (c: any) => { if (!s.me) { toast(s.t('need_login')); return; } try { const j = await Api.req('POST', `/comments/${c.id}/like`); setCmts((l) => l.map((e) => (e.id === c.id ? { ...e, liked: j.liked, likes: j.likes } : e))); } catch (e) { toast(s.err(e), { bad: true }); } };

  /** Urutan tampilan: komentar utama (yang disematkan di atas), lalu semua balasannya. Menjorok maksimal 3 tingkat. */
  const flat = () => {
    const kids = new Map<number, any[]>(); const ids = new Set(cmts.map((c) => c.id));
    for (const c of cmts) { let p = c.parent as number; if (p !== 0 && !ids.has(p)) p = 0; (kids.get(p) ?? kids.set(p, []).get(p)!).push(c); }
    const top = [...(kids.get(0) ?? [])].sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0)); const out: [any, number][] = [];
    const walk = (c: any, d: number) => { out.push([c, d]); for (const k of kids.get(c.id) ?? []) walk(k, d + 1); };
    top.forEach((c) => {
      const all: [any, number][] = []; const w2 = (x: any, d: number) => { all.push([x, d]); for (const k of kids.get(x.id) ?? []) w2(k, d + 1); };
      for (const k of kids.get(c.id) ?? []) w2(k, 1);
      out.push([c, 0]);
      if (all.length <= 2 || openT.has(c.id) || all.some(([x]) => x.id === hl)) out.push(...all);
      else { out.push(...all.slice(0, 2)); out.push([{ id: -c.id, more: all.length - 2, top: c.id }, 1]); }
    });
    void walk; return out;
  };
  useUnlock(a);
  const p = a; const shown = text || p?.text || ''; const q = quoteRef(shown), url = q ? null : firstUrl(shown);
  return <div className="app" style={{ height: '100dvh' }}>
    <div className="topbar" style={{ position: 'static' }}>
      <IconBtn n="arrow_back_ios_new_rounded" onClick={() => n.back()} label="Kembali" /><div className="ttl" role="heading" aria-level={1}>{s.t('hups')}</div>
      <div style={{ display: 'flex' }}>{p ? <IconBtn n="more_horiz_rounded" label="Menu" onClick={() => postMenu(p, () => n.back())} /> : null}</div></div>
    <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', minHeight: 0 }}>{loading && !p ? <Loader k="post" /> : err && !p ? <Empty icon="lock_outline_rounded" text={err} /> : p ? <div style={{ padding: '4px 18px 24px' }}>
      <OwnerRow a={p} />
      <TopicTag t={p.topic} />
      {shown ? <div style={{ paddingTop: 14, userSelect: 'text' }}><MentionText text={shown} hideQuote ptag={p.ptag} style={{ fontSize: 17, lineHeight: 1.55 }} /></div> : null}
      <PostMedia text={shown} media={p.media} />
      <LockedParts a={p} /><GuestCover a={p} text={shown} />
      <PollView a={p} />
      {p.files.length ? <div style={{ paddingTop: 6 }}>{p.bgm ? <BgmBar a={p} /> : <AudioBars a={p} scope={scope.current} />}</div> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap' }}>{p.pinned ? <PinTag /> : null}<UnlockChip a={p} /><ExpiryChip a={p} /></div>
      <div style={{ height: 10 }} /><PostActions a={p} onComments={() => ta.current?.focus()} />
      <hr style={{ border: 0, borderTop: '1px solid var(--hair)', margin: '12px 0' }} />
      <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 10 }}>{s.t('comments')} ({p.comments})</div>
      {!cmts.length ? <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--sub)' }}>{s.t('empty_cmt')}</div> : null}
      {flat().map(([c, d]) => c.more ? <button key={c.id} className="tap" style={{ paddingLeft: 16 + d * 16, paddingBottom: 14, color: 'var(--acc)', fontWeight: 700, fontSize: 13.5 }} onClick={() => setOpenT((m) => new Set(m).add(c.top))}>{s.t('more_replies').replace('{n}', `${c.more}`)}</button> : <div key={c.id} id={`c${c.id}`} className={hl === c.id ? 'hl' : undefined}><CommentTile c={c} depth={d > 3 ? 3 : d} postId={p.id} postOwner={p.owner} scope={scope.current} onReply={() => reply(c)} onLike={() => like(c)} onDelete={() => del(c)} onPin={() => pin(c)} /></div>)}
    </div> : null}</div>
    {!s.me ? <div style={{ padding: '8px 16px 14px' }}><PBtn icon="login_rounded" onClick={() => n.push('/login')}>{s.t('login_comment')}</PBtn></div>
      : <div className="cmtbar"><MentionBar value={input} onPick={setInput} />
        {replyTo ? <div className="row2" style={{ paddingBottom: 6 }}><div className="rplsnip" style={{ flex: 1 }}><b>{s.t('replying').replace('{n}', `${replyTo.name}`)}</b><span>{String(replyTo.text ?? replyTo.body ?? '').replace(/\s+/g, ' ').slice(0, 120) || '…'}</span></div>
          <button className="tap" aria-label="Batal" onClick={() => { if (input.startsWith(autoTag.current)) setInput(input.slice(autoTag.current.length)); autoTag.current = ''; setReplyTo(null); }} style={{ color: 'var(--sub)' }}><Icon n="close_rounded" size={18} /></button></div> : null}
        {cq ? <QuoteSlot url={cq} onClear={() => setCq(null)} /> : null}
        <div className="row2" style={{ alignItems: 'flex-end', gap: 8 }}>
          <textarea ref={ta} rows={1} value={input} placeholder={s.t('comment_ph')} onChange={(e) => onInput(e.target.value)} />
          <button className="tap round" onClick={sending ? undefined : send} aria-label="Kirim">{sending ? <span className="spin" style={{ width: 20, height: 20 }} /> : <Icon n="arrow_upward_rounded" size={22} />}</button></div></div>}
  </div>;
}

// ---------- perekam ----------
export type Clip = { blob: Blob; ext: string; ms: number; secs: number; orig?: Blob };
/** Isi unggahan: bila dikompres, berkas asli ikut dikirim hanya untuk pemeriksaan AI di server. */
export const clipBody = async (c: Clip) => (c.orig ? new Blob([packMeta(new Uint8Array(await c.orig.arrayBuffer()), new Uint8Array(await c.blob.arrayBuffer())) as BlobPart]) : c.blob);
const clipSecs = (ms: number) => Math.min(15, Math.max(1, Math.ceil(ms / 1000)));
export function RecordSheet({ close }: { close: (c?: Clip) => void }) {
  const s = useStore(); const asli = useRef<Blob | undefined>(undefined), [sibuk, setSibuk] = useState(false);
  const [rec, setRec] = useState(false), [ms, setMs] = useState(0), [blob, setBlob] = useState<Blob | null>(null), [ext, setExt] = useState('webm'), [prev, setPrev] = useState(false);
  const mr = useRef<MediaRecorder | null>(null), timer = useRef<any>(0), chunks = useRef<Blob[]>([]), au = useRef<HTMLAudioElement | null>(null), stream = useRef<MediaStream | null>(null), t0 = useRef(0);
  useEffect(() => () => { clearInterval(timer.current); try { mr.current?.state === 'recording' && mr.current.stop(); } catch {} stream.current?.getTracks().forEach((t) => t.stop()); au.current?.pause(); }, []);
  const stop = () => { clearInterval(timer.current); try { mr.current?.stop(); } catch {} };
  const start = async () => {
    if (rec) return stop();
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } }); stream.current = st;
      const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']; const mt = types.find((t) => (window as any).MediaRecorder?.isTypeSupported?.(t));
      const r = new MediaRecorder(st, { ...(mt ? { mimeType: mt } : {}), audioBitsPerSecond: 32000 }); mr.current = r; chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => { st.getTracks().forEach((t) => t.stop()); const type = r.mimeType || mt || 'audio/webm'; setExt(type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm'); setBlob(new Blob(chunks.current, { type })); setRec(false); };
      au.current?.pause(); setPrev(false); setBlob(null); asli.current = undefined; setMs(0); r.start(); setRec(true); t0.current = Date.now();
      timer.current = setInterval(() => { const m = Math.min(15000, Date.now() - t0.current); setMs(m); if (m >= 15000) stop(); }, 100);
    } catch { toast(s.t('mic_denied'), { bad: true }); }
  };
  const pick = async () => {
    const f = await new Promise<File | null>((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'audio/*'; i.onchange = () => res(i.files?.[0] ?? null); i.oncancel = () => res(null); i.click(); });
    if (!f) return; if (f.size > 25 * 1024 * 1024) { toast(s.t('e_too_big'), { bad: true }); return; }
    const secs = await new Promise<number | null>((res) => { const a = new Audio(); const u = URL.createObjectURL(f); a.preload = 'metadata'; a.onloadedmetadata = () => { URL.revokeObjectURL(u); res(isFinite(a.duration) ? Math.round(a.duration) : null); }; a.onerror = () => res(null); a.src = u; setTimeout(() => res(null), 4000); });
    if (secs == null) { toast(s.t('e_bad_file'), { bad: true }); return; } let from = 0; if (secs > 15) { const st = await sheet<number | null>((close) => <TrimPick dur={secs} len={15} aud close={close as any} />); if (st == null) return; from = st; }
    au.current?.pause(); setPrev(false); setBlob(null); setMs(Math.min(15, Math.max(1, secs)) * 1000); setSibuk(true);
    const kecil = await prepAudio(f, from, secs > 15 ? 15 : 0); setSibuk(false);
    if (secs > 15 && !kecil) { toast(s.t('e_bad_file'), { bad: true }); return; }
    asli.current = kecil && secs <= 15 ? f : undefined;
    setBlob(kecil?.blob ?? f); setExt(kecil?.ext ?? (f.name.split('.').pop() || 'm4a').toLowerCase());
  };
  const preview = () => {
    if (!blob) return; if (prev) { au.current?.pause(); setPrev(false); return; }
    const a = au.current ?? (au.current = new Audio()); a.src = URL.createObjectURL(blob); a.onended = () => setPrev(false); a.play().catch(() => {}); setPrev(true);
  };
  return <div style={{ textAlign: 'center' }}><div className="sh-t">{s.t('rec_title')}</div><div style={{ height: 18 }} />
    <button className="tap" aria-label={rec ? 'Berhenti' : 'Rekam'} onClick={start} style={{ width: rec ? 84 : 112, height: rec ? 84 : 112, borderRadius: rec ? 26 : 56, background: rec ? 'var(--heart)' : 'var(--btn)', color: 'var(--cream)', display: 'inline-grid', placeItems: 'center', transition: 'all .3s cubic-bezier(.2,.8,.2,1)', boxShadow: `0 10px 26px color-mix(in srgb, ${rec ? 'var(--heart)' : 'var(--brand)'} 30%, transparent)` }}><Icon n={rec ? 'stop_rounded' : 'mic_rounded'} size={40} /></button>
    <div style={{ fontWeight: 800, fontSize: 18, marginTop: 14 }}>{mmss(Math.floor(ms / 1000))} / 0:15</div>
    <div style={{ margin: '4px 8px 0', height: 5, borderRadius: 4, background: 'color-mix(in srgb, var(--ink) 12%, transparent)', overflow: 'hidden' }}><div style={{ height: '100%', width: `${ms / 150}%`, background: rec ? 'var(--heart)' : 'var(--ink)' }} /></div>
    <div style={{ color: 'var(--sub)', fontSize: 13, margin: '6px 0 16px' }}>{s.t('rec_hint')}</div>
    <div className="row2" style={{ gap: 10 }}><div style={{ flex: 1 }}><PBtn ghost loading={sibuk} icon="audio_file_outlined" onClick={rec || sibuk ? undefined : pick}>{s.t('pick')}</PBtn></div>
      {blob && !rec ? <div style={{ flex: 1 }}><PBtn ghost icon={prev ? 'pause_rounded' : 'play_arrow_rounded'} onClick={preview}>{s.t('preview')}</PBtn></div> : null}</div>
    <div style={{ height: 10 }} /><PBtn icon="check_rounded" onClick={!blob || rec ? undefined : () => { if (blob.size > 1024 * 1024) { toast(s.t('rec_over'), { bad: true }); return; } au.current?.pause(); close({ blob, ext, ms, secs: clipSecs(ms), orig: asli.current }); }}>{s.t('use_audio')}</PBtn></div>;
}

// ---------- pilih akun ----------
function TrimPick({ dur, close, len = 20, aud = false }: { dur: number; close: (v: number | null) => void; len?: number; aud?: boolean }) {
  const s = useStore(); const max = Math.max(0, Math.floor(dur - len)); const [a, setA] = useState(0);
  const t = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
  return <div><div className="sh-t" style={{ marginBottom: 6 }}>{s.t(aud ? 'trim_title_a' : 'trim_title')}</div>
    <div style={{ color: 'var(--sub)', fontSize: 14, marginBottom: 14 }}>{s.t(aud ? 'trim_note_a' : 'trim_note').replace('{n}', String(Math.round(dur)))}</div>
    <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>{t(a)} – {t(Math.min(a + len, dur))}</div>
    <input type="range" min={0} max={max} step={1} value={a} onChange={(e) => setA(+e.target.value)} style={{ width: '100%' }} />
    <div style={{ display: 'flex', gap: 10, marginTop: 16 }}><PBtn ghost onClick={() => close(null)}>{s.t('cancel')}</PBtn><PBtn onClick={() => close(a)}>{s.t('trim_use')}</PBtn></div></div>;
}
function AccountPick({ init, close }: { init: Record<string, any>; close: (v?: Record<string, any>) => void }) {
  const s = useStore(); const [sel, setSel] = useState<Record<string, any>>({ ...init }); const [q, setQ] = useState(''); const [found, setFound] = useState<any[]>([]); const seq = useRef(0);
  const search = async (v: string) => { setQ(v); const id = ++seq.current; if (!v.trim()) { setFound([]); return; } try { const j = await Api.req('GET', `/search?q=${encodeURIComponent(v.trim())}`); if (id === seq.current) setFound(arr(j.users).filter((u) => u.username !== s.me?.username)); } catch {} };
  const tile = (u: any) => { const on = u.username in sel; return <button key={u.username} className="tap row2" onClick={() => setSel((c) => { const m = { ...c }; on ? delete m[u.username] : (m[u.username] = u); return m; })} style={{ width: '100%', textAlign: 'left', marginBottom: 8, padding: '8px 14px 8px 10px', borderRadius: 24, background: on ? 'color-mix(in srgb, var(--ink) 14%, transparent)' : 'var(--soft)' }}>
    <Avatar url={u.avatar} name={u.name} size={38} /><div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</div><div style={{ color: 'var(--sub)', fontSize: 12.5 }}>{u.username}</div></div><Icon n={on ? 'check_circle_rounded' : 'circle_outlined'} color={on ? 'var(--ink)' : 'var(--sub)'} /></button>; };
  const chosen = Object.values(sel);
  return <div><div className="sh-t" style={{ marginBottom: 12 }}>{s.t('pick_acc')}</div><Field label={s.t('search_acc')} value={q} onChange={search} /><div style={{ height: 12 }} />
    <div style={{ maxHeight: '38dvh', overflow: 'auto' }}>
      {chosen.length ? <><div style={{ color: 'var(--sub)', fontWeight: 700, fontSize: 13, margin: '0 0 8px 4px' }}>{s.t('pick_acc_n').replace('{n}', `${chosen.length}`)}</div>{chosen.map(tile)}</> : null}
      {!q.trim() && !chosen.length ? <div style={{ padding: 8, color: 'var(--sub)' }}>{s.t('pick_acc_hint')}</div> : null}
      {found.length ? <><div style={{ height: 6 }} />{found.filter((u) => !(u.username in sel)).map(tile)}</> : null}</div>
    <div style={{ height: 14 }} /><PBtn onClick={() => close(sel)}>{s.t('done')}</PBtn></div>;
}

// ---------- tulis post ----------
export function ComposeScreen() {
  const s = useStore(); const n = useNav();
  const [text, setText] = useState(''), [clip, setClip] = useState<Clip | null>(null), [playing, setPlaying] = useState(false), [pprof, setPprof] = useState(true), [pm, setPm] = useState<{ kind: 'image' | 'video'; blob: Blob; secs: number; url: string; blur?: string } | null>(null), [slot, setSlot] = useState<{ open: boolean; reset_at: number; holder: string | null; photo?: { left: number } | null } | null>(null), [prep, setPrep] = useState(false), [aiC, setAiC] = useState(true), [aiV, setAiV] = useState(true), [inR, setInR] = useState(false), [lockOff, setLockOff] = useState<string[]>([]), [inH, setInH] = useState(false), [busy, setBusy] = useState(false), [bgm, setBgm] = useState(false), [toJeyp, setToJeyp] = useState(false), [jsrc, setJsrc] = useState<JeypItem | null>(() => { const p = store.pendingJeyp; store.pendingJeyp = null; return p; }), [jtitle, setJtitle] = useState(''), [media, setMedia] = useState<string[]>([]), [cq, setCq] = useState<string | null>(null);
  const [mediaOpen, setMediaOpen] = useState(false), [linkOpen, setLinkOpen] = useState(false), [more, setMore] = useState(false), [poll, setPoll] = useState<PollDraft | null>(null), [exp, setExp] = useState<ExpDraft>(newExp()), [sch, setSch] = useState<ExpDraft>(newExp()), [schOpen, setSchOpen] = useState(false), [expOpen, setExpOpen] = useState(false);
  useEffect(() => { try { const u = new URLSearchParams(location.search).get('quote'); if (u && quoteRef(u)) setCq(u); } catch {} }, []);
  const onText = (v: string) => { if (!cq) { const r = pullQuote(v); if (r.quote) { setCq(r.quote); setText(r.text); return; } } setText(v); };
  const [rand, setRand] = useState('public'), [picked, setPicked] = useState<Record<string, any>>({}); const au = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { au.current?.pause(); }, []);
  const lock = useRef(false);
  const [editId, setEditId] = useState<number | null>(null), [old, setOld] = useState<A | null>(null), [fileMode, setFileMode] = useState<'keep' | 'remove'>('keep');
  useEffect(() => {
    let id = 0; try { id = Number(new URLSearchParams(location.search).get('edit')) || 0; } catch {}
    if (!id) return; setEditId(id);
    Api.req('GET', `/posts/${id}`).then((j) => {
      const p = new A(j.post); setOld(p); setText(String(j.text ?? p.text ?? p.desc ?? '')); setMedia(arr(p.media)); setRand(p.rand || 'public'); setInR(p.inRand); setInH(p.inHups); setPprof(p.pprof); setBgm(p.bgm);
      if (p.expiresAt > 0) setExp({ custom: true, n: '1', unit: 'day', at: p.expiresAt });
      if (p.unlockAt > Date.now()) { setSch({ custom: true, n: '1', unit: 'day', at: p.unlockAt }); setLockOff(['text', 'audio', 'media', 'poll'].filter((k) => !arr(p.lock).includes(k))); }
      const tos = arr(p.to).map((x: any) => (typeof x === 'string' ? x : x.username)); if (tos.length) setPicked(Object.fromEntries(tos.map((u: string) => [u, { username: u, name: u }])));
    }).catch((e) => toast(s.err(e), { bad: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.me) return <Screen title={s.t('new_post')}>{s.ready ? <NeedLogin /> : <Loader k="form" />}</Screen>;
  const add = async () => { const c = await sheet<Clip>((close) => <RecordSheet close={close as any} />); if (!c) return; au.current?.pause(); setPlaying(false); setClip(c); setMediaOpen(false); };
  const play = () => {
    if (!clip) return; if (playing) { au.current?.pause(); setPlaying(false); return; }
    const a = au.current ?? (au.current = new Audio()); a.src = URL.createObjectURL(clip.blob); a.onended = () => setPlaying(false); a.play().catch(() => {}); setPlaying(true);
  };
  const pickAcc = async () => {
    const r = await sheet<Record<string, any>>((close) => <AccountPick init={picked} close={close as any} />); if (!r) return;
    setPicked(r); if (!Object.keys(r).length) { const l = audSplit(rand).filter((x) => x !== 'accounts'); setRand(l.length ? l.join(',') : 'public'); }
  };
  useEffect(() => { Api.req('GET', '/media-slot').then(setSlot).catch(() => {}); }, []);
  const pickMedia = async (kind: 'image' | 'video', f?: File | null) => {
    if (!f) return;
    let start = 0;
    if (kind === 'video') {
      const d = await new Promise<number>((ok) => { const v = document.createElement('video'), u = URL.createObjectURL(f); v.preload = 'metadata'; v.onloadedmetadata = () => { ok(v.duration || 0); URL.revokeObjectURL(u); }; v.onerror = () => { ok(0); URL.revokeObjectURL(u); }; v.src = u; });
      if (d > 20.5) { setMediaOpen(false); const st = await sheet<number | null>((close) => <TrimPick dur={d} close={close as any} />); if (st == null) return; start = st; }
    }
    setPrep(true);
    try { const r = kind === 'image' ? await prepImage(f) : await prepVideo(f, undefined, 20, start); if (pm) URL.revokeObjectURL(pm.url);
      const url = URL.createObjectURL(r.blob);
      // foto: kirim juga bahan asli untuk detektor AI (Deks), sama seperti foto profil
      const blob = kind === 'image' ? new Blob([packAvatar(new Uint8Array(await f.arrayBuffer()), new Uint8Array(await r.blob.arrayBuffer())) as BlobPart]) : new Blob([packMeta(await mp4Meta(f), new Uint8Array(await r.blob.arrayBuffer())) as BlobPart]);
      setPm({ kind, blob, secs: r.secs, url, blur: 'blur' in r ? r.blur : undefined }); setMediaOpen(false);
      if (kind === 'video' && start === 0 && (r as any).srcSecs > 20) toast(s.t('video_cut').replace('{n}', String((r as any).srcSecs)), { bad: true }); }
    catch (e: any) { setMediaOpen(false); toast(e?.message === 'too_big' ? s.t('mp_big') : e?.message === 'video_big_input' ? s.t('e_video_big_input') : s.t('mp_fail'), { bad: true }); }
    setPrep(false);
  };
  const lockParts = [text.trim() || cq ? 'text' : '', clip ? 'audio' : '', pm || media.length ? 'media' : '', poll ? 'poll' : ''].filter(Boolean);
  const lockSel = lockParts.filter((k) => !lockOff.includes(k));
  const submit = async () => {
    if (lock.current) return; const t = (text.trim() + (cq ? `${text.trim() ? '\n' : ''}${cq}` : '')).trim();
    if (!clip && !pm && !jsrc && !t && !media.length && !poll) { toast(s.t('e_empty'), { bad: true }); return; }
    if (poll && pollError(poll)) { toast(s.t('poll_need'), { bad: true }); return; }
    if (poll && poll.ends.custom && !expMs(poll.ends)) { toast(s.t('exp_bad'), { bad: true }); return; }
    const em = expMs(exp); if (exp.custom && !em) { toast(s.t('exp_bad'), { bad: true }); setExpOpen(true); return; }
    const sm = expMs(sch); if (sch.custom && (!sm || sm < 60000)) { toast(s.t('sched_bad'), { bad: true }); setSchOpen(true); return; }
    if (sm && !lockSel.length) { toast(s.t('e_need_lock_part'), { bad: true }); setSchOpen(true); return; }
    if (sm && exp.custom && exp.at != null && exp.at < (sch.at ?? 0) + 60000) { toast(s.t('e_expiry_before_unlock'), { bad: true }); setExpOpen(true); return; }
    const jOnly = toJeyp && !!clip && !pm && !jsrc && !editId && audSplit(rand).join() === 'public' && !inR && !inH;
    if (toJeyp && clip && !jsrc && !jtitle.trim()) { toast(s.t('jeyp_need_title'), { bad: true }); return; }
    if (!inR && !inH && !jOnly) { toast(s.t('e_need_where'), { bad: true }); return; }
    if (jOnly) {
      lock.current = true; setBusy(true);
      try { await Api.send(`/jeyp?secs=${clip!.secs}&title=${encodeURIComponent(jtitle.trim())}`, await clipBody(clip!), 'application/octet-stream'); toast(s.t('jeyp_posted')); n.back(); }
      catch (e) { toast(s.err(e), { bad: true }); lock.current = false; setBusy(false); }
      return;
    }
    if (audSplit(rand).includes('accounts') && !Object.keys(picked).length) { toast(s.t('e_need_accounts'), { bad: true }); return; }
    if (editId) {
      lock.current = true; setBusy(true);
      try {
        const rep = !!(clip || pm);
        const pl = poll ? { title: poll.title.trim(), options: poll.opts.map((x) => x.trim()).filter(Boolean), max: poll.max, show_first: poll.showFirst, allow_change: poll.allowChange } : undefined;
        const j = await Api.req('PATCH', `/audios/${editId}`, { text: t, media, pprof, rand: audSplit(rand), in_rand: inR, in_hups: inH, to: Object.keys(picked), file: rep ? 'replace' : fileMode === 'remove' ? 'remove' : 'keep', ...(pm ? { media_kind: pm.kind, ...(pm.blur ? { blur: pm.blur } : {}), ...(pm.kind === 'video' ? { media_secs: pm.secs } : {}) } : {}), ...(clip ? { bgm } : {}), ...(pl ? { poll: pl } : {}), expires_at: exp.custom && exp.at != null ? exp.at : null, unlock_at: sm ? sch.at : null, ...(sm ? { lock: lockSel } : {}) });
        if (j.upload) { if (clip) await Api.send(`/posts/${editId}/audio?secs=${clip.secs}`, await clipBody(clip), 'application/octet-stream'); else if (pm) await Api.send(`/posts/${editId}/audio?secs=${pm.secs}`, pm.blob, 'application/octet-stream'); }
        store.poke(); toast(s.t('edit_saved')); n.back();
      } catch (e) { toast(s.err(e), { bad: true }); lock.current = false; setBusy(false); }
      return;
    }
    lock.current = true; setBusy(true); let id: number | null = null;
    try {
      const pl = poll ? { title: poll.title.trim(), options: poll.opts.map((x) => x.trim()).filter(Boolean), max: poll.max, show_first: poll.showFirst, allow_change: poll.allowChange, ...(expMs(poll.ends) ? { ends_in: expMs(poll.ends) } : {}) } : undefined;
      const j = await Api.req('POST', '/posts', { text: t, audios: clip || pm || jsrc ? 1 : 0, ...(jsrc ? { bgm: true, bgm_src: jsrc.id } : clip ? { bgm, ...(toJeyp && audSplit(rand).join() === 'public' ? { in_jeyp: true, jeyp_title: jtitle.trim() } : {}) } : {}), ...(pm ? { media_kind: pm.kind, ...(pm.kind === 'video' ? { media_secs: pm.secs } : {}) } : {}), media, pprof, ai_comment: aiC && aiV, ai_view: aiV, rand: audSplit(rand), in_rand: inR, in_hups: inH, to: Object.keys(picked), ...(pl ? { poll: pl } : {}), ...(exp.custom && exp.at != null ? { expires_at: exp.at } : em ? { expires_in: em } : {}), ...(sm ? { unlock_at: sch.at, lock: lockSel } : {}) });
      id = Number(j.id);
      if (clip) await Api.send(`/posts/${id}/audio?secs=${clip.secs}`, await clipBody(clip), 'application/octet-stream');
      else if (pm) await Api.send(`/posts/${id}/audio?secs=${pm.secs}`, pm.blob, 'application/octet-stream');
      toast(s.t(sm ? 'sched_ok' : 'posted')); n.back();
    } catch (e) { if (id != null) { try { await Api.req('DELETE', `/audios/${id}`); } catch {} } toast(s.err(e), { bad: true }); lock.current = false; setBusy(false); }
  };
  const hasAcc = audSplit(rand).includes('accounts');
  const photoNone = !!slot?.photo && slot.photo.left <= 0;
  const tool = (icon: string, label: string, on: boolean, click: () => void, off = false) => <button key={icon} className={`tap cp-t${on ? ' on' : ''}`} aria-label={label} title={label} disabled={off || busy} onClick={click}><Icon n={icon} size={22} /></button>;
  const setRow = (title: string, sub: string | null, el: React.ReactNode, dim = false) => <div className="cp-set" style={{ opacity: dim ? .5 : 1 }}><div className="tt">{title}{sub ? <small>{sub}</small> : null}</div>{el}</div>;
  return <Screen title={s.t(editId ? 'edit_title' : 'new_post')}><div className="cp">
    <textarea className="cp-ta" rows={4} value={text} autoFocus placeholder={s.t('cp_ph')} onChange={(e) => onText(e.target.value)} />
    <MentionBar value={text} onPick={onText} />
    {cq ? <QuoteSlot url={cq} onClear={() => setCq(null)} /> : null}
    {editId && old && (old.files.length > 0 || old.kind === 'image' || old.kind === 'video') && fileMode === 'keep' && !clip && !pm ? <div className="cp-att row2" style={{ gap: 10 }}><Icon n="attach_file_rounded" size={20} /><b style={{ flex: 1, fontSize: 14 }}>{s.t('edit_keep')}</b><IconBtn n="close_rounded" color="var(--sub)" onClick={() => setFileMode('remove')} /></div> : null}
    {clip ? <div className="cp-att"><div className="row2" style={{ gap: 12 }}>
      <button className="tap" aria-label={playing ? 'Jeda' : 'Putar'} onClick={play} style={{ width: 44, height: 44, borderRadius: playing ? 13 : 22, background: playing ? 'var(--brand)' : 'var(--btn)', color: playing ? '#fff' : 'var(--cream)', display: 'grid', placeItems: 'center', flex: 'none' }}><Icon n={playing ? 'pause_rounded' : 'play_arrow_rounded'} size={24} /></button>
      <div style={{ flex: 1, minWidth: 0 }}><Wave seed={clip.blob.size} height={34} /></div>
      <b style={{ fontSize: 13.5 }}>{mmss(clip.secs)}</b><IconBtn n="refresh_rounded" color="var(--sub)" onClick={add} /><IconBtn n="close_rounded" color="var(--sub)" onClick={() => { au.current?.pause(); setClip(null); setPlaying(false); setBgm(false); }} /></div>
      <div className="cp-set" style={{ paddingBottom: 0 }}><div className="tt">{s.t('bgm_label')}</div><Toggle v={bgm} on={setBgm} /></div>
      {audSplit(rand).join() === 'public' ? <div className="cp-set" style={{ paddingBottom: 0 }}><div className="tt">{s.t('jeyp_toggle')}<small>{s.t('jeyp_toggle_d')}</small></div><Toggle v={toJeyp} on={setToJeyp} /></div> : null}{toJeyp && audSplit(rand).join() === 'public' ? <div className="cp-att" style={{ padding: '8px 14px', margin: '4px 10px 8px' }}><div className="row2" style={{ gap: 8 }}><input value={jtitle} maxLength={50} onChange={(e) => setJtitle(e.target.value)} placeholder={s.t('jeyp_title_ph')} style={{ flex: 1, border: 0, background: 'none', outline: 'none', fontSize: 15, color: 'var(--ink)', fontFamily: 'inherit', minWidth: 0 }} /><small style={{ color: 'var(--sub)' }}>{jtitle.length}/50</small></div></div> : null}</div> : null}
    {jsrc ? <div className="cp-att row2" style={{ gap: 10 }}><HIcon k="jeyp" size={20} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 14.5 }}>{jsrc.title}</b><div style={{ color: 'var(--sub)', fontSize: 12.5 }}>{s.t('jeyp_by')} @{jsrc.owner} · #{jsrc.id}</div></div><IconBtn n="close_rounded" color="var(--sub)" onClick={() => setJsrc(null)} /></div> : null}
    {pm ? <div style={{ position: 'relative', borderRadius: 22, overflow: 'hidden', background: 'var(--soft)', marginTop: 12 }}>
      {pm.kind === 'image' ? <img src={pm.url} alt="" style={{ width: '100%', display: 'block', maxHeight: 'min(48vh, 380px)', objectFit: 'contain', background: 'rgba(0,0,0,.06)' }} /> : <video src={pm.url} muted loop autoPlay playsInline style={{ width: '100%', display: 'block', maxHeight: 'min(48vh, 380px)', objectFit: 'contain', background: '#000' }} />}
      <button className="tap" aria-label="Hapus" onClick={() => { URL.revokeObjectURL(pm.url); setPm(null); }} style={{ position: 'absolute', top: 10, right: 10, width: 34, height: 34, borderRadius: 17, background: 'rgba(0,0,0,.55)', color: '#fff', display: 'grid', placeItems: 'center' }}><Icon n="close_rounded" size={19} /></button></div> : null}
    {mediaOpen && !pm && !clip ? <div className="cp-att">
      <div style={{ color: 'var(--sub)', fontSize: 13, lineHeight: 1.45, marginBottom: 10 }}>{photoNone ? s.t('mp_photo_none') : slot?.photo ? s.t('mp_photo_left').replace('{n}', `${slot.photo.left}`) : s.t('mp_note')}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {([['image', true], ['image', false]] as const).filter(() => !photoNone).map(([k, cam]) => <label key={k + cam} className="tap" style={{ height: 46, borderRadius: 23, background: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, fontWeight: 700, fontSize: 13.5, opacity: prep || busy ? .5 : 1 }}>
          <Icon n={cam ? (k === 'image' ? 'photo_camera_rounded' : 'videocam_outlined') : (k === 'image' ? 'image_outlined' : 'video_library_rounded')} size={19} />{prep ? '…' : s.t(`mp_${k === 'image' ? 'photo' : 'video'}${cam ? '_cam' : '_gal'}`)}
          <input type="file" accept={k === 'image' ? 'image/*' : 'video/*'} {...(cam ? { capture: 'environment' } : {})} hidden disabled={prep || busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickMedia(k, f); }} /></label>)}
      </div></div> : null}
    {poll ? <PollEditor v={poll} set={setPoll} onClose={() => setPoll(null)} /> : null}
    {expOpen ? <ExpiryEditor v={exp} set={setExp} onClose={() => setExpOpen(false)} min={sch.custom && sch.at ? sch.at + 60000 : undefined} /> : exp.custom && expMs(exp) ? <button className="tap pxchip" style={{ marginTop: 12 }} onClick={() => setExpOpen(true)}><Icon n="schedule_rounded" size={14} />{exp.at != null ? s.t('exp_at') + ' ' + fmtFull(exp.at, s.lang) : s.t('exp_set').replace('{t}', leftText(expMs(exp)!))}</button> : null}
    {schOpen ? <ExpiryEditor kind="sched" v={sch} set={setSch} onClose={() => setSchOpen(false)} max={exp.custom && exp.at ? exp.at - 60000 : undefined} extra={lockParts.length ? <div style={{ marginTop: 14 }}><div className="cx-sub" style={{ fontWeight: 700, margin: '0 0 6px' }}>{s.t('lock_title')}</div><div style={{ display: 'flex', flexWrap: 'wrap' }}>{lockParts.map((k) => { const on = !lockOff.includes(k); return <button key={k} className="tap pxchip" style={{ margin: '0 6px 6px 0', padding: '8px 12px', fontSize: 13.5, ...(on ? { background: 'var(--ink)', color: 'var(--card)' } : {}) }} onClick={() => setLockOff((l) => (on ? [...l, k] : l.filter((x) => x !== k)))}><Icon n={on ? 'lock_rounded' : 'lock_open_rounded'} size={15} />{s.t(`lock_p_${k}`)}</button>; })}</div></div> : null} /> : sch.custom && expMs(sch) ? <button className="tap pxchip" style={{ marginTop: 12 }} onClick={() => setSchOpen(true)}><Icon n="lock_rounded" size={14} />{s.t('unlock_at').replace('{w}', fmtFull(sch.at ?? Date.now() + expMs(sch)!, s.lang))}</button> : null}
    {linkOpen || media.length ? <MediaEditor items={media} set={(v) => { setMedia(v); if (!v.length) setLinkOpen(false); }} /> : null}
    <div className="cp-tools">
      {tool('mic_rounded', s.t('cp_voice'), !!clip, add, !!pm)}
      {tool('image_outlined', s.t('cp_media'), mediaOpen || !!pm, () => setMediaOpen((v) => !v), !!clip)}
      {tool('poll_rounded', s.t('poll'), !!poll, () => setPoll((p) => (p ? null : newPoll())))}
      {tool('schedule_rounded', s.t('cp_time'), expOpen || (exp.custom && !!expMs(exp)), () => setExpOpen((v) => !v))}
      {tool('lock_rounded', s.t('cp_sched'), schOpen || (sch.custom && !!expMs(sch)), () => setSchOpen((v) => !v))}
      {tool('link_rounded', s.t('cp_link'), linkOpen || media.length > 0, () => setLinkOpen((v) => !v))}
      <button className={`tap cp-t${jsrc ? ' on' : ''}`} aria-label={s.t('jeyp_pick')} title={s.t('jeyp_pick')} disabled={busy || !!clip || !!pm} onClick={async () => { const a = await pickJeyp(); if (a) { setJsrc(a); setBgm(true); } }}><HIcon k="jeyp" size={20} /></button>
    </div>
    <div className="cp-sec">
      <Pick label={s.t('who_see')} value={rand} opts={withLabels(uploadAud)} on={async (v) => { setRand(v); if (audSplit(v).includes('accounts') && !Object.keys(picked).length) { const r = await sheet<Record<string, any>>((close) => <AccountPick init={picked} close={close as any} />); if (r) { setPicked(r); if (!Object.keys(r).length) { const l = audSplit(v).filter((x) => x !== 'accounts'); setRand(l.length ? l.join(',') : 'public'); } } } }} />
      {hasAcc ? <button className="tap srow" style={{ marginTop: 10, marginBottom: 0, fontSize: 15 }} onClick={pickAcc}><Icon n="person_search_outlined" size={20} /><span style={{ flex: 1 }}>{s.t('pick_acc_n').replace('{n}', `${Object.keys(picked).length}`)}</span><Icon n="edit_outlined" size={18} color="var(--sub)" /></button> : null}
      <div style={{ marginTop: 10 }}>{setRow(s.t('in_rand'), null, <Toggle v={inR} on={setInR} />)}{setRow(s.t('in_hups'), null, <Toggle v={inH} on={setInH} />)}</div>
      <button className="tap cp-more" onClick={() => setMore((v) => !v)}><Icon n="tune_rounded" size={20} /><span style={{ flex: 1 }}>{s.t('cp_more')}</span><Icon n="expand_more_rounded" size={22} style={{ transform: more ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} /></button>
      {more ? <div>
        {setRow(s.t('pprof'), null, <Toggle v={pprof} on={setPprof} />)}
        {setRow(s.t('ai_see'), s.t('ai_see_d'), <Toggle v={aiV} on={(v) => { setAiV(v); if (!v) setAiC(false); }} />)}
        {setRow(s.t('ai_cmt'), s.t('ai_cmt_d'), <Toggle v={aiC && aiV} on={(v) => aiV && setAiC(v)} />, !aiV)}
      </div> : null}
    </div>
    <div style={{ height: 22 }} /><PBtn loading={busy} icon={editId ? 'check_rounded' : 'arrow_upward_rounded'} onClick={submit}>{s.t(editId ? 'edit_save' : 'upload')}</PBtn></div></Screen>;
}
