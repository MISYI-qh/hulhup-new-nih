// Kuota media (tanpa paket): foto 3 per minggu per akun (reset Minggu 00.00 WIB), video rebutan 1 jatah untuk semua akun (maks 20 dtk).
import { q, one } from './db.js';

export const PHOTOS_PER_WEEK = 3, MAX_VIDEO_SECS = 20;
const WIB = 7 * 3600e3, DAY = 86400e3;

export const kvGet = async (k, d = '') => (await one('select v from kv where k=$1', [k]))?.v ?? d;
export const kvSet = (k, v) => q('insert into kv(k, v) values ($1,$2) on conflict (k) do update set v=excluded.v', [k, String(v)]);

/** Awal minggu berjalan: Minggu 00.00 WIB (jadi reset terjadi pada malam Sabtu menuju Minggu). */
export function weekStart(t = Date.now()) {
  const d = Math.floor((t + WIB) / DAY), dow = (d + 4) % 7; // 1 Jan 1970 hari Kamis; 0 = Minggu
  return (d - dow) * DAY - WIB;
}

export async function photoState(uid, t = Date.now()) {
  const ws = weekStart(t);
  const r = await one('select count(*)::int n from photo_log where user_id=$1 and at>=$2', [uid, ws]);
  return { limit: PHOTOS_PER_WEEK, used: r.n, left: Math.max(0, PHOTOS_PER_WEEK - r.n), reset_at: ws + 7 * DAY };
}
export const photoLeft = async (uid) => (await photoState(uid)).left > 0;
export const recordUse = (t, postId, uid) => t.query('insert into photo_log(user_id, post_id, at) values ($1,$2,$3)', [uid, postId, Date.now()]);
