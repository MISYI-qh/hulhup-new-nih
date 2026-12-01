'use client';
import { useEffect } from 'react';
import { reportErr } from '@/lib/report';
import { useAutoRetry, Spin } from '@/components/autoretry';

/** Error halaman: pulih otomatis (muat ulang bersih lalu coba lagi), tanpa perlu menekan tombol. */
export default function Err({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { reportErr(error); }, [error]);
  const gaveUp = useAutoRetry(error, () => location.reload());
  if (!gaveUp) return <Spin />;
  return <div style={{ padding: 32, textAlign: 'center' }}>
    <p style={{ fontWeight: 700 }}>Koneksi bermasalah.</p>
    <button onClick={() => { try { sessionStorage.removeItem('hh_try'); } catch {} location.reload(); }} style={{ padding: '10px 20px', borderRadius: 20, fontWeight: 700 }}>Coba lagi</button>
    <div style={{ height: 8 }} /><button onClick={reset} style={{ padding: 8, color: 'gray' }}>Coba tanpa muat ulang</button></div>;
}
