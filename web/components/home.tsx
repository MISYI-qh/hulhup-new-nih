'use client';
import { BanNotice } from './banned';
import { LockedParts, useUnlock } from './lock';
import { GuestCover } from './guest';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import AnimMark from './AnimMark';
import { Icon, HIcon, type HK } from './Icon';
import { Brand, useNav } from './shell';
import { IconBtn, PBtn, TopBar, confirmDlg, sheet, toast } from './ui';
import { audIcon, audSplit, audText, filterAud, multiSheet, withLabels, reportSheet } from './aud';
import { HupsFeed, keepFeed } from './feed';
import { PostMedia, MentionText, Avatar, Verified } from './rich';
import { JeypFeed } from './jeyp';
import { ChatTab } from './chat';
import { PostActions } from './post';
import { postCode } from '@/lib/links';
import { ProgBar, TimeText } from './post';
import { Api, type A, store, useStore } from '@/lib/store';

function TapButton({ onTap }: { onTap: () => void }) {
  const [down, setDown] = useState(false); const [burst, setBurst] = useState(0); const mark = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => { const f = () => setK(Math.max(.55, Math.min(1, (innerWidth - 32) / 330, innerHeight * .44 / 330))); f(); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  return <div style={{ width: 330 * k, height: 330 * k, position: 'relative', display: 'grid', placeItems: 'center', maxWidth: '100%' }}>
    {burst ? [0, 1, 2].map((i) => <span key={`${burst}${i}`} style={{ position: 'absolute', width: 208 * k, height: 208 * k, borderRadius: '50%', border: `${2.2 - i * .5}px solid var(--ink)`, opacity: 0, willChange: 'transform, opacity', animation: `ring3 1s ${i * .18}s cubic-bezier(.2,.8,.2,1) both`, pointerEvents: 'none' }} />) : null}
    <button className="tap" aria-label={store.t('rand_tab')} onPointerDown={() => setDown(true)} onPointerUp={() => setDown(false)} onPointerLeave={() => setDown(false)}
      onClick={() => { setBurst((b) => b + 1); (mark.current?.firstElementChild as any)?.__play?.(); try { navigator.vibrate?.(12); } catch {} onTap(); }}
      style={{ width: 204 * k, height: 204 * k, borderRadius: '50%', background: 'var(--brand)', display: 'grid', placeItems: 'center', transform: `scale(${down ? .94 : 1})`, transition: 'transform .15s ease-out, box-shadow .15s', boxShadow: `0 ${down ? 10 : 26}px ${down ? 24 : 52}px rgba(91,71,245,${down ? .22 : .38})` }}>
      <div ref={mark} style={{ width: 124 * k, height: 124 * k * .5 / .72, flex: 'none' }}><AnimMark width={124 * k} auto ms={1500} first={0} colors={['#fff', '#5b47f5', '#4330d0']} /></div>
    </button></div>;
}

const RATES = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
const rl = (r: number) => (Number.isInteger(r) ? `${r}×` : `${String(r).replace(/0+$/, '')}×`);
/** Pemilih kecepatan putar buatan sendiri. */
export function SpeedRow() {
  const s = useStore();
  return <div className="row2" style={{ gap: 8 }}><Icon n="speed_rounded" size={18} color="var(--sub)" />
    <div style={{ flex: 1, display: 'flex', background: 'var(--soft)', borderRadius: 18, padding: 3 }}>
      {RATES.map((r) => <button key={r} className="tap" onClick={() => s.setRate(r)} style={{ flex: 1, height: 32, borderRadius: 15, fontSize: 12.5, fontWeight: 800, background: s.rate === r ? 'var(--ink)' : 'transparent', color: s.rate === r ? 'var(--bg)' : 'var(--sub)', transition: 'all .2s' }}>{rl(r)}</button>)}
    </div></div>;
}

export function PopupBody({ a, close }: { a: A; close: () => void }) {
  const s = useStore(); const n = useNav(); useUnlock(a); const on = s.playing === a.id;
  const total = Math.max(1, s.dur > 0 ? s.dur : a.secs * 1000);
  const open = (p: string) => { close(); n.push(s.ready && !s.me ? '/login' : p); };
  return <div className="stack" style={{ gap: 0 }}>
    {a.pprof ? <button className="tap row2" style={{ textAlign: 'left' }} onClick={() => open(`/@${a.owner}`)}>
      <Avatar url={a.ownerAvatar} name={a.ownerName} size={46} />
      <div style={{ flex: 1, minWidth: 0 }}><div style={{ display: 'flex', alignItems: 'center' }}><b style={{ fontSize: 16, fontWeight: 800 }}>{a.ownerName}</b>{a.ownerVerified ? <Verified u={a.owner} /> : null}</div>
        <div className="hsub">{a.owner}{a.created > 0 ? ` · ${s.when(a.created)}` : ''}</div></div>
      <Icon n="chevron_right_rounded" color="var(--sub)" /></button>
      : a.created > 0 ? <div className="hsub" style={{ marginBottom: 6 }}>{s.when(a.created)}</div> : null}
    {a.desc.trim() ? <div style={{ paddingTop: a.pprof ? 12 : 0, cursor: 'pointer' }} onClick={() => open(`/p/${postCode(a.id)}`)}>
      <MentionText text={a.desc.trim()} hideQuote ptag={a.ptag} clamp={6} style={{ fontSize: 15.5, lineHeight: 1.45 }} />{a.long ? <span className="more">…{s.t('read_more')}</span> : null}</div> : null}
    <PostMedia text={a.desc} media={a.media} />
    <LockedParts a={a} /><GuestCover a={a} text={a.desc} />
    <div style={{ height: a.pprof || a.desc.trim() ? 14 : 4 }} />
    {a.url && !(s.ready && !s.me) ? <div className="row2" style={{ background: 'var(--soft)', borderRadius: 26, padding: '8px 6px 8px 8px' }}>
      <button className={`tap pbtn2${on ? ' on' : ''}`} style={{ width: 44, height: 44, borderRadius: on ? 13 : 22 }} aria-label={on ? 'Jeda' : 'Putar'} onClick={() => s.play(a).catch(() => toast(s.t('e_server'), { bad: true }))}><Icon n={on ? 'pause_rounded' : 'play_arrow_rounded'} size={26} /></button>
      <div style={{ flex: 1, margin: '0 12px', height: 6, borderRadius: 4, background: 'color-mix(in srgb, var(--ink) 12%, transparent)', overflow: 'hidden' }}><ProgBar on={on} totalMs={total} /></div>
      <span style={{ fontSize: 13, fontWeight: 700, color: on ? 'var(--ink)' : 'var(--sub)' }}><TimeText on={on} secs={a.secs} full /></span></div> : null}
    {a.url && !(s.ready && !s.me) ? <div style={{ marginTop: 10 }}><SpeedRow /></div> : null}
    <div style={{ height: 6 }} />
    <PostActions a={a} onComments={() => open(`/p/${postCode(a.id)}`)} />
    {s.me && s.me.username !== a.owner ? <button className="tap row2" style={{ justifyContent: 'center', padding: '12px 0 2px', color: 'var(--sub)', fontSize: 13, fontWeight: 600 }} onClick={() => reportSheet({ audio: a.id })}><Icon n="flag_outlined" size={16} />{s.t('report')}</button> : null}
  </div>;
}

function SideMenu({ open, close }: { open: boolean; close: () => void }) {
  const s = useStore(); const n = useNav(); const [more, setMore] = useState(false);
  const item = (icon: string, k: string, href: string, net = false) => <Link href={href} className="tap mi" style={{ textDecoration: 'none' }} onClick={(e) => { if (net && !s.needNet()) { e.preventDefault(); return; } close(); }}><Icon n={icon} size={24} />{s.t(k)}</Link>;
  return <div className={`side${open ? ' open' : ''}`} aria-hidden={!open}>
    <div className="scrim" onClick={close} />
    <nav className="panel" style={{ borderRadius: '0 36px 36px 0', display: 'flex', flexDirection: 'column' }} aria-label="Menu">
      <div style={{ padding: '4px 10px 22px' }}><Brand /></div>
      <div style={{ padding: '0 10px 8px' }}><PBtn icon="add_rounded" onClick={() => { if (!s.needNet()) return; close(); n.push(s.me ? '/new' : '/login'); }}>{s.t('create')}</PBtn></div>
      {item('tune_rounded', 'settings', '/settings', true)}
      {s.me ? item('send_outlined', 'sent_title', '/sent') : null}
      {s.me ? item('event_rounded', 'sched_wait', '/scheduled') : null}
      <button className="tap mi" onClick={() => setMore(!more)}><Icon n="more_horiz_rounded" size={24} /><span style={{ flex: 1 }}>{s.t('more')}</span><Icon n="expand_more_rounded" size={22} color="var(--sub)" style={{ transform: more ? "rotate(180deg)" : undefined, transition: "transform .2s" }} /></button>
      <div style={{ paddingLeft: 16, display: more ? 'block' : 'none' }}>
        {item('info_outline_rounded', 'about', '/about')}{item('help_outline_rounded', 'faq', '/faq')}{item('rule_rounded', 'policy', '/policy')}{item('lock_outline_rounded', 'privacy', '/privacy')}{item('mail_outline_rounded', 'contact', '/contact')}
      </div>
      <div style={{ flex: 1 }} />
      <div style={{ padding: '0 10px' }}>
        {!s.me ? <PBtn icon="login_rounded" onClick={() => { close(); n.push('/login'); }}>{s.t('login')}</PBtn>
          : <PBtn ghost icon="logout_rounded" fg="var(--heart)" onClick={async () => { if (!(await confirmDlg(s.t('logout_q'), s.t('logout_q_body'), s.t('logout'), true))) return; close(); await s.logout(); }}>{s.t('logout')}</PBtn>}
        <div style={{ textAlign: 'center', color: 'var(--sub)', fontWeight: 700, letterSpacing: 1.2, fontSize: 12, margin: '14px 0' }}><a href="https://misyi.my.id" target="_blank" rel="noopener" style={{ color: 'inherit' }}>Misyi · misyi.my.id</a> · v2.0.0</div>
      </div>
    </nav></div>;
}

export function FilterChip({ hups = false }: { hups?: boolean }) {
  const s = useStore();
  const f = !s.me ? 'public' : hups ? s.hupsFilter : s.filter;
  const pick = async () => {
    const r = await multiSheet(s.t(hups ? 'filter_title_hups' : 'filter_title_acak'), withLabels(filterAud), f, true);
    if (r == null) return;
    if (!s.me && r !== 'public') { toast(s.t('filter_login')); return; }
    if (hups) s.setHupsFilter(r); else s.setFilter(r);
  };
  return <button className="tap" onClick={pick} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: 'var(--soft)', borderRadius: 22, padding: '9px 14px', maxWidth: '100%' }}>
    <Icon n={audIcon(audSplit(f)[0], true)} size={16} /><span style={{ fontWeight: 700, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{audText(f, true)}</span><Icon n="keyboard_arrow_down_rounded" size={18} color="var(--sub)" /></button>;
}

export function HomeScreen({ mode0 = 0, initial }: { mode0?: 0 | 1 | 2 | 4; initial?: unknown[] }) {
  const s = useStore(); const n = useNav();
  const [menu, setMenu] = useState(false); const [mode, setMode] = useState<number>(mode0 === 1 || mode0 === 2 || mode0 === 4 ? mode0 : store.homeMode); const busy = useRef(false); const lastTap = useRef(0);
  useEffect(() => { s.homeMode = mode; }, [mode]);
  useEffect(() => { if (s.ready && mode === 0) s.prime(); }, [s.ready, mode, s.filter]);
  useEffect(() => { if (s.ready && !s.me && !Api.hasSession && mode === 4) { if (mode0 === 4) n.replace('/login'); else setMode(0); } }, [s.ready, s.me, mode]);
  const setTab = (i: number) => { if ((i === 2 || i === 4) && !s.me) { n.push('/login'); return; } if (mode !== i) { if (i === 1) keepFeed(); if (i === 4) s.refresh(); setMode(i); s.homeMode = i; lastTap.current = 0; history.replaceState(null, '', i === 1 ? '/hups' : i === 2 ? '/jeyp' : i === 4 ? '/chat' : '/'); } else if (i === 1) { const n = Date.now(); if (n - lastTap.current < 450) { lastTap.current = 0; dispatchEvent(new Event('hups-reload')); } else lastTap.current = n; } };

  const tap = async () => {
    if (busy.current) return; busy.current = true;
    try {
      const a = await s.random();
      if (!a) { toast(s.t(s.fromOffline ? 'no_net_empty' : s.me && s.filter !== 'public' ? 'nofilter' : 'nobody')); return; }
      if (s.fromOffline) toast(s.t('no_net'));
      s.countView(a);
      if (a.url && !(a.bgm && s.bgmMuted)) s.play(a, { force: true }).catch(() => toast(s.t('e_server'), { bad: true }));
      sheet((close) => <PopupBody a={a} close={() => close()} />).then(() => { if (s.playing === a.id) s.stop(); });
    } catch (e) { toast(s.err(e), { bad: true }); } finally { busy.current = false; }
  };
  const f = !s.me ? 'public' : s.hupsFilter;
  const seg = (i: number, k: HK, label: string) => {
    const on = mode === i, nb = i === 4 && !on ? s.unreadChat : 0, ease = 'cubic-bezier(.22,1,.36,1)';
    return <button className="tap" aria-label={label} aria-pressed={on} onClick={() => setTab(i)} style={{ flex: on ? 2.3 : 1, minWidth: 0, height: 44, borderRadius: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 14, overflow: 'hidden', background: on ? 'var(--ink)' : 'transparent', color: on ? 'var(--bg)' : 'var(--sub)', transition: `flex .34s ${ease}, background .26s, color .26s` }}>
      <span style={{ position: 'relative', display: 'grid', flex: 'none' }}><HIcon k={k} size={20} />{nb > 0 ? <i style={{ position: 'absolute', top: -8, right: -10, minWidth: 16, height: 16, lineHeight: '16px', padding: '0 4px', borderRadius: 10, background: 'var(--brand)', color: '#fff', fontSize: 10, fontWeight: 800, fontStyle: 'normal', textAlign: 'center', boxSizing: 'content-box', border: '2px solid var(--soft)' }}>{nb > 99 ? '99+' : nb}</i> : null}</span>
      <span style={{ maxWidth: on ? 96 : 0, marginLeft: on ? 8 : 0, opacity: on ? 1 : 0, overflow: 'hidden', whiteSpace: 'nowrap', transition: `max-width .34s ${ease}, margin .34s ${ease}, opacity .2s` }}>{label}</span></button>;
  };

  return <div className="app" style={{ position: 'fixed', top: 0, bottom: 0, left: 0, right: 0, minHeight: 0, height: 'auto' }}>
    <TopBar lead={<button className="tap ibtn" onClick={() => setMenu(true)} aria-label="Menu"><HIcon k="menu" size={26} /></button>} center={<Brand />}
      actions={<><IconBtn n="search_rounded" label="Cari" onClick={() => { if (s.me?.banned) toast(s.t('e_banned'), { bad: true }); else if (s.needNet()) n.push('/search'); }} />{s.me ? <button className="tap ibtn" aria-label="Profil" onClick={() => n.push(`/@${s.me!.username}`)} style={{ position: 'relative' }}><Avatar url={s.me.avatar} name={s.me.name} size={30} />{s.unread > 0 ? <i style={{ position: 'absolute', top: 8, right: 8, width: 10, height: 10, borderRadius: '50%', background: 'var(--heart)', border: '1.5px solid var(--bg)' }} /> : null}</button> : <IconBtn n="person_outline_rounded" label="Profil" onClick={() => n.push('/me')} />}</>} />
    <div style={{ flex: 1, minHeight: 0, overflow: mode >= 1 ? 'auto' : 'hidden', position: 'relative', display: 'flex', flexDirection: 'column' }}>
      {s.me?.banned && mode !== 4 ? <div style={{ padding: '24px 18px' }}><BanNotice /></div> : mode === 0 ? <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <TapButton onTap={tap} />
        <div key={s.taps} className="bignum rise" style={{ marginTop: 20 }}>{s.fmt(s.taps)}</div>
        <div style={{ marginTop: 16 }}><FilterChip /></div>
        <h1 className="sr">Hulhup — media sosial acak</h1>
      </div> : mode === 4 ? <ChatTab /> : mode === 2 ? (<><JeypFeed />{s.me ? <button className="tap fab" style={{ position: 'fixed', right: 'max(20px, calc(50vw - 240px))', bottom: 90 }} aria-label={s.t('jeyp_new')} onClick={() => { if (s.needNet()) n.push('/jeyp/new'); }}><HIcon k="add" size={26} /></button> : null}</>) : <>
        <div style={{ padding: '0 0 8px', textAlign: 'center' }}><FilterChip hups /></div>
        <HupsFeed key={`hf_${f}${s.me?.username}`} filter={f} initial={f === 'public' ? initial : undefined} />
        <button className="tap fab" style={{ position: 'fixed', right: 'max(20px, calc(50vw - 240px))', bottom: 90 }} aria-label={s.t('create')} onClick={() => { if (s.needNet()) n.push(s.me ? '/new' : '/login'); }}><HIcon k="add" size={26} /></button>
      </>}
    </div>
    <div style={{ padding: '6px 24px calc(12px + env(safe-area-inset-bottom))' }}><div style={{ display: 'flex', background: 'var(--soft)', borderRadius: 26, padding: 4 }}>{seg(0, 'acak', s.t('rand_tab'))}{seg(1, 'hups', s.t('hups'))}{seg(4, 'chat', s.t('chat_tab'))}{seg(2, 'jeyp', s.t('jeyp'))}</div></div>
    <SideMenu open={menu} close={() => setMenu(false)} />
  </div>;
}

/** Tamu tidak bisa melihat Jeyp: langsung diarahkan ke halaman masuk. */
