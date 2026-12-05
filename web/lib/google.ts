// Masuk dengan Google lewat Firebase Auth (dimuat saat dipakai saja).
const CFG = { apiKey: 'AIzaSyCFtErbdLWkTwKIc3ADcRr27uTHFCYueCw', authDomain: 'hulhup.firebaseapp.com', projectId: 'hulhup' };
export async function googleToken(): Promise<string> {
  const { initializeApp, getApps } = await import('firebase/app');
  const { getAuth, GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const app = getApps()[0] ?? initializeApp(CFG);
  const auth = getAuth(app);
  const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  try {
    const r = await signInWithPopup(auth, p);
    const t = await r.user.getIdToken(true);
    try { await auth.signOut(); } catch {}
    return t;
  } catch (e: any) {
    if (e?.code === 'auth/popup-closed-by-user' || e?.code === 'auth/cancelled-popup-request') throw new Error('cancel');
    throw new Error(e?.code || 'google');
  }
}

/** Pesan untuk kegagalan masuk Google (kode Firebase tidak boleh tampil sebagai "tidak terhubung ke server"). */
import { store, ApiErr } from './store';
export function gErr(e: any): string {
  if (e instanceof ApiErr) return store.err(e);
  const m = String(e?.message || '');
  if (m === 'auth/unauthorized-domain') return 'Domain ini belum diizinkan di Firebase (Authorized domains).';
  if (m === 'auth/popup-blocked') return 'Popup diblokir browser. Izinkan popup lalu coba lagi.';
  if (m === 'network' || m === 'auth/network-request-failed') return store.t('e_network');
  return store.t('e_bad_google') + (m ? ` (${m})` : '');
}
