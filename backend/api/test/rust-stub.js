// Pengganti layanan Rust (backend/auth-rs) khusus tes: mengikuti kontrak HTTP yang sama (/v1/login, /v1/register)
// agar tes API bisa berjalan tanpa layanan Rust. Aturan asli ada di backend/auth-rs/src/lib.rs (dan tesnya di sana).
import { q, one } from '../lib/db.js';
import { now, sha, token, okBirth, ageOf, MIN_AGE, okEmail } from '../lib/util.js';
import { scrypt, timingSafeEqual } from 'node:crypto';
// Hash password hanya untuk tiruan ini; di produksi dikerjakan layanan auth Rust (backend/auth-rs).
const scryptP = (pw, salt) => new Promise((res, rej) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
const hashPw = async (pw) => { const salt = randomBytes(16).toString('hex'); return { salt, hash: (await scryptP(pw, salt)).toString('hex') }; };
const checkPw = async (pw, salt, hash) => { const a = await scryptP(pw, salt), b = Buffer.from(hash, 'hex'); return a.length === b.length && timingSafeEqual(a, b); };
import { randomInt, randomBytes } from 'node:crypto';
import { verifyGoogle } from './google-verify.js';

const UN = /^[a-z0-9_]{3,20}$/;
class E extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }
async function hit(key, limit, win) {
  const w = Math.floor(Date.now() / 1000 / win);
  const r = await one('insert into rate_hits(k, win, n) values ($1,$2,1) on conflict (k, win) do update set n = rate_hits.n + 1 returning n', [key, w]);
  if (r.n > limit) throw new E('rate_limited', 429);
}
const session = async (uid, device) => { const t = token(); await q('insert into sessions(token_hash, user_id, created, expires, device, last_seen) values ($1,$2,$3,$4,$5,$3)', [sha(t), uid, now(), now() + 90 * 86400e3, device || '']); return t; };
const Z = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

