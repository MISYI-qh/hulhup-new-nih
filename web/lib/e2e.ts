// Kripto Pesan Hulhup (WebCrypto), mengikuti docs/chat-e2e.md §1. Berkas ini sengaja tanpa impor lain
// supaya bisa diuji langsung di Node (lib/e2e.test.mjs).
const S = (globalThis as any).crypto.subtle as SubtleCrypto;
const rnd = (n: number) => (globalThis as any).crypto.getRandomValues(new Uint8Array(n)) as Uint8Array;
const enc = new TextEncoder(), dec = new TextDecoder();
const INFO = enc.encode('hulhup-dm-v1'), AAD_KEY = enc.encode('hulhup-key-v1'), AAD_MEDIA = enc.encode('hulhup-dm-media-v1');
const EC = { name: 'ECDH', namedCurve: 'P-256' } as const;
export const WRAP_ITER = 310000, MIN_PASS = 8;

export const b64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export const unb64 = (s: string): Uint8Array => { const x = atob(s), u = new Uint8Array(x.length); for (let i = 0; i < x.length; i++) u[i] = x.charCodeAt(i); return u; };
/** cid pesan: 16 byte acak, base64url (22 karakter, di dalam batas 8–40). */
export const newCid = (): string => b64(rnd(16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---------- kunci akun ----------
export async function genAccountKey(): Promise<{ pub: Uint8Array; pkcs8: Uint8Array }> {
  const kp = await S.generateKey(EC, true, ['deriveBits']);
  return { pub: new Uint8Array(await S.exportKey('raw', kp.publicKey)), pkcs8: new Uint8Array(await S.exportKey('pkcs8', kp.privateKey)) };
}
/** Impor PKCS8 sebagai kunci non-extractable (inilah yang disimpan di IndexedDB). */
export const importPriv = (pkcs8: Uint8Array): Promise<CryptoKey> => S.importKey('pkcs8', pkcs8, EC, false, ['deriveBits']);
/** Kunci publik raw (65 byte) dari PKCS8, untuk memastikan hasil buka bungkus cocok dengan pub di server. */
export async function pubOfPkcs8(pkcs8: Uint8Array): Promise<Uint8Array> {
  const j = await S.exportKey('jwk', await S.importKey('pkcs8', pkcs8, EC, true, ['deriveBits']));
  const x = unb64(j.x!.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (j.x!.length % 4)) % 4)), y = unb64(j.y!.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (j.y!.length % 4)) % 4));
  const o = new Uint8Array(65); o[0] = 4; o.set(x, 33 - x.length); o.set(y, 65 - y.length); return o;
}

// ---------- pembungkus kunci pribadi dengan kata sandi chat ----------
async function passKey(pass: string, salt: Uint8Array, iter: number, use: KeyUsage[]) {
  const base = await S.importKey('raw', enc.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, use);
}
export async function wrapKey(pkcs8: Uint8Array, pass: string, iter = WRAP_ITER): Promise<string> {
  const salt = rnd(16), iv = rnd(12), k = await passKey(pass, salt, iter, ['encrypt']);
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: AAD_KEY }, k, pkcs8));
  return JSON.stringify({ v: 1, salt: b64(salt), iter, iv: b64(iv), ct: b64(ct) });
}
/** Melempar bila kata sandi salah atau bungkusnya rusak. */
export async function unwrapKey(wrapped: string, pass: string): Promise<Uint8Array> {
  const w = JSON.parse(wrapped);
  if (w.v !== 1 || !(w.iter >= 1000 && w.iter <= 5_000_000)) throw new Error('bad_wrap');
  const k = await passKey(pass, unb64(w.salt), w.iter, ['decrypt']);
  return new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: unb64(w.iv), additionalData: AAD_KEY }, k, unb64(w.ct)));
}

