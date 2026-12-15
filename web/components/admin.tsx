'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { Screen, NeedLogin } from './shell';
import { Field, PBtn, confirmDlg, sheet, toast } from './ui';
import { DurPick, expMs, leftText, type ExpDraft } from './pollx';
import { Api, store, useStore } from '@/lib/store';

const BADGE: Record<string, string> = { purple: '#8B5CF6', blue: 'var(--brand, #2D7BFF)', orange: '#FF7A1A' };
const fmtH = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, ''));
const err = (e: unknown) => toast(store.err(e), { bad: true });
const useDeb = (fn: () => void, ms: number, deps: unknown[]) => useEffect(() => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, deps); // eslint-disable-line react-hooks/exhaustive-deps

const Card = ({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) =>
  <div style={{ marginBottom: 10, background: 'var(--soft)', borderRadius: 22, padding: 14, boxSizing: 'border-box', maxWidth: '100%', minWidth: 0, overflowWrap: 'anywhere', ...style }}>{children}</div>;
const Spin = () => <div style={{ padding: 30, display: 'grid', placeItems: 'center' }}><span className="spin" /></div>;
const Chip = ({ label, on, danger, onClick, color }: { label: string; on?: boolean; danger?: boolean; onClick?: () => void; color?: string }) =>
  <button className="tap" disabled={!onClick} onClick={onClick} style={{ padding: '9px 14px', borderRadius: 50, fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap', background: on ? (color || 'var(--ink)') : danger ? 'rgba(255,59,92,.13)' : 'var(--bg)', color: on ? (color ? '#fff' : 'var(--bg)') : danger ? 'var(--heart)' : 'var(--ink)' }}>{label}</button>;
const Name = ({ name, user, badge }: { name?: string; user: string; badge?: string | null }) =>
  <div style={{ display: 'flex', alignItems: 'center', minWidth: 0, flexWrap: 'wrap', columnGap: 8 }}>
    <b style={{ fontSize: 15, fontWeight: 800, minWidth: 0 }}>{name}</b><span style={{ fontSize: 13.5, color: 'var(--sub)' }}>@{user}</span>
    {badge ? <Icon n="verified_rounded" size={16} color={BADGE[badge] || BADGE.blue} /> : null}</div>;
const Row = ({ children }: { children: React.ReactNode }) => <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>{children}</div>;

export function AdminScreen() {
  const s = useStore(); const [tab, setTab] = useState(0);
  if (!s.ready) return <Screen title={s.t('adm_title')}><Spin /></Screen>;
  if (!s.me) return <Screen title={s.t('adm_title')}><NeedLogin /></Screen>;
  if (s.me.username !== 'hulhup') return <Screen title={s.t('adm_title')}><div style={{ padding: 22, color: 'var(--sub)', fontSize: 15 }}>{s.t('adm_only')}</div></Screen>;
  const tabs = ['adm_t0', 'adm_t1', 'adm_t2', 'adm_t3', 'adm_tpin', 'adm_tnotif'];
  return <Screen title={s.t('adm_title')}>
    <div style={{ width: '100%', maxWidth: 560, margin: '0 auto', boxSizing: 'border-box', padding: '0 16px 40px' }}>
      <div role="tablist" style={{ display: 'flex', overflowX: 'auto', background: 'var(--soft)', borderRadius: 26, padding: 4, marginBottom: 12, scrollbarWidth: 'none' }}>
        {tabs.map((k, i) => <button key={k} role="tab" aria-selected={tab === i} className="tap" onClick={() => setTab(i)} style={{ flex: 'none', height: 40, padding: '0 16px', borderRadius: 22, fontWeight: 800, fontSize: 12.5, whiteSpace: 'nowrap', background: tab === i ? 'var(--ink)' : 'transparent', color: tab === i ? 'var(--bg)' : 'var(--sub)' }}>{s.t(k)}</button>)}
      </div>
      {tab === 0 ? <Overview /> : tab === 1 ? <><Reports /><ContentFinder /></> : tab === 2 ? <Badges /> : tab === 3 ? <DdouqAccess /> : tab === 4 ? <Pins /> : <Notify />}
    </div>
  </Screen>;
}

function Overview() {
  const s = useStore(); const [d, setD] = useState<any>(null);
  useEffect(() => { Api.req('GET', '/admin/overview').then(setD).catch(err); }, []);
  if (!d) return <Spin />;
  const row = (k: string, v: number) => <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0' }}><span style={{ flex: 1, fontSize: 14.5, color: 'var(--sub)' }}>{k}</span><b style={{ fontSize: 15, fontWeight: 800 }}>{v ?? 0}</b></div>;
  return <Card>{row(s.t('adm_users'), d.users)}{row(s.t('adm_posts'), d.posts)}</Card>;
}

/** Take down: alasan wajib (dikirim ke pemilik lewat notifikasi), lalu konfirmasi. */
async function takedown(body: Record<string, unknown>, done: () => void) {
  const s = store;
  const reason = ((await sheet<string>((close) => <ReasonSheet title={s.t('adm_reason_t')} ph={s.t('adm_reason_ph')} btn={s.t('adm_td')} close={close} />)) || '').trim();
  if (!reason) return;
  if (!(await confirmDlg(s.t('adm_td'), s.t('adm_td_q'), s.t('adm_td'), true))) return;
  try { await Api.req('POST', '/admin/takedown', { ...body, reason }); toast(s.t('adm_td_done')); done(); } catch (e) { err(e); }
}
function ReasonSheet({ title, ph, btn, close, danger }: { title: string; ph: string; btn: string; close: (v?: any) => void; danger?: boolean }) {
  const [r, setR] = useState('');
  return <div style={{ maxWidth: '100%' }}>
    <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>{title}</div>
    <Field label={ph} value={r} onChange={(v) => setR(v.slice(0, 300))} lines={4} max={300} />
    <div style={{ height: 8 }} /><PBtn color={danger ? 'var(--heart)' : undefined} onClick={r.trim() ? () => close(r.trim()) : undefined}>{btn}</PBtn></div>;
}

function Reports() {
  const s = useStore(); const [d, setD] = useState<any>(null); const [ref, setRef] = useState('');
  const load = useCallback(async () => { try { setD(await Api.req('GET', '/admin/reports')); } catch (e) { err(e); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Spin />;
  const rs: any[] = Array.isArray(d.reports) ? d.reports : [];
  return <>
    <Card>
      <div style={{ fontSize: 15.5, fontWeight: 800, marginBottom: 8 }}>{s.t('adm_td_now')}</div>
      <Field label={s.t('adm_td_ph')} value={ref} onChange={setRef} />
      <div style={{ height: 8 }} /><PBtn onClick={ref.trim() ? () => takedown({ ref: ref.trim() }, () => { setRef(''); load(); }) : undefined}>{s.t('adm_td_btn')}</PBtn>
    </Card>
    {rs.length === 0 ? <div style={{ padding: '10px 0', fontSize: 14, color: 'var(--sub)' }}>{s.t('adm_no_reports')}</div> : null}
    {rs.map((r) => {
      const cm = Number(r.comment) || 0, post = Number(r.post) || 0; const tx = r.comment_text || r.post_text || '';
      return <Card key={r.id}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center' }}>
          <b style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 800 }}>{s.t(cm ? 'adm_rep_cmt' : post ? 'adm_rep_post' : 'adm_rep_user')} @{r.target}</b>
          <span style={{ fontSize: 12, color: 'var(--sub)' }}>{s.t('adm_rep_from').replace('{u}', r.reporter || '?')}</span></div>
        {tx ? <div style={{ marginTop: 6, fontSize: 14.5, lineHeight: '20px', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{tx}</div> : null}
        <div style={{ margin: '6px 0 10px', fontSize: 13, color: 'var(--sub)' }}>{s.t('adm_rep_why').replace('{r}', r.reason || '')}</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {cm || post ? <div style={{ flex: '1 1 120px' }}><PBtn onClick={() => takedown(cm ? { comment: cm } : { audio: post }, load)}>{s.t('adm_td')}</PBtn></div> : null}
          <div style={{ flex: '1 1 120px' }}><PBtn ghost onClick={async () => { try { await Api.req('POST', `/admin/reports/${r.id}/dismiss`); load(); } catch (e) { err(e); } }}>{s.t('adm_dismiss')}</PBtn></div>
        </div></Card>;
    })}
  </>;
}

function Badges() {
  const s = useStore(); const [q, setQ] = useState(''); const [d, setD] = useState<any>(null);
  const load = useCallback(async () => { try { setD(await Api.req('GET', `/admin/users?q=${encodeURIComponent(q)}`)); } catch (e) { err(e); } }, [q]);
  useDeb(load, 250, [q]);
  const setBadge = async (u: string, badge: string | null) => {
    try { await Api.req('PUT', '/admin/badge', { username: u, badge }); toast(s.t('adm_badge_ok')); s.refresh(); load(); } catch (e) { err(e); }
  };
  const ban = async (u: any) => {
    if (u.banned) { try { await Api.req('POST', '/admin/ban', { username: u.username, unban: true }); toast(s.t('adm_unban_done')); load(); } catch (e) { err(e); } return; }
    const reason = ((await sheet<string>((close) => <ReasonSheet title={`${s.t('adm_ban')} @${u.username}`} ph={s.t('adm_ban_reason')} btn={s.t('adm_ban')} close={close} danger />)) || '').trim();
    if (!reason) return;
    try { await Api.req('POST', '/admin/ban', { username: u.username, reason }); toast(s.t('adm_ban_done')); load(); } catch (e) { err(e); }
  };
  const us: any[] | null = d && Array.isArray(d.users) ? d.users : null;
  return <>
    <div style={{ fontSize: 13, lineHeight: '18px', color: 'var(--sub)', marginBottom: 10 }}>{s.t('adm_badge_note')}</div>
    <Field label={s.t('adm_search')} value={q} onChange={setQ} />
    <div style={{ height: 10 }} />
    {!us ? <Spin /> : us.map((u) => {
      const cur: string | null = u.badge || null;
      return <Card key={u.username}>
        <Name name={u.name} user={u.username} badge={cur} />
        <div style={{ marginTop: 10 }}><Row>
          {([[null, 'adm_b_none'], ['purple', 'adm_b_purple']] as [string | null, string][]).map(([k, l]) =>
            <Chip key={l} label={s.t(l)} on={cur === k} color={k ? BADGE[k] : undefined} onClick={cur === k ? undefined : () => setBadge(u.username, k)} />)}</Row></div>
        <div style={{ marginTop: 10 }}><PBtn ghost fg={u.banned ? undefined : 'var(--heart)'} onClick={() => ban(u)}>{s.t(u.banned ? 'adm_unban' : 'adm_ban')}</PBtn></div>
      </Card>;
    })}
  </>;
}

/** Cari konten (post/komentar) untuk take down. */
function ContentFinder() {
  const s = useStore(); const [kind, setKind] = useState<'post' | 'comment'>('post'); const [q, setQ] = useState(''); const [items, setItems] = useState<any[] | null>(null);
  const load = useCallback(async () => { try { const j = await Api.req('GET', `/admin/content?kind=${kind}&q=${encodeURIComponent(q)}`); setItems(Array.isArray(j.items) ? j.items : []); } catch (e) { err(e); } }, [kind, q]);
  useDeb(load, 250, [kind, q]);
  return <>
    <div style={{ fontSize: 18, fontWeight: 800, margin: '18px 0 10px' }}>{s.t('adm_find')}</div>
    <div style={{ marginBottom: 10 }}><Row>{([['post', 'adm_k_post'], ['comment', 'adm_k_cmt']] as const).map(([k, l]) => <Chip key={k} label={s.t(l)} on={kind === k} onClick={() => setKind(k)} />)}</Row></div>
    <Field label={s.t('adm_find_ph')} value={q} onChange={setQ} />
    <div style={{ height: 10 }} />
    {!items ? <Spin /> : items.map((it) => <Card key={`${kind}${it.id}`}>
      <b style={{ fontSize: 13.5, fontWeight: 800 }}>@{it.user}</b>
      <div style={{ margin: '4px 0 10px', fontSize: 14.5, lineHeight: '20px', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.text}</div>
      {it.taken_down ? <div style={{ fontSize: 12.5, color: 'var(--sub)' }}>{s.t('adm_taken')}</div>
        : <PBtn onClick={() => takedown({ [kind === 'post' ? 'audio' : 'comment']: it.id }, load)}>{s.t('adm_td')}</PBtn>}
    </Card>)}
  </>;
}

/** Sematkan post publik di Hups dengan lama bebas; daftar pin aktif + lepas pin. */
function Pins() {
  const s = useStore(); const [ref, setRef] = useState(''); const [dur, setDur] = useState<ExpDraft>({ custom: true, n: '1', unit: 'day' });
  const [items, setItems] = useState<any[] | null>(null);
  const load = useCallback(async () => { try { const j = await Api.req('GET', '/admin/pins'); setItems(Array.isArray(j.items) ? j.items : []); } catch (e) { err(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const pin = async () => {
    const m = Math.floor((expMs(dur) || 0) / 60000);
    if (!ref.trim() || m <= 0) { toast('Isi link/kode post dan lama pin', { bad: true }); return; }
    try { await Api.req('POST', '/admin/pin', { ref: ref.trim(), minutes: m }); setRef(''); load(); toast('Post disematkan'); } catch (e) { err(e); }
  };
  return <>
    <Card>
      <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 8 }}>Sematkan post di Hups</div>
      <Field label="Tempel link atau kode post publik" value={ref} onChange={setRef} />
      <div style={{ height: 10 }} /><DurPick v={dur} set={setDur} />
      <div style={{ height: 12 }} /><PBtn onClick={pin}>Sematkan</PBtn>
    </Card>
    {!items ? <Spin /> : items.length === 0 ? <div style={{ padding: '10px 0', fontSize: 14, color: 'var(--sub)' }}>Belum ada post yang disematkan.</div>
      : items.map((x) => <Card key={x.id}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center' }}><b style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: 800 }}>@{x.owner}</b><span style={{ fontSize: 12.5, color: 'var(--sub)' }}>sisa {leftText(Number(x.pin_until) - Date.now())}</span></div>
        <div style={{ margin: '6px 0 10px', fontSize: 14, color: 'var(--sub)', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{x.desc || '(audio)'}</div>
        <PBtn ghost onClick={async () => { try { await Api.req('POST', '/admin/pin', { audio: x.id, unpin: true }); load(); toast('Pin dilepas'); } catch (e) { err(e); } }}>Lepas pin</PBtn>
      </Card>)}
  </>;
}

function LimitSheet({ u, init, close }: { u: string; init: string; close: (v?: any) => void }) {
  const s = useStore(); const [t, setT] = useState(init);
  return <div style={{ maxWidth: '100%' }}>
    <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 12 }}>{s.t('pz_limit')} @{u}</div>
    <Field label={s.t('pz_limit_ph')} value={t} onChange={(v) => setT(v.replace(/\D/g, '').slice(0, 4))} type="text" />
    <div style={{ height: 14 }} /><PBtn onClick={() => close({ v: t })}>{s.t('pa_save')}</PBtn></div>;
}

/** Izin ddouq: hanya akun berizin yang bisa tag @ddouq. Memberi/mencabut izin mengirim notifikasi ke pemilik akun. */
function DdouqAccess() {
  const s = useStore(); const [h, setH] = useState<any>(null); const [r, setR] = useState<any>(null); const [q, setQ] = useState('');
  const loadH = useCallback(async () => { try { setH(await Api.req('GET', '/ddouq/admin')); } catch (e) { err(e); } }, []);
  const loadR = useCallback(async () => { try { setR(await Api.req('GET', `/admin/users?q=${encodeURIComponent(q)}`)); } catch (e) { err(e); } }, [q]);
  useEffect(() => { loadH(); }, [loadH]);
  useDeb(loadR, 250, [q]);
  const call = async (body: Record<string, unknown>, ok: string) => { try { await Api.req('POST', '/ddouq/admin/grant', body); toast(ok); loadH(); loadR(); } catch (e) { err(e); } };
  const dl = Number(h?.default_limit ?? 10), win = Number(h?.window_hours ?? 24);
  const acc: any[] | null = h && Array.isArray(h.access) ? h.access : null;
  const us: any[] | null = r && Array.isArray(r.users) ? r.users : null;
  return <>
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10, padding: 14, borderRadius: 22, background: 'linear-gradient(135deg,rgba(76,29,149,.14),rgba(139,92,246,.14))' }}>
      <img src="/ddouq.png" alt="" width={56} height={56} style={{ borderRadius: '50%', flex: 'none' }} />
      <div style={{ minWidth: 0, flex: 1 }}><div style={{ fontSize: 19, fontWeight: 800 }}>{s.t('pz_title')}</div><div style={{ fontSize: 13, lineHeight: '18px', color: 'var(--sub)', marginTop: 3 }}>{s.t('pz_sub')}</div></div>
    </div>
    <div style={{ fontSize: 12.5, lineHeight: '18px', color: 'var(--sub)', padding: '0 4px 14px' }}>{s.t('pz_quota').replace('{l}', fmtH(dl)).replace('{w}', fmtH(win))} · {s.t('pz_note')}</div>
    <div style={{ fontSize: 16, fontWeight: 800, padding: '0 4px 10px' }}>{s.t('pz_holders')}{acc ? ` · ${acc.length}` : ''}</div>
    {!acc ? <Spin /> : acc.length === 0 ? <Card><div style={{ textAlign: 'center', fontSize: 14.5, color: 'var(--sub)' }}>{s.t('pz_none')}</div></Card> : acc.map((a) => {
      const u = a.username as string, exempt = !!a.exempt, used = Number(a.used) || 0, lim = a.lim == null ? dl : Number(a.lim);
      const pct = exempt ? 1 : Math.max(0, Math.min(1, used / (lim || 1)));
      return <Card key={u}>
        <Name name={a.name} user={u} />
        <div style={{ margin: '10px 0 6px', height: 8, borderRadius: 4, background: 'var(--bg)' }}><div style={{ width: `${pct * 100}%`, height: '100%', borderRadius: 4, background: !exempt && pct > .85 ? 'var(--heart)' : 'var(--brand, #2D7BFF)', opacity: exempt ? .45 : 1 }} /></div>
        <div style={{ fontSize: 12.5, color: 'var(--sub)' }}>{exempt ? s.t('pz_used_unl').replace('{u}', fmtH(used)) : s.t('pz_used').replace('{u}', fmtH(used)).replace('{l}', fmtH(lim))}</div>
        <div style={{ marginTop: 12 }}><Row>
          <Chip label={s.t('pz_unl')} on={exempt} onClick={() => call({ username: u, exempt: !exempt, lim: a.lim ?? null }, s.t('pz_saved'))} />
          <Chip label={s.t('pz_limit')} onClick={async () => {
            const v = await sheet<{ v: string }>((close) => <LimitSheet u={u} init={a.lim == null ? '' : String(a.lim)} close={close} />); if (!v) return;
            call({ username: u, exempt, lim: v.v.trim() === '' ? null : parseInt(v.v, 10) }, s.t('pz_saved'));
          }} />
          <Chip label={s.t('pz_revoke')} danger onClick={async () => { if (await confirmDlg(s.t('pz_revoke'), s.t('pz_revoke_q').replace('{u}', u), s.t('pz_revoke'), true)) call({ username: u, revoke: true }, s.t('pz_ok_revoke')); }} />
        </Row></div></Card>;
    })}
    <div style={{ fontSize: 16, fontWeight: 800, padding: '18px 4px 10px' }}>{s.t('pz_grant')}</div>
    <Field label={s.t('pz_search')} value={q} onChange={setQ} />
    <div style={{ height: 10 }} />
    {!us ? <Spin /> : us.filter((x) => !(x.ai || x.username === 'ddouq' || x.banned || x.status !== 'active')).map((x) => <Card key={x.username}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 140px', minWidth: 0 }}><Name name={x.name} user={x.username} /></div>
        <Chip label={s.t('pz_grant')} on onClick={() => call({ username: x.username, exempt: false, lim: null }, s.t('pz_ok_grant'))} />
      </div></Card>)}
  </>;
}

/** Kirim notifikasi dari admin ke semua akun atau akun tertentu: teks dan/atau media (tautan foto/video). */
function Notify() {
  const [hist, setHist] = useState<any[] | null>(null); const [days, setDays] = useState(''); const [all, setAll] = useState(false);
  const [to, setTo] = useState(''); const [text, setText] = useState(''); const [media, setMedia] = useState(''); const [busy, setBusy] = useState(false);
  const fi = useRef<HTMLInputElement>(null);
  const loadH = useCallback(async () => { try { const j = await Api.req('GET', '/admin/notify'); setHist(Array.isArray(j.items) ? j.items : []); } catch { /* diam */ } }, []);
  useEffect(() => { loadH(); }, [loadH]);
  const upload = async (f?: File) => {
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) { toast('Berkas terlalu besar (maks 4 MB)', { bad: true }); return; }
    try { const j = await Api.send('/admin/notify/media', f, 'application/octet-stream'); setMedia((m) => (m.trim() + '\n' + (j.url || '')).trim()); toast('Berkas terunggah'); } catch (e) { err(e); }
  };
  const send = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { text: text.trim(), media: media.split(/[\s,]+/).filter((x) => x.startsWith('http')) };
      if (days) body.days = parseInt(days, 10);
      body.to = all ? 'all' : to.split(/[ ,@]+/).filter((x) => x.trim());
      const j = await Api.req('POST', '/admin/notify', body); toast(`Terkirim ke ${j.sent ?? 0} akun`); setText(''); setMedia(''); loadH();
    } catch (e) { err(e); }
    setBusy(false);
  };
  return <>
    <Card>
      <div style={{ fontSize: 15, fontWeight: 800 }}>Kirim notifikasi</div>
      <div style={{ margin: '10px 0' }}><Row>{([[false, 'Akun tertentu'], [true, 'Semua akun']] as [boolean, string][]).map(([v, l]) => <Chip key={l} label={l} on={all === v} onClick={() => setAll(v)} />)}</Row></div>
      {!all ? <Field label="Username (pisahkan koma)" value={to} onChange={setTo} max={600} /> : null}
      <Field label="Teks" value={text} onChange={setText} max={600} lines={4} />
      <Field label="Tautan foto/video (satu per baris, opsional)" value={media} onChange={setMedia} max={1200} lines={3} />
      <Field label="Hilang otomatis setelah (hari, kosong = tetap)" value={days} onChange={(v) => setDays(v.replace(/\D/g, '').slice(0, 3))} max={3} />
      <div style={{ height: 8 }} />
      <input ref={fi} type="file" accept="image/*,video/*" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
      <PBtn onClick={() => fi.current?.click()}>Unggah foto (maks 4 MB)</PBtn>
      <div style={{ height: 14 }} /><PBtn onClick={send} loading={busy}>Kirim</PBtn>
    </Card>
    {hist && hist.length > 0 ? <>
      <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>Terkirim</div>
      {hist.map((h) => { const exp = Number(h.exp) || 0; return <Card key={h.batch}>
        <div style={{ fontSize: 14, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{h.text || '(media)'}</div>
        <div style={{ margin: '4px 0 10px', fontSize: 12.5, color: 'var(--sub)' }}>{h.n} akun · {exp > 0 ? 'hilang ' + new Date(exp).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'tidak hilang otomatis'}</div>
        <PBtn onClick={async () => { try { await Api.req('DELETE', '/admin/notify/' + h.batch); toast('Dihapus'); loadH(); } catch (e) { err(e); } }}>Hapus dari semua akun</PBtn>
      </Card>; })}
    </> : null}
  </>;
}
