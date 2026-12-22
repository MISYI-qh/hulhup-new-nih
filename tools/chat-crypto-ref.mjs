// Referensi kripto Pesan Hulhup (lihat docs/chat-e2e.md). Dipakai membuat vektor uji lintas platform:
//   node tools/chat-crypto-ref.mjs > docs/chat-vectors.json
import { webcrypto as c } from 'node:crypto';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u) => Buffer.from(u).toString('base64'), unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const INFO = enc.encode('hulhup-dm-v1');

export async function newDevice() {
  const kp = await c.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { priv: kp.privateKey, pub: new Uint8Array(await c.subtle.exportKey('raw', kp.publicKey)), pkcs8: new Uint8Array(await c.subtle.exportKey('pkcs8', kp.privateKey)) };
}
async function derive(priv, pubRaw) {
  const pub = await c.subtle.importKey('raw', pubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await c.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const ikm = await c.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return c.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(plain, recipientPubRaw, fixed) {
  const e = fixed ?? await c.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const epub = new Uint8Array(await c.subtle.exportKey('raw', e.publicKey));
  const key = await derive(e.privateKey, recipientPubRaw);
  const nonce = fixed ? new Uint8Array(12).fill(7) : c.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: INFO }, key, enc.encode(plain)));
  const out = new Uint8Array(1 + 65 + 12 + ct.length); out[0] = 1; out.set(epub, 1); out.set(nonce, 66); out.set(ct, 78);
  return b64(out);
}
export async function open(blob, priv) {
  const u = unb64(blob); if (u[0] !== 1) throw new Error('versi');
  const key = await derive(priv, u.slice(1, 66));
  return dec.decode(await c.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(66, 78), additionalData: INFO }, key, u.slice(78)));
}

if (process.argv[1].endsWith('chat-crypto-ref.mjs')) {
  const dev = await newDevice();
  const eph = await c.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const plain = JSON.stringify({ t: 'text', text: 'halo dunia 🌏', reply: null });
  const blob = await seal(plain, dev.pub, eph);
  if (await open(blob, dev.priv) !== plain) throw new Error('roundtrip gagal');
  console.log(JSON.stringify({ note: 'vektor uji docs/chat-e2e.md', device_pkcs8: b64(dev.pkcs8), device_pub: b64(dev.pub), plaintext: plain, blob }, null, 2));
}

// ---- pembungkus kunci pribadi dengan kata sandi chat (v2) ----
export async function wrapKey(pkcs8, passphrase, salt = c.getRandomValues(new Uint8Array(16)), iter = 310000, iv = c.getRandomValues(new Uint8Array(12))) {
  const base = await c.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  const k = await c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('hulhup-key-v1') }, k, pkcs8));
  return JSON.stringify({ v: 1, salt: b64(salt), iter, iv: b64(iv), ct: b64(ct) });
}
export async function unwrapKey(wrapped, passphrase) {
  const w = JSON.parse(wrapped);
  const base = await c.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  const k = await c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(w.salt), iterations: w.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return new Uint8Array(await c.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv), additionalData: enc.encode('hulhup-key-v1') }, k, unb64(w.ct)));
}
if (process.argv[1].endsWith('chat-crypto-ref.mjs') && process.argv.includes('--wrap')) {
  const dev = await newDevice(); const pass = 'kata sandi tes 123';
  const wrapped = await wrapKey(dev.pkcs8, pass);
  if (b64(await unwrapKey(wrapped, pass)) !== b64(dev.pkcs8)) throw new Error('wrap gagal');
  console.log(JSON.stringify({ passphrase: pass, wrapped, pkcs8: b64(dev.pkcs8) }, null, 2));
}
