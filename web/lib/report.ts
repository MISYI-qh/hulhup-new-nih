import { API } from './api';
/** Kirim ringkasan error ke server (tanpa data pribadi) supaya penyebab crash bisa dilacak. */
export function reportErr(e: unknown) {
  try {
    const er = e as { message?: string; stack?: string }; const body = JSON.stringify({ m: er?.message ?? String(e), s: er?.stack ?? '', u: location.pathname, ua: navigator.userAgent, b: process.env.NEXT_PUBLIC_BUILD ?? '' });
    if (navigator.sendBeacon) navigator.sendBeacon(API + '/clientlog', new Blob([body], { type: 'text/plain' }));
    else fetch(API + '/clientlog', { method: 'POST', body, keepalive: true }).catch(() => {});
  } catch {}
}

/** Catat semua error yang lolos (script error, promise tanpa catch) ke console lengkap dengan stack, dan kirim ringkasannya; tidak ada yang ditelan diam-diam. */
export function installGlobalLog() {
  if (typeof window === 'undefined' || (window as any).__hhLog) return; (window as any).__hhLog = 1;
  window.addEventListener('error', (e) => { if (e.error || e.message) { console.error('[Hulhup] error tak tertangani:', e.error ?? e.message, e.error?.stack ?? ''); reportErr(e.error ?? { message: e.message }); } });
  window.addEventListener('unhandledrejection', (e) => { console.error('[Hulhup] promise ditolak tanpa catch:', e.reason, (e.reason as any)?.stack ?? ''); reportErr(e.reason); });
}
