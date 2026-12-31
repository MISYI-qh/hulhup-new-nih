'use client';
import { TakedownCard } from './banned';
import { useState, useRef } from 'react';
import { Icon } from './Icon';
import { useNav } from './shell';
import { PBtn, sheet, toast } from './ui';
import { Avatar, PostMedia, MentionText, PhRun, Typed, badgeColor } from './rich';
import { ActBtn, FileBar } from './post';
import { Api, arr, store, useStore } from '@/lib/store';

/** Satu komentar (post maupun Jeyp). Menu bagikan/laporkan muncul hanya bila handler-nya diberikan. */
export function CommentTile({ c, depth, postOwner, scope, onReply, onLike, onDelete, onPin, onShare, onReport }: { c: any; depth: number; postOwner: string; scope?: unknown; onReply: () => void; onLike: () => void; onDelete: () => void; onPin: () => void; onShare?: () => void; onReport?: () => void }) {
  const s = useStore(); const n = useNav(); const [full, setFull] = useState<string | null>(null); const [lf, setLf] = useState(false);
  const wasRun = useRef(false); if (c.ph) wasRun.current = true;
  const iAmOwner = s.me?.username === postOwner; const isAuthor = `${c.username}` === postOwner; const shown = full ?? `${c.text}`;
  const loadFull = async () => { setLf(true); try { setFull((await Api.req('GET', `/comments/${c.id}/text`)).text); } catch (e) { toast(store.err(e), { bad: true }); } setLf(false); };
  const menu = () => sheet((close) => <div className="stack" style={{ gap: 10 }}>
    {onShare ? <PBtn ghost hk="share" onClick={() => { close(); onShare(); }}>{s.t('share')}</PBtn> : null}
    {iAmOwner && c.parent === 0 ? <PBtn ghost icon="push_pin_outlined" onClick={() => { close(); onPin(); }}>{s.t(c.pinned ? 'unpin' : 'pin')}</PBtn> : null}
    {c.mine === true || iAmOwner ? <PBtn ghost icon="delete_outline_rounded" fg="var(--heart)" onClick={() => { close(); onDelete(); }}>{s.t('delete')}</PBtn> : null}
    {onReport && c.mine !== true && s.me ? <PBtn ghost icon="flag_outlined" onClick={() => { close(); onReport(); }}>{s.t('report_cmt')}</PBtn> : null}</div>);
  return <div style={{ paddingLeft: depth * 16, paddingBottom: 14, display: 'flex', alignItems: 'flex-start' }}>
    {depth > 0 ? <span style={{ width: 2, height: 34, margin: '4px 10px 0 0', background: 'color-mix(in srgb, var(--ink) 12%, transparent)', borderRadius: 1, flex: 'none' }} /> : null}
    <button className="tap" onClick={() => n.push(`/@${c.username}`)} aria-label={c.name}><Avatar url={c.avatar} name={`${c.name}`} size={34} /></button>
    <div style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
      <div className="row2" style={{ gap: 0, flexWrap: 'wrap' }}><b style={{ fontWeight: 800, fontSize: 14.5 }}>{c.username}</b>{c.verified === true ? <Icon n="verified_rounded" size={14} color={badgeColor(`${c.username}`)} style={{ marginLeft: 3 }} /> : null}
        {isAuthor ? <span style={{ marginLeft: 6, padding: '2px 7px', borderRadius: 8, background: 'var(--ink)', color: 'var(--bg)', fontSize: 10.5, fontWeight: 800 }}>{s.t('author')}</span> : null}
        <span style={{ marginLeft: 8, color: 'var(--sub)', fontSize: 12 }}>{s.when(Number(c.created))}</span></div>
      {c.pinned ? <div className="row2" style={{ gap: 4, marginTop: 2, color: 'var(--sub)', fontSize: 11.5, fontWeight: 700 }}><Icon n="push_pin_rounded" size={12} />{s.t('pinned')}</div> : null}
      {c.takedown ? <TakedownCard td={c.takedown} kind="comment" id={c.id} mine={c.mine === true} /> : null}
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


/** Urutan tampilan: komentar utama (yang disematkan di atas), lalu balasannya; menjorok maksimal 3 tingkat, balasan panjang dilipat. */
export function Thread({ cmts, hl, tile }: { cmts: any[]; hl?: number | null; tile: (c: any, depth: number) => React.ReactNode }) {
  const s = useStore(); const [openT, setOpenT] = useState<Set<number>>(new Set());
  const kids = new Map<number, any[]>(); const ids = new Set(cmts.map((c) => c.id));
  for (const c of cmts) { let p = c.parent as number; if (p !== 0 && !ids.has(p)) p = 0; (kids.get(p) ?? kids.set(p, []).get(p)!).push(c); }
  const top = [...(kids.get(0) ?? [])].sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0)); const out: [any, number][] = [];
  top.forEach((c) => {
    const all: [any, number][] = []; const w = (x: any, d: number) => { all.push([x, d]); for (const k of kids.get(x.id) ?? []) w(k, d + 1); };
    for (const k of kids.get(c.id) ?? []) w(k, 1);
    out.push([c, 0]);
    if (all.length <= 2 || openT.has(c.id) || all.some(([x]) => x.id === hl)) out.push(...all);
    else { out.push(...all.slice(0, 2)); out.push([{ id: -c.id, more: all.length - 2, top: c.id }, 1]); }
  });
  return <>{out.map(([c, d]) => c.more ? <button key={c.id} className="tap" style={{ paddingLeft: 16 + d * 16, paddingBottom: 14, color: 'var(--acc)', fontWeight: 700, fontSize: 13.5 }} onClick={() => setOpenT((m) => new Set(m).add(c.top))}>{s.t('more_replies').replace('{n}', `${c.more}`)}</button> : <div key={c.id} id={`c${c.id}`} className={hl === c.id ? 'hl' : undefined}>{tile(c, d > 3 ? 3 : d)}</div>)}</>;
}
