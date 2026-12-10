// Penyimpanan berkas: audio 1-20 dtk -> MongoDB, audio 21-30 dtk -> Supabase Storage (lewat Edge Function), foto -> Postgres.
// Tanpa konfigurasi (tes lokal) memakai memori.
import { randomBytes } from 'node:crypto';
import { kunci, buka, terkunci } from './filter.js';
import { one } from './db.js';

/** Kunci utama (96 byte, base64) dari env HULHUP_KUNCI. Belum diisi = berkas baru disimpan biasa. */
function seed() {
  const v = process.env.HULHUP_KUNCI;
  if (!v) return null;
  const b = Buffer.from(v.trim(), 'base64');
  if (b.length !== 96) throw new Error('HULHUP_KUNCI harus 96 byte base64'); // jangan diam-diam menyimpan tanpa enkripsi
  return b;
}
const ctxOf = (key) => `blob:${key}`; // berkas terkunci tidak bisa ditukar antar-kunci penyimpanan
function opened(data, key) {
  if (!data || !terkunci(data)) return data; // berkas lama
  const s = seed();
  if (!s) throw new Error('HULHUP_KUNCI belum diisi');
  return buka(s, ctxOf(key), data);
}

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


// Audio (maks 1 MB) selalu ke Supabase Storage; tanpa konfigurasi (tes lokal) memakai memori. Teks ke MongoDB, foto ke Postgres.
export const storeFor = () => (process.env.SUPABASE_URL ? 'supabase' : 'mongo');

/** `tutup` = isi tertutup: dienkripsi sebelum disimpan. */
export async function putAudio(store, buf, mime, tutup = false) {
  const key = randomBytes(12).toString('hex');
  const s = tutup ? seed() : null;
  if (s) buf = kunci(s, ctxOf(key), buf);
  if (store === 'mongo' && process.env.MONGODB_URI) {
    const { Binary } = await import('mongodb');
    await (await coll()).insertOne({ _id: key, data: new Binary(buf), mime, created: Date.now() });
  } else if (store === 'supabase' && process.env.SUPABASE_URL) {
    await sb('PUT', key, buf, mime);
  } else mem.set(`${store}:${key}`, buf);
  return key;
}

export async function getAudio(store, key) {
  if (store === 'mongo' && process.env.MONGODB_URI) {
    const d = await (await coll()).findOne({ _id: key });
    return d ? opened(Buffer.from(d.data.buffer), key) : null;
  }
  if (store === 'supabase' && process.env.SUPABASE_URL) {
    const r = await sb('GET', key);
    return r.status === 404 ? null : opened(Buffer.from(await r.arrayBuffer()), key);
  }
  return opened(mem.get(`${store}:${key}`) ?? null, key);
}

/** Berkas yang masih dipakai post lain (backsound dari Jeyp dipakai bersama, bukan disalin) tidak boleh dihapus. */
async function dipakai(store, key) { try { return !!(await one('select 1 x from audios where store=$1 and blob_key=$2 union all select 1 from jeyp where store=$1 and blob_key=$2 limit 1', [store, key])); } catch { return false; } }

export async function delAudio(store, key) {
  try {
    if (await dipakai(store, key)) return;
    if (store === 'mongo' && process.env.MONGODB_URI) await (await coll()).deleteOne({ _id: key });
    else if (store === 'supabase' && process.env.SUPABASE_URL) await sb('DELETE', key);
    else mem.delete(`${store}:${key}`);
  } catch { /* berkas yatim dibersihkan belakangan */ }
}

/** Hanya untuk tes: isi mentah di penyimpanan memori. */
export const rawBlob = (store, key) => mem.get(`${store}:${key}`);
