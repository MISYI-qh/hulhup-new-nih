'use client';
import { useEffect } from 'react';
import { installGlobalLog } from '@/lib/report';

/** Pasang pencatat error global. Tidak ada lagi muat ulang otomatis: versi baru diterima saat navigasi berikutnya (Next menangani sendiri), dan error dipulihkan di tempat oleh ErrorBoundary. */
export function Fresh() {
  useEffect(() => { installGlobalLog(); }, []);
  return null;
}
