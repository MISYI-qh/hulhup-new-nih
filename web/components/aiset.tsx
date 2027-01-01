'use client';
import { useEffect, useState } from 'react';
import { NeedLogin, Screen } from './shell';
import { Empty, Field, Loader, PBtn, toast } from './ui';
import { Icon } from './Icon';
import { Api, store, useStore } from '@/lib/store';

const PERSONA = ['normal', 'ramah', 'playful', 'jujur', 'penjilat', 'negatif', 'brutal', 'custom'];
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Pengaturan AI ddouq: jatah, izin akses (ajukan bila belum punya), dan kepribadian. */
export function AiScreen() {
  const s = useStore();
  const [d, setD] = useState<any>(null), [err, setErr] = useState<string | null>(null), [why, setWhy] = useState(''), [busy, setBusy] = useState(false), [custom, setCustom] = useState(''), [editCustom, setEditCustom] = useState(false);
  const load = async () => { try { const j = await Api.req('GET', '/ddouq/status'); setD(j); setCustom(j.custom || ''); setErr(null); } catch (e) { setErr(store.err(e)); } };
  useEffect(() => { if (s.ready && s.me) load(); }, [s.ready, s.me?.username]);
  if (!s.me) return <Screen title={s.t('ai_title')}>{s.ready ? <NeedLogin /> : <Loader k="form" />}</Screen>;
  const run = async (path: string, body: object, ok?: string) => { setBusy(true); try { setD(await Api.req('POST', path, body)); if (ok) toast(ok); } catch (e) { toast(s.err(e), { bad: true }); } setBusy(false); };
  const box = { background: 'var(--soft)', borderRadius: 24, padding: '16px 18px', marginBottom: 10 } as const;
  const line = (k: string, v: string) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', fontSize: 15 }}><span style={{ color: 'var(--sub)' }}>{k}</span><b>{v}</b></div>;
  return <Screen title={s.t('ai_title')}>{err ? <Empty icon="cloud_off_rounded" text={err} action={<button className="tap pbtn" style={{ width: 160 }} onClick={load}>{s.t('retry')}</button>} /> : !d ? <Loader k="form" /> : <div className="pad" style={{ paddingTop: 8, paddingBottom: 40 }}>
    <div style={{ display: 'flex', justifyContent: 'center', padding: '6px 0 16px' }}><img src="/ddouq.png" alt="ddouq" width={72} height={72} style={{ borderRadius: 36 }} /></div>
    <div style={box}>
      {line(s.t('ai_access'), d.has_access ? s.t('ai_yes') : d.requested ? s.t('ai_wait') : s.t('ai_no'))}
      {d.has_access ? <>{line(s.t('ai_quota'), d.limit === null ? s.t('ai_unlimited') : fmt(d.limit))}
        {line(s.t('ai_used'), fmt(d.used))}
        {d.limit !== null ? line(s.t('ai_left'), fmt(d.left)) : null}
        {d.limit !== null ? line(s.t('ai_reset'), d.reset_at ? new Date(d.reset_at).toLocaleString(s.lang === 'en' ? 'en-US' : 'id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : s.t('ai_reset_idle')) : null}</> : null}
    </div>
    {d.has_access ? <>
      <div className="lbl">{s.t('ph_persona')}</div>
      {PERSONA.map((p) => <button key={p} className="tap srow" disabled={busy} onClick={() => { setEditCustom(p === 'custom'); if (p !== 'custom') run('/ddouq/persona', { persona: p }, s.t('saved')); }}><span style={{ flex: 1 }}>{s.t('ph_p_' + p)}</span>{d.persona === p ? <Icon n="check_circle_rounded" color="var(--acc)" /> : null}</button>)}
      {editCustom || d.persona === 'custom' ? <div className="stack" style={{ gap: 12 }}>
        <Field label={s.t('ph_custom_hint')} value={custom} onChange={setCustom} max={300} lines={3} />
        <PBtn loading={busy} disabled={!custom.trim()} onClick={() => run('/ddouq/persona', { persona: 'custom', custom }, s.t('saved'))}>{s.t('ph_custom_save')}</PBtn>
      </div> : null}
    </> : d.requested ? <div style={{ color: 'var(--sub)', padding: '8px 6px' }}>{s.t('ai_wait_note')}</div> : <div className="stack" style={{ gap: 12 }}>
      <Field label={s.t('ai_why')} value={why} onChange={setWhy} max={600} lines={4} />
      <PBtn loading={busy} disabled={!why.trim()} onClick={() => run('/ddouq/request', { why }, s.t('ai_sent'))}>{s.t('ai_ask')}</PBtn>
    </div>}
  </div>}</Screen>;
}
