// Notifikasi dorong lewat Firebase Cloud Messaging (HTTP v1). Kunci hanya ada di variabel lingkungan server.
import { createSign, createECDH, hkdfSync } from 'node:crypto';
import webpush from 'web-push';
import { q, many } from './db.js';

const Q = [];
let tok = null, tokExp = 0;
const b64 = (x) => Buffer.from(x).toString('base64url');
const KEY = () => String(process.env.FCM_KEY || '').replace(/\\n/g, '\n');

export const pushReady = () => !!(process.env.FCM_KEY && process.env.FCM_EMAIL && process.env.FCM_PROJECT);
export function pushLater(to, type, actor, extra) { if (pushReady() || vapid()) Q.push({ to, type, actor, extra: extra || '' }); }

// Notifikasi browser (Web Push). Pasangan kunci VAPID diturunkan dari kunci utama server, jadi tidak perlu variabel baru.
let vp;
export function vapid() {
  if (vp !== undefined) return vp;
  const seed = process.env.HULHUP_KUNCI;
  if (!seed) return (vp = null);
  const d = Buffer.from(hkdfSync('sha256', Buffer.from(seed.trim(), 'base64'), 'hulhup', 'vapid-v1', 32));
  const e = createECDH('prime256v1'); e.setPrivateKey(d);
  return (vp = { publicKey: e.getPublicKey().toString('base64url'), privateKey: d.toString('base64url') });
}
const CHAT_TYPES = new Set(['dm', 'missed_call']);
export const pushPath = (type) => (CHAT_TYPES.has(type) ? '/chat' : type === 'call' ? '/calls' : type === 'tired' ? '/' : '/notifications');

async function webSend(row, payload, ttl) {
  try {
    await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, JSON.stringify(payload),
      { vapidDetails: { subject: 'https://hulhup.my.id', ...vapid() }, TTL: ttl, urgency: 'high', timeout: 5000 });
    return true;
  } catch (e) {
    if (e && (e.statusCode === 404 || e.statusCode === 410)) await q('delete from web_push where endpoint=$1', [row.endpoint]);
    else console.error('webpush', (e && (e.statusCode || e.message)) || e);
    return false;
  }
}

function textOf(it, who, lang) {
  if (it.type === 'admin') return String(it.extra || 'Pesan dari Hulhup').slice(0, 160);
  if (it.type === 'call') return lang === 'en' ? `${who} is calling you` : `${who} menelepon kamu`;
  return TXT[lang][it.type] === undefined ? null : `${who} ${TXT[lang][it.type]}`;
}

