'use client';
// Notifikasi browser (Web Push): pesan, telepon, dan notifikasi tetap masuk walau tab Hulhup tertutup.
import { Api } from './store';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

/** Daftarkan browser ini ke server. Hanya berjalan bila izin sudah diberikan. */
export async function syncPush(lang: string, remind: boolean): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted' || !Api.hasSession) return;
  try {
    const { key } = await Api.req('GET', '/push/key'); if (!key) return;
    const reg = await navigator.serviceWorker.ready, k = bytes(key);
    let sub = await reg.pushManager.getSubscription();
    const old = sub?.options.applicationServerKey;
    if (sub && old && new Uint8Array(old).join() !== k.join()) { await sub.unsubscribe(); sub = null; }
    sub = sub ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
    const j = sub.toJSON();
    await Api.req('POST', '/me/push/web', { endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, lang, remind });
  } catch { /* browser menolak atau offline: dicoba lagi saat aplikasi dibuka */ }
}

/** Dipanggil dari ketukan pengguna (syarat browser untuk meminta izin). */
export async function enablePush(lang: string, remind: boolean): Promise<boolean> {
  if (!pushSupported()) return false;
  if (Notification.permission === 'default') await Notification.requestPermission().catch(() => {});
  if (Notification.permission !== 'granted') return false;
  await syncPush(lang, remind); return true;
}

export async function stopPush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!sub) return;
    await Api.req('POST', '/me/push/web', { endpoint: sub.endpoint, on: false }).catch(() => {});
    await sub.unsubscribe();
  } catch {}
}
