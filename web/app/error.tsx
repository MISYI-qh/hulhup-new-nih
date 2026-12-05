'use client';
import { useEffect } from 'react';
import { reportErr } from '@/lib/report';
import { Fail } from '@/components/boundary';

/** Error di satu halaman: tampil kotak kecil di tempat, bilah dan menu tetap hidup. "Coba lagi" hanya merender ulang halaman, tanpa muat ulang peramban. */
export default function Err({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error('[Hulhup] halaman gagal dirender:', error, error?.stack); reportErr(error); }, [error]);
  return <Fail onRetry={reset} />;
}