async function accessToken() {
  if (tok && Date.now() < tokExp) return tok;
  const t = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ iss: process.env.FCM_EMAIL, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(KEY()).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${body}.${sig}`,
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('fcm_token');
  tok = j.access_token; tokExp = Date.now() + (Number(j.expires_in || 3600) - 120) * 1000;
  return tok;
}

const TXT = {
  id: { takedown_lifted: 'mencabut takedown kontenmu', banned: 'memblokir akunmu', unbanned: 'membuka blokir akunmu', appeal_rejected: 'menolak bandingmu', ddouq_granted: 'memberimu izin memakai ddouq. Tag @ddouq di komentar untuk mulai', ddouq_revoked: 'mencabut izin ddouq dari akunmu', dm: 'mengirimimu pesan', like: 'menyorot audiomu', follow: 'mulai mengikutimu', comment: 'mengomentari postinganmu', reply: 'membalas komentarmu', mention: 'menyebutmu', sent: 'mengirim postingan untukmu', rel_req: 'mengajakmu menjalin hubungan', rel_ok: 'menerima hubunganmu', ddouq_code: 'mengirim kode akses ddouq untukmu', badge: 'memberimu centang', takedown_post: 'menurunkan postinganmu (take down)', takedown_comment: 'menurunkan komentarmu (take down)', expiring: 'postinganmu sebentar lagi habis waktunya', expired: 'postinganmu sudah habis waktunya dan dihapus', posted: 'postingan terjadwalmu sudah tayang', missed_call: 'menelepon tetapi tidak terjawab' },
  en: { takedown_lifted: 'restored your content', banned: 'blocked your account', unbanned: 'unblocked your account', appeal_rejected: 'rejected your appeal', ddouq_granted: 'gave you access to ddouq. Tag @ddouq in a comment to start', ddouq_revoked: 'removed ddouq access from your account', dm: 'sent you a message', like: 'spotlighted your audio', follow: 'started following you', comment: 'commented on your post', reply: 'replied to your comment', mention: 'mentioned you', sent: 'sent you a post', rel_req: 'invited you to a relationship', rel_ok: 'accepted your relationship', ddouq_code: 'sent you a ddouq access code', badge: 'gave you a check', takedown_post: 'took down your post', takedown_comment: 'took down your comment', expiring: 'your post is about to expire', expired: 'your post has expired and was removed', posted: 'your scheduled post is now live', missed_call: 'called but you missed it' },
};

// Bentuk pesan FCM. "call": data-only (tanpa blok notification) prioritas tinggi supaya aplikasi dibangunkan
// dan membuat layar/notifikasi panggilan sendiri; semua nilai data berupa string. Tipe lain: notifikasi biasa.
export function fcmMessage(token, it, actor, lang) {
  const who = (actor && (actor.name || actor.username)) || 'Hulhup';
  if (it.type === 'call') {
    let x = {}; try { x = JSON.parse(it.extra || '{}'); } catch { /* abaikan */ }
    return { token, data: { type: 'call', call_id: String(x.id || ''), video: x.video ? '1' : '0', from_name: String(who), from_username: String((actor && actor.username) || '') }, android: { priority: 'HIGH', ttl: '45s' } };
  }
  const msg = it.type === 'admin' ? '' : TXT[lang][it.type];
  return { token, notification: { title: 'Hulhup', body: it.type === 'admin' ? String(it.extra || 'Pesan dari Hulhup').slice(0, 160) : `${who} ${msg}` }, data: { type: it.type, path: pushPath(it.type) }, android: { priority: 'HIGH', notification: { icon: 'ic_stat_hulhup', channel_id: 'hulhup_main' } } };
}

export async function pushFlush() {
  if (!Q.length) return;
  const items = Q.splice(0, 20);
  try {
    let at = null;
    for (const it of items) {
      const toks = pushReady() ? await many('select token, lang from push_tokens where user_id=$1', [it.to]) : [];
      const subs = vapid() ? await many('select endpoint, p256dh, auth, lang from web_push where user_id=$1', [it.to]) : [];
      if (!toks.length && !subs.length) continue;
      const a = await many('select name, username from users where id=$1', [it.actor]);
      const who = (a[0] && (a[0].name || a[0].username)) || 'Hulhup';
      await Promise.all(subs.map((w) => {
        const body = textOf(it, who, w.lang === 'en' ? 'en' : 'id');
        return body === null ? null : webSend(w, { type: it.type, title: 'Hulhup', body, path: pushPath(it.type) }, it.type === 'call' ? 45 : 86400);
      }));
      if (!toks.length) continue;
      try { at = at || await accessToken(); } catch (e) { console.error('push', e && e.message); continue; }
      for (const t of toks) {
        const lang = t.lang === 'en' ? 'en' : 'id';
        if (it.type !== 'call' && it.type !== 'admin' && TXT[lang][it.type] === undefined) continue;
        const r = await fetch(`https://fcm.googleapis.com/v1/projects/${process.env.FCM_PROJECT}/messages:send`, {
          method: 'POST', headers: { Authorization: `Bearer ${at}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: fcmMessage(t.token, it, a[0], lang) }),
        });
        if (r.status === 404) await q('delete from push_tokens where token=$1', [t.token]);
        else if (!r.ok) console.error('fcm', r.status, (await r.text().catch(() => '')).slice(0, 300));
      }
    }
  } catch (e) { console.error('push', e && e.message); }
}

export async function pushDiag() {
  try { await accessToken(); return { ready: pushReady(), token: true }; } catch (e) { return { ready: pushReady(), token: false }; }
}

// Pengingat harian "Kamu lelah?" lewat Firebase (dipanggil cron Vercel jam 19.00 WIB), hanya untuk HP yang pengingatnya aktif.
export async function pushReminders() {
  let web = 0;
  if (vapid()) {
    const subs = await many('select endpoint, p256dh, auth, lang from web_push where remind');
    for (const w of subs) if (await webSend(w, { type: 'tired', title: w.lang === 'en' ? 'Feeling tired?' : 'Kamu lelah?', body: w.lang === 'en' ? 'Check out a few random posts' : 'Coba lihat beberapa postingan acak', path: '/' }, 3600)) web++;
  }
  if (!pushReady()) return { sent: web, total: web };
  const at = await accessToken();
  const toks = await many('select token, lang from push_tokens where remind');
  let sent = 0;
  for (const t of toks) {
    const en = t.lang === 'en';
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${process.env.FCM_PROJECT}/messages:send`, {
      method: 'POST', headers: { Authorization: `Bearer ${at}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: t.token, notification: { title: en ? 'Feeling tired?' : 'Kamu lelah?', body: en ? 'Check out a few random posts' : 'Coba lihat beberapa postingan acak' }, data: { type: 'tired', path: '/' }, android: { priority: 'HIGH', notification: { icon: 'ic_stat_hulhup', channel_id: 'hulhup_main' } } } }),
    });
    if (r.ok) sent++;
    else if (r.status === 404) await q('delete from push_tokens where token=$1', [t.token]);
  }
  return { sent: sent + web, total: toks.length + web };
}