async function login(b) {
  const username = String(b.username ?? '').trim().toLowerCase();
  await hit(`login:${b.ip}`, 20, 600); await hit(`loginu:${username}`, 8, 600);
  const u = await one('select * from users where username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1) order by (username=$1) desc, (lower(email)=$1) desc limit 1', [username]);
  const ok = u ? await checkPw(String(b.password ?? '').trim(), u.pass_salt, u.pass_hash) : (await checkPw(String(b.password ?? '').trim(), Z.salt, Z.hash), false);
  if (!u || !ok) throw new E('bad_credentials', 401);
  if (u.status !== 'active') throw new E('banned', 403);
  return { user_id: u.id, token: await session(u.id, b.device) };
}
async function emailCode(b) {
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!okEmail(email)) throw new E('bad_email', 400);
  await hit(`regc:${b.ip}`, 10, 3600); await hit(`regce:${email}`, 5, 3600);
  if (email.endsWith('@akuemail.com')) throw new E('bad_email_domain', 400);
  if (await one('select 1 x from users where lower(email)=$1 union select 1 x from google_accounts where lower(email)=$1 limit 1', [email])) throw new E('email_taken', 409);
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await q('insert into email_codes(email, code_hash, expires, tries) values ($1,$2,$3,0) on conflict (email) do update set code_hash=$2, expires=$3, tries=0', [email, sha(code + ':' + email), now() + 10 * 60 * 1000]);
  return { mail: { to: email, name: '', code } };
}
async function register(b) {
  await hit(`reg:${b.ip}`, 5, 3600);
  const name = String(b.name ?? '').trim(), username = String(b.username ?? '').trim().toLowerCase(), pw = String(b.password ?? '').trim(), birth = String(b.birth ?? '').trim(), email = String(b.email ?? '').trim().toLowerCase();
  if (!name || name.length > 40) throw new E('bad_name', 400);
  if (!UN.test(username)) throw new E('bad_username', 400);
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new E('bad_password', 400);
  if (!okBirth(birth)) throw new E('bad_age', 400);
  if (ageOf(birth) < MIN_AGE) throw new E('too_young', 400);
  if (!okEmail(email)) throw new E('bad_email', 400);
  if (await one('select 1 x from users where lower(email)=$1 union select 1 x from google_accounts where lower(email)=$1 limit 1', [email])) throw new E('email_taken', 409);
  // Tes lain memakai kode 'lewati-tes' agar tidak perlu membaca kotak surat; alur kode asli diuji di tes khusus.
  if (b.email_code !== 'lewati-tes') {
    const r = await one('select * from email_codes where email=$1', [email]);
    if (!r || Number(r.expires) < now() || r.tries >= 5) throw new E('bad_email_code', 400);
    if (sha(String(b.email_code ?? '').trim() + ':' + email) !== r.code_hash) { await q('update email_codes set tries=tries+1 where email=$1', [email]); throw new E('bad_email_code', 400); }
    await q('delete from email_codes where email=$1', [email]);
  }
  const { salt, hash } = await hashPw(pw);
  let u;
  try { u = await one('insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [username, name, birth, hash, salt, now(), b.slot ? String(b.slot).slice(0, 10) : null, email]); }
  catch (e) { if (e.code === '23505') throw new E('username_taken', 409); throw e; }
  return { user_id: u.id, token: await session(u.id, b.device) };
}

const FIND = "select id, coalesce(nullif(email, ''), (select email from google_accounts g where g.user_id=users.id limit 1)) as email, name from users where status='active' and (username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1)) order by (username=$1) desc, (lower(email)=$1) desc limit 1";
const cid = (x) => String(x ?? '').trim().toLowerCase().replace(/^@/, '');
async function forgot(b) {
  const id = cid(b.id);
  if (!id || id.length > 120) throw new E('bad_request', 400);
  await hit(`pwf:${b.ip}`, 10, 3600); await hit(`pwfu:${id}`, 5, 3600);
  const u = await one(FIND, [id]);
  if (!u || !u.email || !okEmail(u.email)) throw new E('account_not_found', 404);
  const code = String(randomInt(0, 1000000)).padStart(6, '0');
  await q('insert into pw_reset(user_id, code_hash, expires, tries) values ($1,$2,$3,0) on conflict (user_id) do update set code_hash=$2, expires=$3, tries=0', [u.id, sha(code + ':' + u.id), now() + 10 * 60 * 1000]);
  return { mail: { to: u.email, name: u.name, code } };
}
async function reset(b) {
  const id = cid(b.id), code = String(b.code ?? '').trim(), pw = String(b.new ?? '').trim();
  await hit(`pwr:${b.ip}`, 20, 3600);
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new E('bad_password', 400);
  const u = await one(FIND, [id]);
  const r = u ? await one('select * from pw_reset where user_id=$1', [u.id]) : null;
  if (!r || Number(r.expires) < now() || r.tries >= 5) throw new E('bad_code', 400);
  if (sha(code + ':' + u.id) !== r.code_hash) { await q('update pw_reset set tries=tries+1 where user_id=$1', [u.id]); throw new E('bad_code', 400); }
  const { salt, hash } = await hashPw(pw);
  await q('update users set pass_hash=$2, pass_salt=$3 where id=$1', [u.id, hash, salt]);
  await q('delete from sessions where user_id=$1', [u.id]);
  await q('delete from pw_reset where user_id=$1', [u.id]);
  return { ok: true };
}

async function chpw(b) {
  await hit(`pw:${b.user_id}`, 8, 600);
  const u = await one("select * from users where id=$1 and status='active'", [b.user_id]);
  if (!u || !(await checkPw(String(b.old).trim(), u.pass_salt, u.pass_hash))) throw new E('bad_credentials', 401);
  const pw = String(b.new).trim();
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new E('bad_password', 400);
  const { salt, hash } = await hashPw(pw);
  await q('update users set pass_hash=$2, pass_salt=$3 where id=$1', [u.id, hash, salt]);
  await q('delete from sessions where user_id=$1 and token_hash<>$2', [u.id, b.cur]);
  return { ok: true };
}

// ---- Google + sesi (cermin backend/auth-rs/src/gauth.rs) ----
const gv = async (t) => { try { return await verifyGoogle(t); } catch { throw new E('bad_google', 401); } };
async function google(b) {
  const g = await gv(b.token);
  const ex = await one('select u.* from google_accounts ga join users u on u.id=ga.user_id where ga.sub=$1', [g.sub]);
  if (ex) { if (ex.status !== 'active') throw new E('banned', 403); return { user_id: ex.id, token: await session(ex.id, b.device) }; }
  if (g.email && await one('select 1 x from users where lower(email)=$1 union select 1 x from google_accounts where lower(email)=$1 limit 1', [g.email])) throw new E('google_not_linked', 409);
  if (b.username === null || b.username === undefined) return { need_signup: true, email: g.email, name: g.name };
  await hit(`reg:${b.ip}`, 5, 3600);
  const name = String(b.name ?? g.name ?? '').trim(), username = String(b.username).trim().toLowerCase(), birth = String(b.birth ?? '').trim();
  if (!name || name.length > 40) throw new E('bad_name', 400);
  if (!UN.test(username)) throw new E('bad_username', 400);
  if (!okBirth(birth)) throw new E('bad_age', 400);
  if (ageOf(birth) < MIN_AGE) throw new E('too_young', 400);
  const { salt, hash } = await hashPw(token());
  let r;
  try { r = await one('insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [username, name, birth, hash, salt, now(), b.slot || null, g.email]); }
  catch (e) { if (e.code === '23505') throw new E('username_taken', 409); throw e; }
  await q('insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,true,$4)', [g.sub, r.id, g.email, now()]);
  return { user_id: r.id, token: await session(r.id, b.device) };
}
const ginfo = (uid) => one('select email, signup from google_accounts where user_id=$1', [uid]);
async function glink(b) {
  await hit(`glk:${b.user_id}`, 10, 600);
  const g = await gv(b.token);
  const o = await one('select user_id from google_accounts where sub=$1', [g.sub]);
  if (o && Number(o.user_id) !== Number(b.user_id)) throw new E('google_taken', 409);
  if (await ginfo(b.user_id) && !o) throw new E('google_already', 409);
  if (!o) await q('insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,false,$4)', [g.sub, b.user_id, g.email, now()]);
  return { linked: true, email: g.email, signup: false };
}
const gunlink = async (b) => { const i = await ginfo(b.user_id); if (!i) return { linked: false }; if (i.signup) throw new E('need_password', 400); await q('delete from google_accounts where user_id=$1', [b.user_id]); return { linked: false }; };
const gget = async (b) => { const i = await ginfo(b.user_id); return { linked: !!i, email: i?.email || null, signup: !!i?.signup }; };
async function ghandoff(b) {
  await hit(`glh:${b.ip}`, 20, 600);
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(String(b.state))) throw new E('bad_request', 400);
  await gv(b.token);
  const code = randomBytes(18).toString('base64url');
  await q('insert into kv(k, v) values ($1,$2) on conflict (k) do update set v=excluded.v', [`gh:${code}`, JSON.stringify({ t: b.token, s: b.state, e: Date.now() + 120000 })]);
  return { code };
}
async function gclaim(b) {
  await hit(`glc:${b.ip}`, 30, 600);
  const r = await one('delete from kv where k=$1 returning v', [`gh:${b.code}`]);
  if (!r) throw new E('not_found', 404);
  const o = JSON.parse(r.v);
  if (o.e < Date.now() || o.s !== String(b.state)) throw new E('not_found', 404);
  return { token: o.t };
}
const slogout = async (b) => { if (String(b.cur).length === 64) await q('delete from sessions where token_hash=$1', [b.cur]); return { ok: true }; };
const sothers = async (b) => ({ ok: true, closed: (await q('delete from sessions where user_id=$1 and token_hash<>$2', [b.user_id, b.cur])).rowCount });
const slist = async (b) => {
  const { rows } = await q('select token_hash, device, created, last_seen from sessions where user_id=$1 and expires>$2 order by last_seen desc limit 50', [b.user_id, now()]);
  return { items: rows.map((r) => ({ id: r.token_hash.slice(0, 16), device: r.device || 'Perangkat', created: Number(r.created), last_seen: Number(r.last_seen) || Number(r.created), current: r.token_hash === b.cur })) };
};
const sdel = async (b) => { if (!/^[0-9a-f]{16}$/.test(String(b.sid))) throw new E('not_found', 404); const d = await q('delete from sessions where user_id=$1 and left(token_hash,16)=$2 and token_hash<>$3', [b.user_id, b.sid, b.cur]); if (!d.rowCount) throw new E('not_found', 404); return { ok: true }; };

export function installRustStub() {
  process.env.AUTH_RS_URL = 'http://rust.test/v1';
  process.env.AUTH_RS_SECRET = 'stub-secret-stub-secret';
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.host !== 'rust.test') return real(url, init);
    const send = (status, o) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (init.headers?.['x-auth-secret'] !== process.env.AUTH_RS_SECRET) return send(401, { error: 'unauthorized' });
    const b = JSON.parse(init.body || '{}');
    const fn = { '/v1/register': register, '/v1/register/code': emailCode, '/v1/password/forgot': forgot, '/v1/password/reset': reset, '/v1/password/change': chpw, '/v1/google': google, '/v1/google/link': glink, '/v1/google/unlink': gunlink, '/v1/google/info': gget, '/v1/google/handoff': ghandoff, '/v1/google/claim': gclaim, '/v1/session/logout': slogout, '/v1/session/logout-others': sothers, '/v1/session/list': slist, '/v1/session/delete': sdel }[u.pathname] || login;
    try { return send(200, await fn(b)); }
    catch (e) { if (e instanceof E) return send(e.status, { error: e.code }); throw e; }
  };
}
