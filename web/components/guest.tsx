'use client';
import { useRouter } from 'next/navigation';
import { useStore } from '@/lib/store';
/** Tamu (belum masuk) hanya membaca teks: media, audio, voting, dan kunci disembunyikan. */
export function GuestHide({ children }: { children: React.ReactNode }) { const s = useStore(); return s.ready && !s.me ? null : <>{children}</>; }
export function useGuest() { const s = useStore(); return s.ready && !s.me; }
export function useToLogin() { const r = useRouter(); return () => r.push('/login'); }

/** Tamu: media, tautan, audio, voting, dan bagian terkunci ditutup; hanya teks yang terbaca. */
export function GuestCover({ a, text }: { a: { media?: unknown[]; files?: unknown[]; kind?: string; poll?: unknown; hidden?: unknown[]; url?: string }; text?: string | null }) {
  const s = useStore(); const r = useRouter();
  if (!(s.ready && !s.me)) return null;
  const has = (a.media?.length ?? 0) > 0 || (a.files?.length ?? 0) > 0 || !!a.url || !!a.poll || (a.hidden?.length ?? 0) > 0 || a.kind === 'image' || a.kind === 'video' || /https?:\/\/|www\./i.test(text ?? '');
  if (!has) return null;
  return <button className="tap" onClick={(e) => { e.stopPropagation(); r.push('/login'); }} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', margin: '10px 0', padding: '16px 14px', borderRadius: 20, background: 'var(--soft)', border: '2px dashed color-mix(in srgb, var(--ink) 38%, transparent)', textAlign: 'left', backdropFilter: 'blur(6px)' }}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/favicon.png" alt="" width={40} height={40} style={{ borderRadius: 12, flex: 'none', filter: 'grayscale(1)', opacity: .8 }} />
    <span style={{ minWidth: 0 }}><b style={{ display: 'block', fontSize: 14.5, fontWeight: 800 }}>{s.t('guest_title')}</b><span style={{ fontSize: 13, color: 'var(--sub)' }}>{s.t('guest_sub')}</span></span>
  </button>;
}
