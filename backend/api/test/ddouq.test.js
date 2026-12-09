import test from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE = '1';
process.env.GEMINI_API_KEYS = 'rusak,bagus';
const { many, q } = await import('../lib/db.js');
const { putAudio, storeFor } = await import('../lib/blobs.js');
const PH = await import('../lib/ddouq.js');

test('ddouq membaca berkas unggahan: lampiran dibungkus inlineData, kunci rusak dilewati', async () => {
  const u = (await many("insert into users(username, name, pass_hash, pass_salt, birth, created) values ('ujidq','ujidq','x','x','2000-01-01',1) returning id"))[0].id;
  const key = await putAudio(storeFor(), Buffer.from('OggS-isi-audio'), 'audio/ogg');
  const id = (await many("insert into audios(owner, store, blob_key, mime, secs, rand, created, ai_view, n_audio) values ($1,$2,$3,'audio/ogg',2,'public',1,true,1) returning id", [u, storeFor(), key]))[0].id;
  const asli = globalThis.fetch, dikirim = [];
  globalThis.fetch = async (url, o) => {
    if (!String(url).includes('generativelanguage')) return new Response('{}', { status: 500 });
    if (o.headers['x-goog-api-key'] === 'rusak') return new Response('{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}', { status: 400 });
    const body = JSON.parse(o.body); dikirim.push(body);
    return Response.json({ candidates: [{ content: { parts: [{ text: 'terdengar orang menyapa' }] } }] });
  };
  try { await PH.watchPost(Number(id)); } finally { globalThis.fetch = asli; }
  const media = dikirim.flatMap((b) => b.contents[0].parts).filter((p) => p.inlineData);
  assert.ok(media.length > 0);
  assert.equal(media[0].inlineData.mimeType, 'audio/ogg');
  assert.equal((await many('select descr from ddouq_media where ref=$1', ['p:' + id]))[0]?.descr, 'terdengar orang menyapa');
});