// ---------- envelope ----------
async function derive(priv: CryptoKey, pubRaw: Uint8Array): Promise<CryptoKey> {
  const pub = await S.importKey('raw', pubRaw, EC, false, []);
  const ikm = await S.importKey('raw', await S.deriveBits({ name: 'ECDH', public: pub }, priv, 256), 'HKDF', false, ['deriveKey']);
  return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** blob = 0x01 || E.pub(65) || nonce(12) || ct, base64 standar. */
export async function seal(plain: string, recipientPub: Uint8Array): Promise<string> {
  const e = await S.generateKey(EC, false, ['deriveBits']);
  const epub = new Uint8Array(await S.exportKey('raw', e.publicKey)), key = await derive(e.privateKey, recipientPub), nonce = rnd(12);
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: INFO }, key, enc.encode(plain)));
  const out = new Uint8Array(78 + ct.length); out[0] = 1; out.set(epub, 1); out.set(nonce, 66); out.set(ct, 78);
  return b64(out);
}
export async function open(blob: string, priv: CryptoKey): Promise<string> {
  const u = unb64(blob); if (u[0] !== 1 || u.length < 95) throw new Error('versi');
  const key = await derive(priv, u.slice(1, 66));
  return dec.decode(await S.decrypt({ name: 'AES-GCM', iv: u.slice(66, 78), additionalData: INFO }, key, u.slice(78)));
}

// ---------- berkas media ----------
/** Kunci acak 32B; isi = nonce(12) || AES-GCM(K, bytes, aad media). Kunci (b64) hanya masuk ke plaintext envelope. */
export async function encryptMedia(bytes: Uint8Array): Promise<{ key: string; data: Uint8Array }> {
  const raw = rnd(32), nonce = rnd(12), k = await S.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD_MEDIA }, k, bytes));
  const data = new Uint8Array(12 + ct.length); data.set(nonce); data.set(ct, 12);
  return { key: b64(raw), data };
}
export async function decryptMedia(data: Uint8Array, key: string): Promise<Uint8Array> {
  const k = await S.importKey('raw', unb64(key), 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12), additionalData: AAD_MEDIA }, k, data.slice(12)));
}

// ---------- kode keamanan ----------
const cmp = (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };
/** SHA-256 atas gabungan kedua pub raw (urut leksikografis), 30 hex pertama dikelompokkan 5. */
export async function safetyCode(pubA: string, pubB: string): Promise<string> {
  const [x, y] = [unb64(pubA), unb64(pubB)].sort(cmp), all = new Uint8Array(x.length + y.length); all.set(x); all.set(y, x.length);
  const hex = Array.from(new Uint8Array(await S.digest('SHA-256', all)), (v) => v.toString(16).padStart(2, '0')).join('').slice(0, 30);
  return hex.match(/.{5}/g)!.join(' ');
}

// ---------- penyimpanan kunci lokal (IndexedDB; non-extractable) ----------
export type LocalKey = { user: string; pub: string; ver: number; key: CryptoKey };
let mem: LocalKey | null = null; // cadangan bila IndexedDB tak tersedia (mis. jendela pribadi)
const idb = (): Promise<IDBDatabase> => new Promise((res, rej) => { const o = indexedDB.open('hulhup-e2e', 1); o.onupgradeneeded = () => { o.result.createObjectStore('keys'); }; o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const d = await idb();
  try { return await new Promise<T | undefined>((res, rej) => { const t = d.transaction('keys', mode); const r = f(t.objectStore('keys')); t.oncomplete = () => res((r as IDBRequest | undefined)?.result as T); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); } finally { d.close(); }
}
export async function saveLocalKey(k: LocalKey): Promise<void> { mem = k; try { await tx('readwrite', (s) => s.put(k, 'acc')); } catch {} }
export async function loadLocalKey(user: string): Promise<LocalKey | null> {
  let k: LocalKey | null | undefined = null;
  try { k = await tx<LocalKey>('readonly', (s) => s.get('acc')); } catch {}
  k = k || mem; return k && k.user === user && k.key ? k : null;
}
/** Dipanggil saat logout / sesi berakhir. */
export async function wipeLocalKey(): Promise<void> { mem = null; try { await tx('readwrite', (s) => s.clear()); } catch {} }
