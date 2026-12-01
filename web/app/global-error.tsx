'use client';
import { useEffect } from 'react';
import { reportErr } from '@/lib/report';
import { useAutoRetry, Spin } from '@/components/autoretry';

/** Error paling atas: pulih otomatis dengan layar memuat biasa, bukan tombol. */
export default function GlobalErr({ error }: { error: Error }) {
  useEffect(() => { reportErr(error); }, [error]);
  const gaveUp = useAutoRetry(error, () => location.reload());
  return <html lang="id"><body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', minHeight: '100vh' }}>
    {gaveUp ? <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', textAlign: 'center' }}><div><p style={{ fontWeight: 700 }}>Koneksi bermasalah.</p>
      <button onClick={() => { try { sessionStorage.removeItem('hh_try'); } catch {} location.reload(); }} style={{ padding: '10px 20px', borderRadius: 20, fontWeight: 700, border: 0, background: '#111', color: '#fff' }}>Coba lagi</button></div></div> : <Spin />}</body></html>;
}
