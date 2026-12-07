// Masuk dengan Google lewat Firebase Auth (dimuat saat dipakai saja).
import { retryImport } from './lazy';
const CFG = { apiKey: 'AIzaSyCFtErbdLWkTwKIc3ADcRr27uTHFCYueCw', authDomain: 'hulhup.my.id', projectId: 'hulhup' };
type Mods = { app: any; auth: any };
let mods: Promise<Mods> | null = null;
/** Muat Firebase lebih dulu supaya popup dibuka tepat saat tombol disentuh (kalau tidak, browser HP memblokirnya). */
export function warmGoogle(): Promise<Mods> {
  return (mods ??= retryImport(() => Promise.all([import('firebase/app'), import('firebase/auth')])).then(([app, auth]) => ({ app, auth })).catch((e) => { mods = null; throw e; }));
}
const PEND = 'g_pending';
const mk = async () => { const { app, auth } = await warmGoogle(); const a = app.getApps()[0] ?? app.initializeApp(CFG); return { auth, fa: auth.getAuth(a) }; };
/** intent: 'login' atau 'link'. Popup dulu; kalau diblokir/tidak didukung, beralih ke pengalihan halaman dan melempar Error('redirect'). */
export async function googleToken(intent: 'login' | 'link' = 'login', redirectOnly = false): Promise<string> {
  const { auth, fa } = await mk();
  const p = new auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  if (redirectOnly) { try { sessionStorage.setItem(PEND, intent); } catch {} await auth.signInWithRedirect(fa, p); throw new Error('redirect'); }
  try {
    const r = await auth.signInWithPopup(fa, p);
    const t = await r.user.getIdToken(true);
    try { await fa.signOut(); } catch {}
    return t;
  } catch (e: any) {
    const c = e?.code || '';
    if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') throw new Error('cancel');
    if (c === 'auth/popup-blocked' || c === 'auth/operation-not-supported-in-this-environment' || c === 'auth/web-storage-unsupported') {
      try { sessionStorage.setItem(PEND, intent); } catch {}
      await auth.signInWithRedirect(fa, p);
      throw new Error('redirect');
    }
    throw new Error(c || 'google');
  }
}
/** Dipanggil saat halaman dimuat: hasil login Google dari pengalihan, atau null. */
export async function googleRedirectResult(intent: 'login' | 'link'): Promise<string | null> {
  let pend: string | null = null;
  try { pend = sessionStorage.getItem(PEND); } catch {}
  if (pend !== intent) return null;
  try { sessionStorage.removeItem(PEND); } catch {}
  const { auth, fa } = await mk();
  const r = await auth.getRedirectResult(fa);
  if (!r) return null;
  const t = await r.user.getIdToken(true);
  try { await fa.signOut(); } catch {}
  return t;
}

/** Pesan untuk kegagalan masuk Google (kode Firebase tidak boleh tampil sebagai "tidak terhubung ke server"). */
import { store, ApiErr } from './store';
export function gErr(e: any): string {
  if (e instanceof ApiErr) return store.err(e);
  const m = String(e?.message || '');
  if (m === 'auth/unauthorized-domain') return 'Domain ini belum diizinkan di Firebase (Authorized domains).';
  if (m === 'auth/popup-blocked') return 'Popup diblokir browser. Izinkan popup lalu coba lagi.';
  if (m === 'redirect') return '';
  if (m === 'network' || m === 'auth/network-request-failed') return store.t('e_network');
  return store.t('e_bad_google') + (m ? ` (${m})` : '');
}
