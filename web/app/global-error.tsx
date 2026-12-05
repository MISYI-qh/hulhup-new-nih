'use client';
import { useEffect } from 'react';
import { reportErr } from '@/lib/report';

/** Cadangan terakhir bila kerangka paling atas error. Hanya merender ulang (reset), tidak pernah memuat ulang peramban. */
export default function GlobalErr({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error('[Hulhup] aplikasi gagal dirender:', error, error?.stack); reportErr(error); }, [error]);
  return <html lang="id"><body style={{ margin: 0, fontFamily: 'system-ui, sans-serif' }}>
    <div role="alert" style={{ padding: 24, textAlign: 'center' }}><p>Gagal memuat.</p>
      <button onClick={reset} style={{ padding: '8px 18px', borderRadius: 20, fontWeight: 700, border: 0, background: '#111', color: '#fff' }}>Coba lagi</button></div></body></html>;
}
