'use client';
import { useEffect, useRef } from 'react';
const CLIENT = '555376760197-5hp95ao1asjbq2j5pvkc3j9b0iea3agm.apps.googleusercontent.com';
let loading: Promise<void> | null = null;
function loadGsi(): Promise<void> {
  if ((window as any).google?.accounts?.id) return Promise.resolve();
  return (loading ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = () => ok(); s.onerror = () => { loading = null; no(new Error('network')); }; document.head.appendChild(s); }));
}
/** Tombol resmi Google (Google Identity Services) yang dipasang tak kasatmata di atas tombol buatan sendiri: ketukan jatuh ke tombol Google, tanpa halaman bantu Firebase. */
export function GisOverlay({ onToken, onError, disabled }: { onToken: (t: string) => void; onError?: (e: Error) => void; disabled?: boolean }) {
  const box = useRef<HTMLDivElement>(null); const cb = useRef({ onToken, onError }); cb.current = { onToken, onError };
  useEffect(() => {
    let dead = false;
    loadGsi().then(() => {
      const el = box.current; if (dead || !el) return; const g = (window as any).google.accounts.id;
      g.initialize({ client_id: CLIENT, callback: (r: any) => { if (r?.credential) cb.current.onToken(r.credential); else cb.current.onError?.(new Error('google')); }, ux_mode: 'popup', use_fedcm_for_prompt: false });
      g.renderButton(el, { type: 'standard', theme: 'outline', size: 'large', width: Math.min(400, Math.max(200, el.offsetWidth)) });
    }).catch((e) => cb.current.onError?.(e));
    return () => { dead = true; };
  }, []);
  return <div ref={box} aria-hidden style={{ position: 'absolute', inset: 0, overflow: 'hidden', opacity: 0.01, display: 'flex', justifyContent: 'center', alignItems: 'center', pointerEvents: disabled ? 'none' : 'auto', borderRadius: 26 }} />;
}
