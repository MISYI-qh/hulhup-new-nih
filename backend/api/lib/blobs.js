// Penyimpanan berkas: audio 1-20 dtk -> MongoDB, audio 21-30 dtk -> Supabase Storage (lewat Edge Function), foto -> Postgres.
// Tanpa konfigurasi (tes lokal) memakai memori.
import { randomBytes, createSign } from 'node:crypto';

const mem = new Map();
let mongo = null;

async function coll() {
  if (!mongo) {
    const { MongoClient } = await import('mongodb');
    const c = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 3, serverSelectionTimeoutMS: 8000 });
    await c.connect();
    mongo = c.db(process.env.MONGODB_DB || 'hulhup').collection('audio');
  }
  return mongo;
}

async function sb(method, key, body, mime) {
  const r = await fetch(`${process.env.SUPABASE_URL}/functions/v1/blob?key=${encodeURIComponent(key)}`, {
    method,
    headers: { 'x-blob-secret': process.env.BLOB_SECRET, ...(mime ? { 'content-type': mime } : {}) },
    body,
  });
  if (!r.ok && !(method === 'DELETE')) throw new Error(`supabase ${r.status}`);
  return r;
}


// ---- Google Cloud Storage (bucket Firebase Storage), memakai akun layanan yang sama dengan notifikasi (FCM_*). Hanya untuk foto & video post. ----
let gTok = null, gExp = 0, gBucket = null;
const b64u = (x) => Buffer.from(x).toString('base64url');
async function gToken() {
  if (gTok && Date.now() < gExp) return gTok;
  const t = Math.floor(Date.now() / 1000), head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: process.env.FCM_EMAIL, scope: 'https://www.googleapis.com/auth/devstorage.read_write', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(String(process.env.FCM_KEY || '').replace(/\\n/g, '\n')).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${body}.${sig}` });
  const j = await r.json(); if (!j.access_token) throw new Error('gcs_token');
  gTok = j.access_token; gExp = Date.now() + (Number(j.expires_in || 3600) - 120) * 1000; return gTok;
}
export const gcsReady = () => !!(process.env.FCM_KEY && process.env.FCM_EMAIL && (process.env.GCS_BUCKET || process.env.FCM_PROJECT)) && process.env.GCS !== 'off';
async function bucket() {
  if (gBucket) return gBucket;
  const cands = process.env.GCS_BUCKET ? [process.env.GCS_BUCKET] : [`${process.env.FCM_PROJECT}.firebasestorage.app`, `${process.env.FCM_PROJECT}.appspot.com`];
  const tk = await gToken();
  for (const c of cands) { const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(c)}`, { headers: { authorization: `Bearer ${tk}` } }); if (r.ok) { gBucket = c; return c; } }
  throw new Error('gcs_no_bucket');
}
async function gcs(method, key, body, mime) {
  const b = encodeURIComponent(await bucket()), tk = await gToken();
  const url = method === 'PUT' ? `https://storage.googleapis.com/upload/storage/v1/b/${b}/o?uploadType=media&name=${encodeURIComponent(key)}` : `https://storage.googleapis.com/storage/v1/b/${b}/o/${encodeURIComponent(key)}${method === 'GET' ? '?alt=media' : ''}`;
  const r = await fetch(url, { method: method === 'PUT' ? 'POST' : method, headers: { authorization: `Bearer ${tk}`, ...(mime ? { 'content-type': mime } : {}) }, body, signal: AbortSignal.timeout(20000) });
  if (!r.ok && !(method === 'DELETE') && !(method === 'GET' && r.status === 404)) throw new Error(`gcs ${r.status}`);
  return r;
}
/** Simpan foto/video: coba Google Cloud Storage; bila gagal, jatuh ke penyimpanan biasa agar unggahan tidak gagal. */
export async function putMedia(buf, mime, fallbackStore) {
  if (gcsReady()) {
    try { const key = randomBytes(12).toString('hex'); await gcs('PUT', key, buf, mime); return { store: 'gcs', key }; }
    catch (e) { console.error('gcs_put_fail', e.message); }
  }
  return { store: fallbackStore, key: await putAudio(fallbackStore, buf, mime) };
}

// Audio (maks 1 MB) selalu ke Supabase Storage; tanpa konfigurasi (tes lokal) memakai memori. Teks ke MongoDB, foto ke Postgres.
export const storeFor = () => (process.env.SUPABASE_URL ? 'supabase' : 'mongo');

export async function putAudio(store, buf, mime) {
  const key = randomBytes(12).toString('hex');
  if (store === 'mongo' && process.env.MONGODB_URI) {
    const { Binary } = await import('mongodb');
    await (await coll()).insertOne({ _id: key, data: new Binary(buf), mime, created: Date.now() });
  } else if (store === 'supabase' && process.env.SUPABASE_URL) {
    await sb('PUT', key, buf, mime);
  } else mem.set(`${store}:${key}`, buf);
  return key;
}

export async function getAudio(store, key) {
  if (store === 'gcs') { const r = await gcs('GET', key); return r.status === 404 ? null : Buffer.from(await r.arrayBuffer()); }
  if (store === 'mongo' && process.env.MONGODB_URI) {
    const d = await (await coll()).findOne({ _id: key });
    return d ? Buffer.from(d.data.buffer) : null;
  }
  if (store === 'supabase' && process.env.SUPABASE_URL) {
    const r = await sb('GET', key);
    return r.status === 404 ? null : Buffer.from(await r.arrayBuffer());
  }
  return mem.get(`${store}:${key}`) ?? null;
}

export async function delAudio(store, key) {
  try {
    if (store === 'gcs') await gcs('DELETE', key);
    else if (store === 'mongo' && process.env.MONGODB_URI) await (await coll()).deleteOne({ _id: key });
    else if (store === 'supabase' && process.env.SUPABASE_URL) await sb('DELETE', key);
    else mem.delete(`${store}:${key}`);
  } catch { /* berkas yatim dibersihkan belakangan */ }
}
