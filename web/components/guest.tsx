'use client';
import { useRouter } from 'next/navigation';
import { useStore } from '@/lib/store';
/** Tamu (belum masuk) hanya membaca teks: media, audio, voting, dan kunci disembunyikan. */
export function GuestHide({ children }: { children: React.ReactNode }) { const s = useStore(); return s.ready && !s.me ? null : <>{children}</>; }
export function useGuest() { const s = useStore(); return s.ready && !s.me; }
export function useToLogin() { const r = useRouter(); return () => r.push('/login'); }
