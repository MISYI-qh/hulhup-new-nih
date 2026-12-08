// Database cepat: Redis (Upstash, lewat REST). Postgres tetap database utama.
// Hanya untuk data sementara (penghitung batas laju). Tanpa env Redis, atau bila Redis gagal, pemanggil memakai Postgres.
const conf = () => {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
};

/** Tambah penghitung yang kedaluwarsa sendiri. Mengembalikan angkanya, atau null bila Redis tidak bisa dipakai. */
export async function redisIncr(key, ttlSec) {
  const c = conf();
  if (!c) return null;
  try {
    const r = await fetch(`${c.url}/pipeline`, {
      method: 'POST', headers: { authorization: `Bearer ${c.token}` }, signal: AbortSignal.timeout(800),
      body: JSON.stringify([['INCR', key], ['EXPIRE', key, String(ttlSec)]]),
    });
    if (!r.ok) return null;
    const n = Number((await r.json())?.[0]?.result);
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch { return null; }
}
