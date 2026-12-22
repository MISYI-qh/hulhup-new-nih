// Uji kripto Pesan: node lib/e2e.test.mjs (memuat docs/chat-vectors.json, memakai e2e.ts lewat transpile TypeScript)
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const here = dirname(fileURLToPath(import.meta.url)), ts = createRequire(import.meta.url)('typescript');
const out = join(mkdtempSync(join(tmpdir(), 'e2e-')), 'e2e.mjs');
writeFileSync(out, ts.transpileModule(readFileSync(join(here, 'e2e.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
const E = await import(pathToFileURL(out).href);
const ref = await import(pathToFileURL(join(here, '../../tools/chat-crypto-ref.mjs')).href);
const V = JSON.parse(readFileSync(join(here, '../../docs/chat-vectors.json'), 'utf8'));
let n = 0; const ok = (name) => console.log('ok', ++n, name);

const dev = await E.importPriv(E.unb64(V.device_pkcs8));
assert.equal(await E.open(V.blob, dev), V.plaintext); ok('buka blob vektor dengan device_pkcs8');
assert.equal(E.b64(await E.pubOfPkcs8(E.unb64(V.device_pkcs8))), V.device_pub); ok('pub dari pkcs8 = device_pub');
assert.equal(E.b64(await E.unwrapKey(V.wrap.wrapped, V.wrap.passphrase)), V.wrap.pkcs8); ok('buka wrap vektor');
await assert.rejects(E.unwrapKey(V.wrap.wrapped, 'salah salah')); ok('kata sandi salah ditolak');

const k = await E.genAccountKey(); assert.equal(k.pub.length, 65); assert.equal(k.pub[0], 4);
const w = await E.wrapKey(k.pkcs8, 'ｋata sandi ü 123');
assert.equal(E.b64(await E.unwrapKey(w, 'kata sandi ü 123')), E.b64(k.pkcs8)); ok('wrap/unwrap + normalisasi NFKC');
assert.equal(JSON.parse(w).iter, 310000);
const pk = await E.importPriv(k.pkcs8);
const blob = await E.seal('halo 🌏', k.pub); const raw = E.unb64(blob);
assert.equal(raw[0], 1); assert.equal(await E.open(blob, pk), 'halo 🌏'); ok('seal/open + tata letak envelope');
const t = E.unb64(blob); t[t.length - 1] ^= 1; await assert.rejects(E.open(E.b64(t), pk)); ok('envelope rusak ditolak');
assert.equal(await ref.open(await E.seal('dari web', E.unb64(V.device_pub)), await ref.newDevice().then(() => dev)), 'dari web'); ok('seal web dibuka referensi');
assert.equal(await E.open(await ref.seal('dari ref', k.pub), pk), 'dari ref'); ok('seal referensi dibuka web');

const bytes = new Uint8Array(5000).map((_, i) => i % 251), m = await E.encryptMedia(bytes);
assert.equal(m.data.length, 12 + 5000 + 16); assert.deepEqual(await E.decryptMedia(m.data, m.key), bytes); ok('media enkripsi/dekripsi');
m.data[20] ^= 1; await assert.rejects(E.decryptMedia(m.data, m.key)); ok('media rusak ditolak');

const k2 = await E.genAccountKey(), a = E.b64(k.pub), b = E.b64(k2.pub);
const c1 = await E.safetyCode(a, b); assert.equal(c1, await E.safetyCode(b, a)); assert.match(c1, /^([0-9a-f]{5} ){5}[0-9a-f]{5}$/); ok('kode keamanan simetris ' + c1);
assert.match(E.newCid(), /^[A-Za-z0-9_-]{22}$/); assert.notEqual(E.newCid(), E.newCid()); ok('cid');
console.log(`semua ${n} uji lulus`);
