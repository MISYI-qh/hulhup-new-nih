'use client';
import { sheet, toast } from './ui';
import { Api, store } from '@/lib/store';

/** Popup kepribadian ddouq sebuah akun (dari logo ddouq di profil). */
export async function ddouqPersonaSheet(user: string, mine: boolean) {
  let j: any;
  try { j = await Api.req('GET', `/users/${user}/ddouq`); } catch (e) { toast(store.err(e), { bad: true }); return false; }
  const t = (k: string) => store.t(k);
  return sheet<boolean>((done) => <div style={{ textAlign: 'center', padding: '0 4px 8px' }}>
    <img src="/ddouq.png" alt="ddouq" width={56} height={56} style={{ borderRadius: 28 }} />
    {!j.allowed ? <div style={{ fontWeight: 700, fontSize: 16, marginTop: 12 }}>{t('dd_denied')}</div> : <>
      <div style={{ color: 'var(--sub)', fontSize: 13, fontWeight: 600, margin: '12px 0 4px' }}>{t('dd_title')}</div>
      {!j.has ? <div style={{ fontWeight: 700, fontSize: 16 }}>{t('dd_none')}</div> : <>
        <div style={{ fontWeight: 800, fontSize: 22 }}>{t('ph_p_' + j.persona)}</div>
        {j.custom ? <div style={{ color: 'var(--sub)', fontSize: 14.5, marginTop: 8, overflowWrap: 'anywhere' }}>{j.custom}</div> : null}</>}
      {mine ? <button className="tap pbtn" style={{ width: '100%', marginTop: 16 }} onClick={() => done(true)}>{t('dd_change')}</button> : null}</>}
  </div>);
}

export function DdouqBtn({ onClick }: { onClick: () => void }) {
  return <button className="tap" aria-label="ddouq" onClick={onClick} style={{ width: 44, height: 44, display: 'grid', placeItems: 'center' }}><img src="/ddouq.png" alt="" width={24} height={24} style={{ borderRadius: 12 }} /></button>;
}
