import test from 'node:test';
import assert from 'node:assert/strict';
import { redisIncr } from '../lib/redis.js';

test('redis: tanpa env atau gagal = null, berhasil = angka', async () => {
  const asli = globalThis.fetch;
  try {
    assert.equal(await redisIncr('a', 60), null);
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'x';
    globalThis.fetch = async (u, o) => { assert.equal(u, 'https://redis.test/pipeline'); assert.deepEqual(JSON.parse(o.body)[0], ['INCR', 'a']); return Response.json([{ result: 3 }, { result: 1 }]); };
    assert.equal(await redisIncr('a', 60), 3);
    globalThis.fetch = async () => { throw new Error('mati'); };
    assert.equal(await redisIncr('a', 60), null);
  } finally { globalThis.fetch = asli; delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; }
});
