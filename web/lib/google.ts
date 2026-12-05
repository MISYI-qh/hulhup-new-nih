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
