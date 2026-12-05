// Verifikasi token Google/Firebase tanpa library tambahan (RS256 + JWKS).
import { createPublicKey, createVerify } from 'node:crypto';

export const FB_PROJECT = process.env.FIREBASE_PROJECT || 'hulhup';
export const WEB_CLIENT = process.env.GOOGLE_WEB_CLIENT || '555376760197-5hp95ao1asjbq2j5pvkc3j9b0iea3agm.apps.googleusercontent.com';
const SRC = {
  google: 'https://www.googleapis.com/oauth2/v3/certs',
  firebase: 'https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com',
};
const cache = {};
let fetcher = (u) => fetch(u).then((r) => r.json());
export const setFetcher = (f) => { fetcher = f; };

async function keys(kind, force) {
  const c = cache[kind];
  if (!force && c && c.exp > Date.now()) return c.keys;
  const j = await fetcher(SRC[kind]);
  cache[kind] = { keys: j.keys || [], exp: Date.now() + 3600000 };
  return cache[kind].keys;
}
const b64 = (s) => Buffer.from(s, 'base64url');

/** Mengembalikan { sub, email, name, verified } atau melempar Error('bad_google'). */
export async function verifyGoogle(tok) {
  const parts = String(tok || '').split('.');
  if (parts.length !== 3 || tok.length > 4000) throw new Error('bad_google');
  let head, pl;
  try { head = JSON.parse(b64(parts[0]).toString()); pl = JSON.parse(b64(parts[1]).toString()); } catch { throw new Error('bad_google'); }
  if (head.alg !== 'RS256' || !head.kid) throw new Error('bad_google');
  const fb = pl.iss === `https://securetoken.google.com/${FB_PROJECT}`;
  const gg = pl.iss === 'accounts.google.com' || pl.iss === 'https://accounts.google.com';
  if (!fb && !gg) throw new Error('bad_google');
  if (fb && pl.aud !== FB_PROJECT) throw new Error('bad_google');
  if (gg && pl.aud !== WEB_CLIENT) throw new Error('bad_google');
  const kind = fb ? 'firebase' : 'google';
  let k = (await keys(kind)).find((x) => x.kid === head.kid);
  if (!k) k = (await keys(kind, true)).find((x) => x.kid === head.kid);
  if (!k) throw new Error('bad_google');
  const v = createVerify('RSA-SHA256'); v.update(parts[0] + '.' + parts[1]);
  if (!v.verify(createPublicKey({ key: k, format: 'jwk' }), b64(parts[2]))) throw new Error('bad_google');
  const t = Math.floor(Date.now() / 1000);
  if (!(pl.exp > t - 30) || (pl.iat && pl.iat > t + 300)) throw new Error('bad_google');
  let sub = pl.sub;
  if (fb) {
    if (pl.firebase?.sign_in_provider !== 'google.com') throw new Error('bad_google');
    sub = pl.firebase?.identities?.['google.com']?.[0] || '';
  }
  if (!sub || !pl.email || pl.email_verified === false) throw new Error('bad_google');
  return { sub: String(sub), email: String(pl.email).toLowerCase(), name: String(pl.name || '').slice(0, 40) };
}
