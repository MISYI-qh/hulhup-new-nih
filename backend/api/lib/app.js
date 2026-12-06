// Hulhup API: akun, audio acak dengan filter ketat, hubungan dua pihak, notifikasi.
// Semua izin ditegakkan di sini. Tidak ada endpoint admin: moderasi hanya lewat database.
import { preview, imgUrlOf, fetchImage } from './preview.js';
import { q, one, many, tx } from './db.js';
import { sendMail } from './mail.js';
import { ApiErr, now, sha, token, hashPw, checkPw, dayStr, okBirth, ageOf, MIN_AGE, okEmail, imageMime, audioMime, videoMime, readBody } from './util.js';
import { storeFor, putAudio, getAudio, delAudio } from './blobs.js';
import { randomInt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import * as PH from './ddouq.js';
import { OFFICIAL_IMG } from './official_assets.js';
import { refToId } from './phtools.js';
import { pushLater, pushDiag, pushReminders } from './push.js';
import { deksImage, deksAudio, deksVideo, brief } from './deks/index.js';
import { verifyGoogle } from './google.js';
import * as PL from './plans.js';
import { runSelfTest } from './deks/selftest.js';

const MEDIA_WINDOW = 14 * 86400e3, MAX_MEDIA = 4 * 1024 * 1024; // foto/video: 1 jatah per 2 minggu untuk seluruh akun, file sudah dikompres klien
const MAX_IMG = 3 * 1024 * 1024, MAX_AUDIO = 1024 * 1024; // semua audio maks 1 MB; foto profil maks 3 MB
const MAX_PACK = 4 * 1024 * 1024 + 200 * 1024; // paket foto profil + berkas asli untuk Deks (batas badan Vercel 4,5 MB)

/** Paket foto profil dari klien: 'DKS1' + jenis(1) + panjang(4) + berkas asli/sidecar untuk Deks + foto yang disimpan. Tanpa 'DKS1' = foto biasa. */
function unpack(body) {
  if (body.length > 9 && body.toString('latin1', 0, 4) === 'DKS1') {
    const n = body.readUInt32BE(5);
    if (n > body.length - 9) throw new ApiErr('bad_file');
    return { meta: body.subarray(9, 9 + n), img: body.subarray(9 + n) };
  }
  return { meta: null, img: body };
}
const logDeks = (who, rep) => { try { console.log('deks', who, brief(rep)); } catch { /* */ } };
const MAX_TEXT = 200000, MAX_POST_TEXT = 200000, INLINE_TEXT = 3000, PREVIEW = 300; // post: 1 audio wajib + teks maks 1000; komentar: teks saja, panjang bebas
const FILTERS = ['public', 'followers', 'following', 'both', 'friend', 'best', 'partner', 'family', 'relations', 'me'];
const REL_TYPES = ['friend', 'best', 'partner', 'family', 'custom'];
const LBL = /^L(\d+)$/; // audiens hubungan custom: L<id nama hubungan milik pemilik>
const MAX_LABEL = 100, MAX_LABELS = 30;
const UN = /^[a-z0-9_]{3,20}$/;
const SESSION_MS = 90 * 24 * 3600 * 1000;

// ---------- pembatasan laju ----------
const MEM_HITS = new Map(); // pembatas ringan di memori (per instance) untuk jalur baca ber-frekuensi tinggi: tidak menulis ke database tiap permintaan
function memHit(key, limit, windowSec) {
  const win = Math.floor(now() / 1000 / windowSec), e = MEM_HITS.get(key);
  if (!e || e.w !== win) { if (MEM_HITS.size > 5000) MEM_HITS.clear(); MEM_HITS.set(key, { w: win, n: 1 }); return; }
  if (++e.n > limit) throw new ApiErr('rate_limited', 429);
}
async function hit(key, limit, windowSec) {
  if (!process.env.PGLITE && (key.startsWith('ip:') || key.startsWith('hups:'))) return memHit(key, limit, windowSec);
  const win = Math.floor(now() / 1000 / windowSec);
  const r = await one(
    `insert into rate_hits(k, win, n) values ($1, $2, 1) on conflict (k, win) do update set n = rate_hits.n + 1 returning n`,
    [key, win]);
  if (r.n > limit) throw new ApiErr('rate_limited', 429);
  if (Math.random() < 0.01) q('delete from rate_hits where win < $1', [Math.floor(now() / 1000 / 60) - 1440]).catch(() => {});
}

// ---------- audiens ----------
const FOLLOW = (a, b) => `exists(select 1 from follows x where x.src=${a} and x.dst=${b})`;
const REL = (a, b, type) => `exists(select 1 from rels r where r.status='active' ${type ? `and r.type='${type}'` : ''} and ((r.a=${a} and r.b=${b}) or (r.a=${b} and r.b=${a})))`;

/** Daftar audiens (boleh banyak, dipisah koma). Kosong/tidak valid -> null. 'public' mengalahkan yang lain; 'me' berdiri sendiri. */
function parseAud(x, allowMe = false, allowAccounts = false, collapse = true) {
  const raw = Array.isArray(x) ? x : String(x ?? '').split(',');
  const ok = new Set(FILTERS.filter((e) => allowMe || e !== 'me').concat(allowAccounts ? ['accounts'] : []));
  const out = [...new Set(raw.map((e) => String(e).trim()).filter((e) => ok.has(e) || LBL.test(e)))].slice(0, 40);
  if (!out.length) return null;
  if (!collapse) return out.join(',');
  if (out.includes('public')) return 'public';
  if (allowMe && out.includes('me')) return 'me';
  return out.join(',');
}
const audList = (s) => String(s || 'public').split(',').filter(Boolean);
const HAS = (k) => `'${k}'=any(string_to_array(a.rand,','))`;

/** Syarat SQL audiens untuk satu filter. Alias audio = a, pemirsa = $1. Audiens post boleh banyak: cukup satu yang cocok. */
function audCond1(f) {
  switch (f) {
    case 'public': return HAS('public');
    case 'followers': return `${HAS('followers')} and ${FOLLOW('$1', 'a.owner')}`;
    case 'following': return `${HAS('following')} and ${FOLLOW('a.owner', '$1')}`;
    case 'both': return `${HAS('both')} and (${FOLLOW('$1', 'a.owner')} or ${FOLLOW('a.owner', '$1')})`;
    case 'friend': case 'best': case 'partner': case 'family': return `${HAS(f)} and ${REL('$1', 'a.owner', f)}`;
    case 'relations': return `${HAS('relations')} and ${REL('$1', 'a.owner')}`;
    case 'me': return `${HAS('accounts')} and exists(select 1 from audio_to t where t.audio_id=a.id and t.user_id=$1)`;
    default: {
      const m = LBL.exec(f);
      // L<id>: nama hubungan milik pemirsa sendiri; tampilkan post dari akun yang pemirsa beri nama itu, selama post terbuka untuknya lewat hubungan.
      if (m) return `exists(select 1 from rels r where r.status='active' and ((r.a=$1 and r.b=a.owner and r.la=${m[1]}) or (r.b=$1 and r.a=a.owner and r.lb=${m[1]})) and ('relations'=any(string_to_array(a.rand,',')) or r.type=any(string_to_array(a.rand,',')) or ('L'||(case when r.a=a.owner then r.la else r.lb end))=any(string_to_array(a.rand,','))))`;
      // lbl: pemirsa masuk audiens hubungan custom milik pemilik post (dipakai untuk "semua yang boleh dilihat").
      if (f === 'lbl') return `exists(select 1 from rels r where r.status='active' and ((r.a=$1 and r.b=a.owner) or (r.b=$1 and r.a=a.owner)) and ('L'||(case when r.a=a.owner then r.la else r.lb end))=any(string_to_array(a.rand,',')))`;
      return 'false';
    }
  }
}
/** Filter boleh lebih dari satu: "public,followers" = salah satu. */
function audCond(f) { return '(' + audList(f).map(audCond1).join(' or ') + ')'; }
/** Filter dari query: daftar valid, kalau kosong 'public'. */
const filterOf = (x) => parseAud(x, true, false, false) ?? 'public';

/** Apakah pemirsa boleh melihat sesuatu berdasarkan audiens pemilik (boleh banyak; untuk profil/hubungan). */
async function canSee(mode, ownerId, viewerId, self = true) {
  const modes = audList(mode);
  if (modes.includes('public')) return true;
  viewerId = Number(viewerId) || 0; ownerId = Number(ownerId);
  if (!viewerId) return false;
  if (viewerId === ownerId) return self;
  const relMode = modes.filter((e) => ['friend', 'best', 'partner', 'family', 'custom', 'relations'].includes(e));
  const lbls = modes.filter((e) => LBL.test(e));
  if (relMode.length || lbls.length) {
    const r = await one(`select a, type, la, lb from rels where status='active' and ((a=$1 and b=$2) or (a=$2 and b=$1))`, [viewerId, ownerId]);
    if (r && (relMode.includes('relations') || relMode.includes(r.type))) return true;
    if (r) { const ol = Number(r.a) === ownerId ? r.la : r.lb; if (ol && lbls.includes('L' + ol)) return true; }
  }
  if (modes.some((e) => ['followers', 'following', 'both'].includes(e))) {
    const r = await one(`select ${FOLLOW('$1', '$2')} as fol, ${FOLLOW('$2', '$1')} as ing`, [viewerId, ownerId]);
    if (modes.includes('followers') && r.fol) return true;
    if (modes.includes('following') && r.ing) return true;
    if (modes.includes('both') && (r.fol || r.ing)) return true;
  }
  return false;
}

// ---------- nama hubungan custom ----------
function cleanLabel(x) {
  const t = String(x ?? '').replace(/\s+/g, ' ').trim();
  if ([...t].length > MAX_LABEL) throw new ApiErr('too_long', 413);
  return t;
}
/** Semua token L<id> pada daftar audiens harus nama hubungan milik pengguna itu sendiri. */
async function ownLabels(uid, rand) {
  const ids = [...new Set(audList(rand).map((e) => LBL.exec(e)).filter(Boolean).map((m) => Number(m[1])))];
  if (!ids.length) return;
  const r = await many('select id from rel_labels where owner=$1 and id = any($2::bigint[])', [uid, ids]);
  if (r.length !== ids.length) throw new ApiErr('bad_request');
}
/** Cari atau buat nama hubungan milik pengguna (di dalam transaksi). */
async function labelId(t, uid, name) {
  let r = (await t.query('select id from rel_labels where owner=$1 and lower(name)=lower($2)', [uid, name])).rows[0];
  if (!r) {
    if (Number((await t.query('select count(*)::int n from rel_labels where owner=$1', [uid])).rows[0].n) >= MAX_LABELS) throw new ApiErr('bad_request');
    r = (await t.query('insert into rel_labels(owner, name, created) values ($1,$2,$3) returning id', [uid, name, now()])).rows[0];
  }
  return Number(r.id);
}

// ---------- tampilan ----------
const avUrl = (u) => (u.av_ver > 0 ? `/users/${u.username}/avatar?v=${u.av_ver}` : null);
const cvUrl = (u) => (u.cv_ver > 0 ? `/users/${u.username}/cover?v=${u.cv_ver}` : null);

function streakOf(u, today) {
  if (!u.last_day) return 0;
  const y = dayStr(new Date(new Date(today + 'T00:00:00Z').getTime() - 86400000));
  return u.last_day === today || u.last_day === y ? u.streak : 0;
}

async function uv(u, me, today) {
  const mine = !!me && me.id === u.id;
  const r = await one(
    `select (select count(*) from audios where owner=$1 and not hidden and not pending)::int as audios, ${me && !mine ? FOLLOW('$2', '$1') : 'false'} as isf`,
    me && !mine ? [u.id, me.id] : [u.id]);
  // Angka hubungan hanya dikirim bila pemirsa termasuk yang boleh melihat (-1 = disembunyikan, tidak bisa diklik).
  const relOk = mine || (await canSee(u.rvis || 'public', u.id, me ? me.id : 0));
  const rels = relOk ? Number((await one(`select count(*)::int n from rels where status='active' and (a=$1 or b=$1)`, [u.id])).n) : -1;
  return {
    rels,
    username: u.username, name: u.name, bio: u.bio, age: mine ? ageOf(u.birth) : 0, birth: mine ? u.birth : '', email: mine ? (u.email || '') : '',
    avatar: avUrl(u), avatar_ai: u.av_ver > 0 && u.av_ai === true && !OFFICIAL.includes(u.username), avatar_ai_kind: u.av_ver > 0 && u.av_ai === true && !OFFICIAL.includes(u.username) ? (u.av_ai_kind || 'made') : '', cover: cvUrl(u), taps: mine ? Number(u.taps) : 0, pvis: mine ? u.pvis : '', rvis: mine ? (u.rvis || 'public') : '',
    streak: streakOf(u, today), days: mine ? u.days : 0,
    followers: u.followers, following: u.following, audios: r.audios, is_following: r.isf, is_me: mine, verified: u.verified,
    labels: mine ? (await many('select id, name from rel_labels where owner=$1 order by lower(name)', [u.id])).map((x) => ({ id: Number(x.id), name: x.name })) : undefined,
  };
}

const AUD_SQL = `select a.id, a.descr, a.secs, a.pprof, a.rand, a.created, a.likes, a.plays, a.views, a.owner, a.body_len, a.in_rand, a.in_hups, a.n_audio, a.comments, a.bgm, a.bgm_idx, a.media, a.ai, a.ai_kind, a.ptag, a.kind, a.ai_comment, a.ai_view, a.expires_at, a.pin_until, a.sched_at, a.unlock_at, a.lock_parts, a.edited_at, a.body btext, u.username ou, u.name oname, u.av_ver oav, u.av_ai oai, u.av_ai_kind oaik, u.verified ov, u.pvis opvis,
  exists(select 1 from likes l where l.audio_id=a.id and l.user_id=$1) liked, exists(select 1 from saves sv where sv.post_id=a.id and sv.user_id=$1) saved from audios a join users u on u.id=a.owner`;

const av = (a) => avx(a, false); // jangan teruskan indeks map() sebagai reveal
const LOCK_PARTS = ['text', 'audio', 'media', 'poll'];
/** Bagian post yang masih digembok (kosong bila tidak ada gembok atau sudah terbuka). */
function lockedOf(a, t = now()) {
  const u = Number(a.unlock_at || 0);
  if (!u || u <= t) return [];
  return String(a.lock_parts || '').split(',').filter((x) => LOCK_PARTS.includes(x));
}
function avx(a, reveal) {
  const na = a.n_audio ?? 1;
  const lk = reveal ? [] : lockedOf(a), isMedia = a.kind === 'image' || a.kind === 'video';
  const hideFiles = lk.includes(isMedia ? 'media' : 'audio'), hideText = lk.includes('text'), hideMedia = lk.includes('media');
  const files = hideFiles ? [] : Array.from({ length: na }, (_, i) => ({ url: `/audios/${a.id}/file${i ? `?i=${i}` : ''}`, secs: i === 0 ? a.secs : 0 }));
  return {
    unlock_at: Number(a.unlock_at || 0), lock: String(a.lock_parts || '').split(',').filter((x) => LOCK_PARTS.includes(x)), hidden: lk,
    id: Number(a.id), kind: a.kind || 'audio', ptag: a.ptag === true, ai_comment: a.ai_comment !== false, ai_view: a.ai_view !== false, desc: hideText ? '' : a.descr, secs: a.secs, popup: true, vis: 'public', url: files.length ? files[0].url : '', pprof: a.pprof, rand: a.rand,
    created: Number(a.created), edited: a.edited_at ? Number(a.edited_at) : 0, likes: a.likes, plays: a.plays || 0, views: a.views || 0, liked: a.liked, owner: a.ou, owner_name: a.oname,
    owner_avatar: a.oav > 0 ? `/users/${a.ou}/avatar?v=${a.oav}` : null, owner_avatar_ai: a.oav > 0 && a.oai === true && !OFFICIAL.includes(a.ou), owner_avatar_ai_kind: a.oav > 0 && a.oai === true && !OFFICIAL.includes(a.ou) ? (a.oaik || 'made') : '', ai: a.ai === true, ai_kind: a.ai === true ? (a.ai_kind || 'made') : '', owner_verified: a.ov,
    long: !hideText && Number(a.body_len || 0) > String(a.descr || '').length, in_rand: a.in_rand !== false, in_hups: a.in_hups === true,
    files, comments: a.comments || 0, saved: a.saved === true,
    bgm: a.bgm === true && !hideFiles, bgm_idx: a.bgm_idx || 0, text: hideText ? null : (a.btext ?? null),
    media: hideMedia || !Array.isArray(a.media) ? [] : a.media,
    sched_at: a.sched_at ? Number(a.sched_at) : 0, expires_at: a.expires_at ? Number(a.expires_at) : 0, pinned: Number(a.pin_until || 0) > now(), pin_until: Number(a.pin_until || 0) > now() ? Number(a.pin_until) : 0,
  };
}
/** Untuk penulis sendiri: sertakan daftar akun tujuan pada post berpilihan "akun tertentu". */
async function addPolls(items, me) {
  const ids = items.map((p) => p.id);
  if (!ids.length) return items;
  const ps = await many('select post_id, title, max_pick, show_first, ends_at, allow_change from polls where post_id = any($1::bigint[])', [ids]);
  if (!ps.length) return items;
  const pids = ps.map((x) => Number(x.post_id)), vid = me ? Number(me.id) : 0;
  const opts = await many('select id, post_id, label, votes from poll_opts where post_id = any($1::bigint[]) order by post_id, pos', [pids]);
  const mine = vid ? await many('select post_id, opt_id from poll_votes where user_id=$1 and post_id = any($2::bigint[])', [vid, pids]) : [];
  const voters = await many('select post_id, count(distinct user_id)::int n from poll_votes where post_id = any($1::bigint[]) group by post_id', [pids]);
  for (const p of items) {
    const pl = ps.find((x) => Number(x.post_id) === p.id); if (!pl) continue;
    if ((p.hidden || []).includes('poll')) continue;
    const my = mine.filter((r) => Number(r.post_id) === p.id).map((r) => Number(r.opt_id));
    const endsAt = Number(pl.ends_at || 0), ended = endsAt > 0 && endsAt <= now();
    const reveal = ended || pl.show_first || my.length > 0 || (!!me && p.owner === me.username);
    p.poll = {
      title: pl.title, max: pl.max_pick, ends_at: endsAt, ended, allow_change: pl.allow_change, show_first: pl.show_first, voted: my.length > 0, mine: my, reveal,
      total: reveal ? (voters.find((r) => Number(r.post_id) === p.id)?.n ?? 0) : null,
      options: opts.filter((o) => Number(o.post_id) === p.id).map((o) => ({ id: Number(o.id), label: o.label, votes: reveal ? o.votes : null })),
    };
  }
  return items;
}
async function addTo(items, me) {
  await addPolls(items, me);
  if (!me) return items;
  const ids = items.filter((p) => p.owner === me.username && String(p.rand).split(',').includes('accounts')).map((p) => p.id);
  if (!ids.length) return items;
  const rows = await many('select t.audio_id, x.username, x.name from audio_to t join users x on x.id=t.user_id where t.audio_id = any($1::bigint[]) order by x.username', [ids]);
  for (const p of items) if (ids.includes(p.id)) p.to = rows.filter((r) => Number(r.audio_id) === p.id).map((r) => ({ username: r.username, name: r.name }));
  return items;
}
const mini = (u) => ({ username: u.username, name: u.name, avatar: avUrl(u), verified: u.verified });

async function notify(c, to, type, actor, audio, extra = '', cmt = null) {
  if (Number(to) === Number(actor)) return null;
  if (type === 'comment' && audio != null) {
    // komentar beruntun di post yang sama dijadikan satu notifikasi (30 menit) supaya tidak ramai
    const r = await c.query(`select 1 from notifs where to_user=$1 and type='comment' and audio=$2 and created>$3 limit 1`, [to, audio, now() - 30 * 60 * 1000]);
    if (r.rows.length) return null;
  }
  const d = await c.query(`select 1 from notifs where to_user=$1 and type=$2 and actor=$3 and audio is not distinct from $4 and extra=$5`, [to, type, actor, audio, extra]);
  if (d.rows.length) return null;
  await c.query(`insert into notifs(to_user, type, actor, audio, extra, created, cmt) values ($1,$2,$3,$4,$5,$6,$7)`, [to, type, actor, audio, extra, now(), cmt]);
  pushLater(to, type, actor, extra);
}

// ---------- otentikasi ----------
function deviceOf(req) {
  const x = String(req.headers['x-device'] || '').replace(/[^\w .·()+\-/]/g, '').trim().slice(0, 60);
  if (x) return x;
  const ua = String(req.headers['user-agent'] || '');
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox/i.test(ua) ? 'Firefox' : /Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : '';
  return ('Web ' + br + (os ? ' · ' + os : '')).trim();
}

async function newSession(userId, req) {
  const t = token();
  await q('insert into sessions(token_hash, user_id, created, expires, device, last_seen) values ($1,$2,$3,$4,$5,$3)', [sha(t), userId, now(), now() + SESSION_MS, req ? deviceOf(req) : '']);
  return t;
}

async function authUser(req) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!t || t.length > 200) return null;
  const u = await one(`select u.*, s.last_seen as sess_seen from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires>$2`, [sha(t), now()]);
  if (!u) return null;
  if (now() - Number(u.sess_seen) > 5 * 60 * 1000) await q('update sessions set last_seen=$2 where token_hash=$1', [sha(t), now()]);
  if (u.status !== 'active') throw new ApiErr('banned', 403);
  return u;
}

function ipOf(req) {
  // Di Vercel, x-vercel-forwarded-for / x-real-ip diisi platform (tidak bisa dipalsukan klien).
  const h = req.headers;
  return String(h['x-vercel-forwarded-for'] || h['x-real-ip'] || h['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'x';
}

function todayOf(req) {
  const h = req.headers['x-today'];
  const s = new Date(), lo = s.getTime() - 36 * 3600 * 1000, hi = s.getTime() + 36 * 3600 * 1000;
  if (typeof h === 'string' && okBirthLike(h)) {
    const t = new Date(h + 'T12:00:00Z').getTime();
    if (t >= lo && t <= hi) return h;
  }
  return dayStr(s);
}
const okBirthLike = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z'));

// ---------- pemulihan sandi (kode pemulihan, tanpa email) ----------
const REC_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const recNorm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
async function issueRecovery(userId) {
  const raw = Array.from({ length: 12 }, () => REC_CHARS[randomInt(REC_CHARS.length)]).join('');
  const { salt, hash } = await hashPw(raw);
  await q('update users set rec_hash=$2, rec_salt=$3 where id=$1', [userId, hash, salt]);
  return raw.replace(/(.{4})(?=.)/g, '$1-');
}

const DUMMY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

// ---------- penangan ----------
const routes = [];
const route = (method, re, fn) => routes.push([method, re, fn]);

route('POST', /^\/register$/, async (c) => {
  await hit(`reg:${c.ip}`, 5, 3600);
  const b = c.body;
  const name = String(b.name ?? '').trim(), username = String(b.username ?? '').trim().toLowerCase(), pw = String(b.password ?? '').trim(), birth = String(b.birth ?? '').trim();
  if (!name || name.length > 40) throw new ApiErr('bad_name');
  if (!UN.test(username)) throw new ApiErr('bad_username');
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new ApiErr('bad_password');
  if (!okBirth(birth)) throw new ApiErr('bad_age');
  if (ageOf(birth) < MIN_AGE) throw new ApiErr('too_young');
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!okEmail(email)) throw new ApiErr('bad_email');
  if (await one('select 1 x from users where lower(email)=$1 union select 1 x from google_accounts where lower(email)=$1 limit 1', [email])) throw new ApiErr('email_taken', 409);
  const { salt, hash } = await hashPw(pw);
  let u;
  try {
    u = await one(`insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [username, name, birth, hash, salt, now(), c.body.slot ? String(c.body.slot).slice(0, 10) : null, email]);
  } catch (e) {
    if (e.code === '23505') throw new ApiErr('username_taken', 409);
    throw e;
  }
  const code = await issueRecovery(u.id);
  return { token: await newSession(u.id, c.req), user: await uv(u, u, c.today), recovery: code };
});

route('POST', /^\/login$/, async (c) => {
  const username = String(c.body.username ?? '').trim().toLowerCase();
  await hit(`login:${c.ip}`, 20, 600);
  await hit(`loginu:${username}`, 8, 600);
  const u = await one('select * from users where username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1) order by (username=$1) desc, (lower(email)=$1) desc limit 1', [username]);
  const okPw = u ? await checkPw(String(c.body.password ?? '').trim(), u.pass_salt, u.pass_hash) : (await checkPw(String(c.body.password ?? '').trim(), DUMMY.salt, DUMMY.hash), false); // waktu sama walau akun tidak ada
  if (!u || !okPw) throw new ApiErr('bad_credentials', 401);
  if (u.status !== 'active') throw new ApiErr('banned', 403);
  return { token: await newSession(u.id, c.req), user: await uv(u, u, c.today) };
});

// ---------- lupa kata sandi: kode 6 angka lewat email (Resend) ----------
route('POST', /^\/password\/forgot$/, async (c) => {
  const id = String(c.body.id ?? '').trim().toLowerCase().replace(/^@/, '');
  if (!id || id.length > 120) throw new ApiErr('bad_request');
  await hit(`pwf:${c.ip}`, 10, 3600);
  await hit(`pwfu:${id}`, 5, 3600);
  const u = await one('select id, coalesce(nullif(email, \'\'), (select email from google_accounts g where g.user_id=users.id limit 1)) as email, name from users where status=\'active\' and (username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1)) order by (username=$1) desc, (lower(email)=$1) desc limit 1', [id]);
  if (u && u.email && okEmail(u.email)) {
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    await q('insert into pw_reset(user_id, code_hash, expires, tries) values ($1,$2,$3,0) on conflict (user_id) do update set code_hash=$2, expires=$3, tries=0', [u.id, sha(code + ':' + u.id), now() + 10 * 60 * 1000]);
    try { await sendMail({ to: u.email, subject: `Kode pemulihan Hulhup: ${code}`, text: `Halo ${u.name},\n\nKode untuk mengatur ulang kata sandi Hulhup kamu: ${code}\nBerlaku 10 menit dan hanya bisa dipakai sekali. Jika bukan kamu yang meminta, abaikan email ini.\n\nPENTING: kata sandi Hulhup bukan kata sandi email kamu.` }); }
    catch (e) { console.error('mail_fail', e.message); throw new ApiErr('mail_failed', 502); }
  }
  return { ok: true }; // selalu ok agar akun tidak bisa ditebak
});
route('POST', /^\/password\/reset$/, async (c) => {
  const id = String(c.body.id ?? '').trim().toLowerCase().replace(/^@/, '');
  const code = String(c.body.code ?? '').trim();
  const pw = String(c.body.new ?? '').trim();
  await hit(`pwr:${c.ip}`, 20, 3600);
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new ApiErr('bad_password');
  const u = await one('select id from users where status=\'active\' and (username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1)) order by (username=$1) desc, (lower(email)=$1) desc limit 1', [id]);
  const r = u ? await one('select * from pw_reset where user_id=$1', [u.id]) : null;
  if (!r || Number(r.expires) < now() || r.tries >= 5) throw new ApiErr('bad_code', 400);
  if (sha(code + ':' + u.id) !== r.code_hash) { await q('update pw_reset set tries=tries+1 where user_id=$1', [u.id]); throw new ApiErr('bad_code', 400); }
  const { salt, hash } = await hashPw(pw);
  await tx(async (t) => {
    await t.query('update users set pass_hash=$2, pass_salt=$3 where id=$1', [u.id, hash, salt]);
    await t.query('delete from sessions where user_id=$1', [u.id]);
    await t.query('delete from pw_reset where user_id=$1', [u.id]);
  });
  return { ok: true };
});

// ---------- masuk dengan Google ----------
async function gUser(tok) {
  try { return await verifyGoogle(tok); } catch { throw new ApiErr('bad_google', 401); }
}
const gInfo = async (uid) => { const r = await one('select email, signup from google_accounts where user_id=$1', [uid]); return r ? { email: r.email, signup: r.signup } : null; };

// Serah-terima login Google dari tab browser ke aplikasi Android: kode sekali pakai (2 menit) yang hanya bisa diambil pemegang `state`.
route('POST', /^\/auth\/google\/handoff$/, async (c) => {
  await hit(`glh:${c.ip}`, 20, 600);
  const state = String(c.body.state ?? ''); if (!/^[A-Za-z0-9_-]{20,80}$/.test(state)) throw new ApiErr('bad_request', 400);
  await gUser(c.body.token);
  await q(`delete from kv where k like 'gh:%' and (v::json->>'e')::bigint < $1`, [Date.now()]);
  const code = randomBytes(18).toString('base64url');
  await PL.kvSet(`gh:${code}`, JSON.stringify({ t: c.body.token, s: state, e: Date.now() + 120000 }));
  return { code };
});
route('POST', /^\/auth\/google\/claim$/, async (c) => {
  await hit(`glc:${c.ip}`, 30, 600);
  const k = `gh:${String(c.body.code ?? '')}`; const raw = await PL.kvGet(k, ''); if (!raw) throw new ApiErr('not_found', 404);
  await q('delete from kv where k=$1', [k]);
  let o; try { o = JSON.parse(raw); } catch { throw new ApiErr('not_found', 404); }
  if (o.e < Date.now() || o.s !== String(c.body.state ?? '')) throw new ApiErr('not_found', 404);
  return { token: o.t };
});

route('POST', /^\/auth\/google$/, async (c) => {
  await hit(`gl:${c.ip}`, 30, 600);
  const g = await gUser(c.body.token);
  const ex = await one('select u.* from google_accounts ga join users u on u.id=ga.user_id where ga.sub=$1', [g.sub]);
  if (ex) {
    if (ex.status !== 'active') throw new ApiErr('banned', 403);
    return { token: await newSession(ex.id, c.req), user: await uv(ex, ex, c.today) };
  }
  const b = c.body;
  if (b.username === undefined) return { need_signup: true, email: g.email, name: g.name }; // akun Google belum terhubung: minta username
  await hit(`reg:${c.ip}`, 5, 3600);
  const name = String(b.name ?? g.name ?? '').trim(), username = String(b.username ?? '').trim().toLowerCase(), birth = String(b.birth ?? '').trim();
  if (!name || name.length > 40) throw new ApiErr('bad_name');
  if (!UN.test(username)) throw new ApiErr('bad_username');
  if (!okBirth(birth)) throw new ApiErr('bad_age');
  if (ageOf(birth) < MIN_AGE) throw new ApiErr('too_young');
  const { salt, hash } = await hashPw(token()); // kata sandi acak: akun ini masuk lewat Google
  let u;
  try {
    u = await tx(async (t) => {
      const r = (await t.query(`insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, [username, name, birth, hash, salt, now(), b.slot ? String(b.slot).slice(0, 10) : null, g.email])).rows[0];
      await t.query('insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,true,$4)', [g.sub, r.id, g.email, now()]);
      return r;
    });
  } catch (e) {
    if (e.code === '23505') throw new ApiErr('username_taken', 409);
    throw e;
  }
  return { token: await newSession(u.id, c.req), user: await uv(u, u, c.today), recovery: await issueRecovery(u.id) };
});

route('GET', /^\/me\/google$/, async (c) => { const u = c.need(); const i = await gInfo(u.id); return { linked: !!i, email: i?.email || null, signup: !!i?.signup }; });

route('POST', /^\/me\/google$/, async (c) => {
  const u = c.need();
  await hit(`glk:${u.id}`, 10, 600);
  const g = await gUser(c.body.token);
  const o = await one('select user_id from google_accounts where sub=$1', [g.sub]);
  if (o && Number(o.user_id) !== Number(u.id)) throw new ApiErr('google_taken', 409);
  if (await gInfo(u.id) && !o) throw new ApiErr('google_already', 409);
  if (!o) await q('insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,false,$4)', [g.sub, u.id, g.email, now()]);
  return { linked: true, email: g.email, signup: false };
});

route('DELETE', /^\/me\/google$/, async (c) => {
  const u = c.need();
  const i = await gInfo(u.id);
  if (!i) return { linked: false };
  if (i.signup) throw new ApiErr('need_password', 400); // akun dibuat lewat Google: belum punya kata sandi sendiri
  await q('delete from google_accounts where user_id=$1', [u.id]);
  return { linked: false };
});

route('POST', /^\/recover$/, async (c) => {
  const username = String(c.body.username ?? '').trim().toLowerCase();
  await hit(`rec:${c.ip}`, 10, 3600);
  await hit(`recu:${username}`, 5, 3600);
  const pw = String(c.body.password ?? '').trim();
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new ApiErr('bad_password');
  const u = await one('select * from users where username=$1', [username]);
  const code = recNorm(c.body.code);
  const okRec = u && u.rec_hash && code.length === 12 ? await checkPw(code, u.rec_salt, u.rec_hash) : (await checkPw(code || 'x', DUMMY.salt, DUMMY.hash), false); // waktu sama walau akun/kode tidak ada
  if (!u || !okRec) throw new ApiErr('bad_recovery', 401);
  if (u.status !== 'active') throw new ApiErr('banned', 403);
  const { salt, hash } = await hashPw(pw);
  await tx(async (t) => {
    await t.query('update users set pass_hash=$2, pass_salt=$3 where id=$1', [u.id, hash, salt]);
    await t.query('delete from sessions where user_id=$1', [u.id]);
  });
  return { ok: true, recovery: await issueRecovery(u.id) }; // kode lama hangus, kode baru diberikan
});

route('POST', /^\/me\/recovery$/, async (c) => {
  const u = c.need();
  await hit(`recg:${u.id}`, 5, 3600);
  if (!(await checkPw(String(c.body.password ?? '').trim(), u.pass_salt, u.pass_hash))) throw new ApiErr('bad_credentials', 401);
  return { recovery: await issueRecovery(u.id) };
});

route('POST', /^\/logout$/, async (c) => {
  const h = c.req.headers.authorization || '';
  if (h.startsWith('Bearer ')) await q('delete from sessions where token_hash=$1', [sha(h.slice(7))]);
  return { ok: true };
});

route('GET', /^\/preview$/, async (c) => {
  const u = c.need();
  await hit(`prev:${u.id}`, 120, 60);
  const url = String(c.query.url || '').slice(0, 2000);
  if (!/^https?:\/\//i.test(url)) throw new ApiErr('bad_url');
  return { preview: await preview(url) };
});

route('GET', /^\/img$/, async (c) => {
  await hit(`img:${c.ip}`, 600, 60);
  const u = imgUrlOf(c.query.u, c.query.s);
  if (!u) throw new ApiErr('not_found', 404);
  try {
    const r = await fetchImage(u);
    return { binary: r.buf, mime: r.mime, cache: 'public, max-age=86400, s-maxage=604800, immutable' };
  } catch { throw new ApiErr('not_found', 404); }
});

route('GET', /^\/stats$/, async (c) => ({ taps: c.me ? Number(c.me.taps) : 0, tapf: c.me ? (c.me.tapf || {}) : {} }));

async function addTap(uid, f) {
  const r = await one(`update users set taps=taps+1, tapf=jsonb_set(tapf, array[$2::text], to_jsonb(coalesce((tapf->>$2::text)::int,0)+1), true) where id=$1 returning tapf`, [uid, f]);
  return Number(r.tapf[f]);
}

route('GET', /^\/random$/, async (c) => {
  await hit(`rnd:${c.me ? 'u' + c.me.id : c.ip}`, 120, 60);
  const f = filterOf(c.query.f);
  const vid = c.me ? c.me.id : 0, last = Number(c.query.last) || 0;
  const base = `from audios a join users u on u.id=a.owner where not a.hidden and not a.pending and a.in_rand and u.status='active' and (${audCond(f)} or (a.owner=$1 and ${HAS('public')} and '${f}'='public'))`;
  // Acak sungguhan tapi tidak "itu-itu saja": hindari post yang baru saja tampil (sampai ~60% isi kolam), lalu pilih seragam dari sisanya.
  const total = (await one(`select count(*)::int n ${base} and ($2=$2)`, [vid, last])).n;
  const seen = [...new Set([last, ...String(c.query.seen ?? '').split(',').map(Number)].filter((x) => Number.isInteger(x) && x > 0))].slice(0, 80);
  let avoid = seen.slice(0, Math.max(1, Math.floor(total * 0.6)));
  let n = (await one(`select count(*)::int n ${base} and a.id <> all($2::bigint[])`, [vid, avoid])).n;
  if (n === 0) { avoid = seen.slice(0, 1); n = (await one(`select count(*)::int n ${base} and a.id <> all($2::bigint[])`, [vid, avoid])).n; }
  const excl = true;
  if (n === 0) { avoid = []; n = total; }
  let taps = c.me ? Number((c.me.tapf || {})[f] || 0) : 0;
  if (n === 0) return { taps, audio: null }; // belum ada audio: angka tidak bertambah
  const off = randomInt(n); // acak sungguhan (CSPRNG), peluang sama
  const row = await one(`select a.id ${base} and a.id <> all($2::bigint[]) order by a.id offset ${off} limit 1`, [vid, avoid]);
  const a = await one(`${AUD_SQL} where a.id=$2`, [vid, row.id]);
  if (c.me && c.query.peek !== '1') taps = await addTap(c.me.id, f);
  return { taps, audio: (await addTo([av(a)], c.me))[0] };
});

// Hitung satu ketukan Acak untuk audio yang sudah diambil lebih dulu (peek=1), agar angka ketukan tetap tepat.
route('POST', /^\/taps$/, async (c) => {
  c.need(); await hit(`tap:${c.me.id}`, 120, 60);
  const f = filterOf(c.body && c.body.f);
  return { taps: await addTap(c.me.id, f) };
});

route('GET', /^\/search$/, async (c) => {
  await hit(`srch:${c.me ? 'u' + c.me.id : c.ip}`, 60, 60);
  const s = String(c.query.q ?? '').trim().toLowerCase().slice(0, 50);
  if (!s || !s.replace(/[@#\s]/g, '')) return { users: [], audios: [] };
  if (c.me && s.length >= 2) { // ingat pencarian terakhir (dipakai peringkat Hups); simpan 20 terakhir saja
    q('insert into search_log(user_id, sq, created) values ($1,$2,$3)', [c.me.id, s, now()]).then(() => q('delete from search_log where user_id=$1 and id not in (select id from search_log where user_id=$1 order by id desc limit 20)', [c.me.id])).catch(() => {});
  }
  const esc = (x) => x.replace(/[\\%_]/g, (m) => '\\' + m);
  const terms = [...new Set(s.replace(/^[@#]/, '').split(/\s+/).map((x) => x.replace(/^[@#]/, '')).filter(Boolean))].slice(0, 5);
  const users = [];
  {
    const where = terms.map((_, i) => `(lower(username) like $${i + 1} or lower(name) like $${i + 1} or lower(bio) like $${i + 1})`).join(' and ');
    users.push(...await many(`select * from users where status='active' and ${where} order by (lower(username) like $${terms.length + 1}) desc, username limit 30`, [...terms.map((x) => '%' + esc(x) + '%'), esc(terms[0]) + '%']));
  }
  if (c.query.m === '1' && !(c.me && await PH.accessOf(c.me.id))) { for (let i = users.length - 1; i >= 0; i--) if (users[i].username === PH.PH_USER) users.splice(i, 1); }
  const vid = c.me ? Number(c.me.id) : 0;
  const pc = terms.map((_, i) => `(lower(a.descr) like $${i + 2} or lower(coalesce(a.body,'')) like $${i + 2} or lower(u.username) like $${i + 2} or lower(u.name) like $${i + 2} or lower(a.mentions) like $${i + 2} or exists(select 1 from comments cm where cm.post_id=a.id and not cm.pending and lower(cm.body) like $${i + 2}))`).join(' and ');
  const rows = await many(`${AUD_SQL} where not a.hidden and not a.pending and u.status='active' and not (coalesce(a.unlock_at,0) > ${now()} and a.lock_parts like '%text%') and ${pc} order by a.id desc limit 120`, [vid, ...terms.map((x) => '%' + esc(x) + '%')]);
  const audios = [];
  for (const a of rows) {
    if (await canOpen({ id: a.id, owner: a.owner, rand: a.rand, hidden: false, pending: false, ostatus: 'active', pvis: a.opvis }, vid)) audios.push(av(a));
    if (audios.length >= 40) break;
  }
  return { users: users.map(mini), audios };
});

async function unreadCounts(id) {
  const r = await one(`select count(*)::int u, count(*) filter (where type in ('like','follow','rel_req','rel_ok','comment','reply','mention','sent'))::int s from notifs where to_user=$1 and not seen`, [id]);
  return { unread: r.u, unread_social: r.s };
}

route('GET', /^\/me$/, async (c) => ({ user: await uv(c.need(), c.me, c.today), ...(await unreadCounts(c.me.id)) }));

route('PATCH', /^\/me\/settings$/, async (c) => {
  const u = c.need();
  const pv = c.body.pvis === undefined ? u.pvis : parseAud(c.body.pvis, true), rv = c.body.rvis === undefined ? (u.rvis || 'public') : parseAud(c.body.rvis, true);
  if (!pv || !rv) throw new ApiErr('bad_file');
  await ownLabels(u.id, pv + ',' + rv);
  const r = await one('update users set pvis=$2, rvis=$3 where id=$1 returning *', [u.id, pv, rv]);
  return { user: await uv(r, r, c.today) };
});

route('POST', /^\/me\/checkin$/, async (c) => {
  const u = c.need(), today = c.today;
  let isNew = false, streak = u.streak, days = u.days, last = u.last_day;
  if (last !== today) {
    isNew = true;
    const y = dayStr(new Date(new Date(today + 'T00:00:00Z').getTime() - 86400000));
    let missed = 0;
    if (last && last === y) streak = u.streak + 1;
    else { if (last) missed = Math.max(0, Math.round((new Date(today) - new Date(last)) / 86400000) - 1); streak = 1; }
    days = u.days + 1;
    await tx(async (t) => {
      await t.query('update users set streak=$2, days=$3, last_day=$4 where id=$1', [u.id, streak, days, today]);
      await t.query('insert into logins(user_id, day) values ($1,$2) on conflict do nothing', [u.id, today]);
      if (missed > 0) await t.query(`insert into notifs(to_user, type, n, created) values ($1,'missed',$2,$3)`, [u.id, missed, now()]);
      await t.query(`insert into notifs(to_user, type, n, created) values ($1,'streak',$2,$3)`, [u.id, streak, now()]);
    });
  }
  return { streak: streakOf({ last_day: today, streak }, today), days, new: isNew };
});

route('GET', /^\/me\/log$/, async (c) => {
  const u = c.need();
  const d = await many('select day from logins where user_id=$1 order by day desc limit 800', [u.id]);
  return { days: d.map((r) => r.day).sort(), streak: streakOf(u, c.today), total: u.days };
});

route('POST', /^\/me\/reminders$/, async (c) => {
  const u = c.need();
  if (c.body.test === true) {
    await hit(`rtest:${u.id}`, 10, 3600);
    await q(`insert into notifs(to_user, type, n, created) values ($1,'tired',0,$2)`, [u.id, now()]);
    return { ok: true, added: true };
  }
  const slot = String(c.body.slot ?? '').slice(0, 10), slotMs = Number(c.body.slot_ms) || 0;
  const valid = okBirthLike(slot) && slotMs <= now() && slotMs > now() - 48 * 3600 * 1000;
  if (!valid) return { ok: true, added: false };
  const fresh = u.rem && u.rem !== slot && c.body.on !== false;
  if (fresh) await q(`insert into notifs(to_user, type, n, created) values ($1,'tired',0,$2)`, [u.id, slotMs]);
  await q('update users set rem=$2 where id=$1', [u.id, slot]);
  return { ok: true, added: !!fresh };
});

route('DELETE', /^\/me\/followers\/([a-z0-9_]+)$/, async (c, m) => {
  const u = c.need();
  const f = await one('select id from users where username=$1', [m[1]]);
  if (!f) throw new ApiErr('not_found', 404);
  await tx(async (t) => {
    const d = await t.query('delete from follows where src=$1 and dst=$2', [f.id, u.id]);
    if (d.rowCount) {
      await t.query('update users set followers=greatest(0, followers-1) where id=$1', [u.id]);
      await t.query('update users set following=greatest(0, following-1) where id=$1', [f.id]);
    }
    await t.query(`delete from notifs where type='follow' and actor=$1 and to_user=$2`, [f.id, u.id]);
  });
  return { followers: (await one('select followers from users where id=$1', [u.id])).followers };
});

route('PATCH', /^\/me$/, async (c) => {
  const u = c.need(), b = c.body;
  const name = 'name' in b ? String(b.name).trim() : u.name, bio = 'bio' in b ? String(b.bio).trim() : u.bio;
  const nu = 'username' in b ? String(b.username).trim().toLowerCase() : u.username, birth = 'birth' in b ? String(b.birth).trim() : u.birth;
  if (!name || name.length > 40) throw new ApiErr('bad_name');
  if (bio.length > 150) throw new ApiErr('bad_bio');
  if (!UN.test(nu)) throw new ApiErr('bad_username');
  if (!okBirth(birth)) throw new ApiErr('bad_age');
  if (birth !== u.birth && ageOf(birth) < MIN_AGE) throw new ApiErr('too_young');
  const email = 'email' in b ? String(b.email ?? '').trim().toLowerCase() : (u.email || '');
  if (email && !okEmail(email)) throw new ApiErr('bad_email');
  if (email && email !== (u.email || '') && await one('select 1 x from users where lower(email)=$1 and id<>$2 limit 1', [email, u.id])) throw new ApiErr('email_taken', 409);
  let r;
  try { r = await one('update users set name=$2, bio=$3, username=$4, birth=$5, email=$6 where id=$1 returning *', [u.id, name, bio, nu, birth, email || null]); }
  catch (e) { if (e.code === '23505') throw new ApiErr('username_taken', 409); throw e; }
  return { user: await uv(r, r, c.today) };
});

route('POST', /^\/me\/password$/, async (c) => {
  const u = c.need();
  await hit(`pw:${u.id}`, 8, 600);
  if (!(await checkPw(String(c.body.old ?? '').trim(), u.pass_salt, u.pass_hash))) throw new ApiErr('bad_credentials', 401);
  const pw = String(c.body.new ?? '').trim();
  if (pw.length < 6 || pw.length > 100 || /\s/.test(pw)) throw new ApiErr('bad_password');
  const { salt, hash } = await hashPw(pw);
  const cur = sha((c.req.headers.authorization || '').slice(7));
  await tx(async (t) => {
    await t.query('update users set pass_hash=$2, pass_salt=$3 where id=$1', [u.id, hash, salt]);
    await t.query('delete from sessions where user_id=$1 and token_hash<>$2', [u.id, cur]); // sesi lain hangus
  });
  return { ok: true };
});

route('POST', /^\/me\/logout-others$/, async (c) => {
  const u = c.need();
  const cur = sha((c.req.headers.authorization || '').slice(7));
  const d = await q('delete from sessions where user_id=$1 and token_hash<>$2', [u.id, cur]);
  return { ok: true, closed: d.rowCount };
});

route('GET', /^\/me\/sessions$/, async (c) => {
  const u = c.need();
  const cur = sha((c.req.headers.authorization || '').slice(7));
  const rows = await many('select token_hash, device, created, last_seen from sessions where user_id=$1 and expires>$2 order by last_seen desc limit 50', [u.id, now()]);
  return { items: rows.map((r) => ({ id: r.token_hash.slice(0, 16), device: r.device || 'Perangkat', created: Number(r.created), last_seen: Number(r.last_seen) || Number(r.created), current: r.token_hash === cur })) };
});

route('DELETE', /^\/me\/sessions\/([0-9a-f]{16})$/, async (c, m) => {
  const u = c.need();
  const cur = sha((c.req.headers.authorization || '').slice(7));
  const d = await q('delete from sessions where user_id=$1 and left(token_hash,16)=$2 and token_hash<>$3', [u.id, m[1], cur]);
  if (!d.rowCount) throw new ApiErr('not_found', 404);
  return { ok: true };
});

// ---------- notifikasi dorong ----------
route('POST', /^\/me\/push$/, async (c) => {
  const u = c.need();
  await hit(`push:${u.id}`, 30, 600);
  const t = String(c.body.token || '').slice(0, 400);
  if (!/^[\w:\-]{20,400}$/.test(t)) throw new ApiErr('bad_request');
  if (c.body.on === false) { await q('delete from push_tokens where token=$1 and user_id=$2', [t, u.id]); return { ok: true }; }
  await q(`insert into push_tokens(token, user_id, lang, created, remind) values ($1,$2,$3,$4,$5) on conflict (token) do update set user_id=$2, lang=$3, remind=$5`, [t, u.id, c.body.lang === 'en' ? 'en' : 'id', now(), c.body.remind !== false]);
  return { ok: true };
});

// ---------- laporan ----------
const REASONS = ['abuse', 'sexual', 'violence', 'spam', 'impersonate', 'other'];
route('POST', /^\/reports$/, async (c) => {
  const u = c.need();
  await hit(`rep:${u.id}`, 20, 3600);
  const reason = REASONS.includes(c.body.reason) ? c.body.reason : 'other';
  const note = String(c.body.note ?? '').trim().slice(0, 300);
  const aid = Number(c.body.audio) || null, cid = Number(c.body.comment) || null;
  let tu = null, ta = null, tc = null;
  if (cid) {
    const cm = await one('select id, owner, post_id from comments where id=$1', [cid]);
    if (!cm) throw new ApiErr('not_found', 404);
    if (Number(cm.owner) === Number(u.id)) throw new ApiErr('forbidden', 403);
    tc = cm.id; ta = cm.post_id; tu = cm.owner;
  } else if (aid) {
    const a = await one('select id, owner from audios where id=$1', [aid]);
    if (!a) throw new ApiErr('not_found', 404);
    if (Number(a.owner) === Number(u.id)) throw new ApiErr('forbidden', 403);
    ta = a.id; tu = a.owner;
  } else {
    const o = await one('select id from users where username=$1', [String(c.body.user ?? '').toLowerCase()]);
    if (!o) throw new ApiErr('not_found', 404);
    if (Number(o.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
    tu = o.id;
  }
  const dup = await one(`select 1 from reports where reporter=$1 and target_user=$2 and target_audio is not distinct from $3 and target_comment is not distinct from $4 and status='open'`, [u.id, tu, ta, tc]);
  if (!dup) {
    await q('insert into reports(reporter, target_user, target_audio, target_comment, reason, created) values ($1,$2,$3,$4,$5,$6)', [u.id, tu, ta, tc, (reason + (note ? ': ' + note : '')).slice(0, 320), now()]);
  }
  return { ok: true };
});

route('DELETE', /^\/me$/, async (c) => {
  const u = c.need();
  const bl = await blobsOf('a.owner=$1', 'c.owner=$1 or c.post_id in (select id from audios where owner=$1)', [u.id]);
  await q('delete from users where id=$1', [u.id]); // semua data terkait ikut terhapus (CASCADE)
  await Promise.all(bl.map((b) => delAudio(b.store, b.key)));
  return { ok: true };
});

route('GET', /^\/me\/liked$/, async (c) => {
  const u = c.need();
  const rows = await many(`${AUD_SQL} where not a.hidden and not a.pending and exists(select 1 from likes l where l.audio_id=a.id and l.user_id=$1) order by a.id desc limit 200`, [u.id]);
  return { audios: await addTo(rows.map(av), c.me) };
});

route('GET', /^\/notifications$/, async (c) => {
  const u = c.need();
  const rows = await many(
    `select n.id, n.type, n.created, n.seen, n.n, n.extra, n.actor, n.audio, n.cmt, a.username, a.name, a.av_ver, au.descr from notifs n
     left join users a on a.id=n.actor left join audios au on au.id=n.audio where n.to_user=$1 order by n.created desc, n.id desc limit 60`, [u.id]);
  const t0 = now(); const live = (r) => { if (r.type !== 'admin') return true; try { const e = JSON.parse(r.extra || '{}').exp; return !e || e > t0; } catch { return true; } };
  const items = rows.filter((r) => live(r) && (r.actor === null || r.username)).map((r) => (r.actor === null
    ? { id: Number(r.id), type: r.type, created: Number(r.created), seen: r.seen, n: r.n, username: '', name: 'Hulhup', avatar: null, desc: '', extra: r.type === 'admin' ? r.extra : undefined }
    : { id: Number(r.id), type: r.type, created: Number(r.created), seen: r.seen, username: r.username, name: r.name, avatar: r.av_ver > 0 ? `/users/${r.username}/avatar?v=${r.av_ver}` : null, desc: r.descr ?? '', extra: r.extra, post: r.audio ? Number(r.audio) : 0, comment: r.cmt ? Number(r.cmt) : 0 }));
  await q('update notifs set seen=true where to_user=$1 and not seen', [u.id]);
  return { items };
});

// Admin kirim notifikasi ke akun tertentu atau semua: teks dan/atau media (tautan foto/video).
route('POST', /^\/admin\/notify\/media$/, async (c) => {
  needAdmin(c);
  const raw = await readBody(c.req, 4 * 1024 * 1024 + 1);
  const im = imageMime(raw), vm = im ? null : videoMime(raw);
  if (!raw.length || raw.length > 4 * 1024 * 1024 || !(im || vm)) throw new ApiErr('bad_file');
  const key = await putAudio('mongo', raw, im || vm);
  const ext = im ? ({ 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[im] || 'jpg') : 'mp4';
  return { url: `https://${c.req.headers.host}/pub/nm/${key}.${ext}`, mime: im || vm };
});
route('GET', /^\/pub\/nm\/([\w-]+)\.(?:jpg|png|webp|gif|mp4)$/, async (c, m) => {
  let b; try { b = await getAudio('mongo', m[1]); } catch { b = null; }
  if (!b) throw new ApiErr('not_found', 404);
  const mime = imageMime(b) || videoMime(b) || 'application/octet-stream';
  return { binary: b, mime, cache: 'public, max-age=86400' };
});

route('GET', /^\/admin\/notify$/, async (c) => {
  needAdmin(c);
  const rows = await many("select extra, count(*)::int n, min(created) created from notifs where type='admin' group by extra order by min(created) desc limit 50");
  const items = []; for (const r of rows) { try { const j = JSON.parse(r.extra); if (j.batch) items.push({ batch: j.batch, text: j.text || '', media: j.media || [], exp: j.exp || 0, n: r.n, created: Number(r.created) }); } catch {} }
  return { items };
});
route('DELETE', /^\/admin\/notify\/([0-9a-f]{12})$/, async (c, m) => {
  needAdmin(c);
  const r = await q("delete from notifs where type='admin' and extra like $1", ['%"batch":"' + m[1] + '"%']);
  return { ok: true, n: r.rowCount };
});
route('POST', /^\/admin\/notify$/, async (c) => {
  needAdmin(c);
  const text = okText(c.body.text).slice(0, 600), media = okMedia(c.body.media);
  if (!text && !media.length) throw new ApiErr('empty');
  const all = c.body.to === 'all';
  const names = all ? [] : (Array.isArray(c.body.to) ? c.body.to : []).map((s) => String(s).trim().toLowerCase().replace(/^@/, '')).filter(Boolean).slice(0, 500);
  if (!all && !names.length) throw new ApiErr('need_accounts');
  const us = all ? await many("select id from users where status='active'") : await many("select id from users where username = any($1) and status='active'", [names]);
  const days = Number(c.body.days) > 0 ? Math.min(365, Number(c.body.days)) : 0;
  const t = now();
  const extra = JSON.stringify({ text, media, batch: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), exp: days ? t + days * 86400e3 : 0 });
  for (const x of us) await q("insert into notifs(to_user, type, actor, extra, created) values ($1,'admin',null,$2,$3)", [x.id, extra, t]);
  if (us.length <= 2000) for (const x of us) pushLater(Number(x.id), 'admin', 0, text || 'Pesan dari Hulhup');
  return { ok: true, sent: us.length };
});

route('POST', /^\/notifications\/delete$/, async (c) => {
  const u = c.need();
  if (c.body.all === true) return { ok: true, n: (await q('delete from notifs where to_user=$1', [u.id])).rowCount };
  const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 200);
  if (!ids.length) return { ok: true, n: 0 };
  return { ok: true, n: (await q('delete from notifs where to_user=$1 and id = any($2)', [u.id, ids])).rowCount };
});

// Edit post: hanya pemilik, hanya 10 menit pertama setelah diposting (teks, waktu hapus, waktu gembok).
const EDIT_WINDOW = 10 * 60 * 1000;
route('PATCH', /^\/audios\/(\d+)$/, async (c, m) => {
  const u = c.need(); await hit(`edit:${u.id}`, 40, 3600);
  const a = await one('select id, created, body_key, body, n_audio, media, kind, store, expires_at, unlock_at, unlock_done, lock_parts, rand, in_rand, in_hups, pprof, bgm from audios where id=$1 and owner=$2', [m[1], u.id]);
  if (!a) throw new ApiErr('not_found', 404);
  if (now() - Number(a.created) > EDIT_WINDOW) throw new ApiErr('edit_closed', 403);
  const b = c.body, t0 = now();
  // teks
  let text = null, put = null;
  const curText = b.text === undefined ? null : okText(b.text);
  if (curText !== null) { if (curText.length > MAX_POST_TEXT) throw new ApiErr('too_long', 413); text = curText; await needddouqTag(u, text); }
  // tautan media
  const media = b.media === undefined ? (Array.isArray(a.media) ? a.media : []) : okMedia(b.media);
  // jajak
  const oldPoll = await one('select 1 x from polls where post_id=$1', [a.id]);
  let poll = undefined; // undefined = biarkan
  if (b.poll !== undefined) {
    poll = b.poll === null ? null : okPoll(b.poll);
    if (oldPoll && await one('select 1 x from poll_votes where post_id=$1 limit 1', [a.id])) throw new ApiErr('poll_has_votes', 409);
  }
  // berkas (audio / foto / video)
  const file = b.file === 'remove' || b.file === 'replace' ? b.file : 'keep';
  const mk = file === 'replace' && (b.media_kind === 'image' || b.media_kind === 'video') ? b.media_kind : null;
  const newAudio = file === 'replace' && !mk;
  let nAudio = file === 'keep' ? Number(a.n_audio) : file === 'remove' ? 0 : 1;
  const hasFile = nAudio > 0;
  const hasPoll = poll === undefined ? !!oldPoll : !!poll;
  const finalText = text !== null ? text : String(a.body ?? '');
  if (!finalText && !hasFile && !media.length && !hasPoll) throw new ApiErr('empty');
  // lokasi tayang
  const inRand = 'in_rand' in b ? b.in_rand === true : a.in_rand, inHups = 'in_hups' in b ? b.in_hups === true : a.in_hups;
  if (!inRand && !inHups) throw new ApiErr('need_where');
  const rnd = b.rand === undefined ? a.rand : (parseAud(b.rand, false, true) ?? 'public');
  await ownLabels(u.id, rnd);
  let to = null;
  if (b.rand !== undefined || b.to !== undefined) {
    if (audList(rnd).includes('accounts')) {
      const names = (Array.isArray(b.to) ? b.to : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 200);
      const us = names.length ? await many('select id from users where username = any($1) and id<>$2 and status=$3', [names, u.id, 'active']) : [];
      to = us.map((r) => r.id);
      if (!to.length) throw new ApiErr('need_accounts');
    } else to = [];
  }
  // waktu hapus & gembok
  let expAt = a.expires_at === null || a.expires_at === undefined ? null : Number(a.expires_at);
  if ('expires_at' in b) {
    if (b.expires_at === null || b.expires_at === 0 || b.expires_at === '') expAt = null;
    else { expAt = Number(b.expires_at); if (!Number.isFinite(expAt) || expAt < t0 + 60000 || expAt > t0 + 315360000000) throw new ApiErr('bad_expiry'); }
  }
  const wasLocked = !!a.unlock_at && !a.unlock_done && String(a.lock_parts || '') !== '';
  let unlockAt = a.unlock_at ? Number(a.unlock_at) : 0, lockParts = String(a.lock_parts || '').split(',').filter(Boolean), unlockDone = !!a.unlock_done;
  if ('unlock_at' in b) {
    if (b.unlock_at === null || b.unlock_at === 0 || b.unlock_at === '') { unlockAt = 0; lockParts = []; unlockDone = false; }
    else {
      unlockAt = Number(b.unlock_at);
      if (!Number.isFinite(unlockAt) || unlockAt < t0 + 30000 || unlockAt > t0 + 315360000000) throw new ApiErr('bad_unlock');
      const has = { text: finalText.length > 0, audio: hasFile && !(mk || (file === 'keep' && (a.kind === 'image' || a.kind === 'video'))), media: media.length > 0 || (hasFile && !!(mk || (file === 'keep' && (a.kind === 'image' || a.kind === 'video')))), poll: hasPoll };
      const want = Array.isArray(b.lock) ? b.lock.map(String) : LOCK_PARTS;
      lockParts = LOCK_PARTS.filter((k) => want.includes(k) && has[k]);
      if (!lockParts.length) throw new ApiErr('need_lock_part');
      unlockDone = false;
    }
  } else if (wasLocked && Array.isArray(b.lock)) {
    lockParts = LOCK_PARTS.filter((k) => b.lock.map(String).includes(k)); if (!lockParts.length) throw new ApiErr('need_lock_part');
  }
  if (expAt && unlockAt && !unlockDone && expAt < unlockAt + 60000) throw new ApiErr('expiry_before_unlock');
  // kuota / slot untuk media baru
  let charge = null;
  if (file !== 'keep' && Number(a.n_audio) > 0 && (a.kind === 'image' || a.kind === 'video')) await PL.refundOnDelete(a.id).catch(() => {});
  if (mk) {
    charge = await PL.chargePlan(u, mk, b.media_secs);
    if (!charge) {
      const sl = await one('select owner, post from media_slot where id=1'); const mine = sl && Number(sl.post) === Number(a.id);
      if (!mine && !(await slotInfo()).open) throw new ApiErr('media_slot_taken', 409);
    }
  }
  if (text !== null) put = await putText(text);
  const dead = file !== 'keep' ? await blobsOf('a.id=$1', 'c.post_id=$1', [a.id]) : [];
  try {
    await tx(async (tq) => {
      if (put) {
        const mentions = [...new Set((text.match(/@([a-z0-9_]{3,20})/g) || []).map((x) => x.slice(1)))].slice(0, 10);
        await tq.query('update audios set descr=$2, body=$3, body_key=$4, body_len=$5, mentions=$6 where id=$1', [a.id, cutPreview(text), put.body, put.key, text.length, mentions.join(',')]);
      }
      await tq.query('update audios set media=$2::jsonb, rand=$3, in_rand=$4, in_hups=$5, pprof=$6, expires_at=$7, unlock_at=$8, lock_parts=$9, unlock_done=$10, edited_at=$11 where id=$1',
        [a.id, JSON.stringify(media), rnd, inRand, inHups, 'pprof' in b ? b.pprof !== false : a.pprof, expAt, unlockAt || null, lockParts.join(','), unlockDone, t0]);
      if (to) { await tq.query('delete from audio_to where audio_id=$1', [a.id]); for (const x of to) await tq.query('insert into audio_to(audio_id, user_id) values ($1,$2)', [a.id, x]); }
      if (file !== 'keep') {
        await tq.query('delete from post_audios where post_id=$1', [a.id]);
        await tq.query(`update audios set store=null, blob_key=null, mime=null, secs=0, kind=$2, n_audio=$3, pending=$4, bgm=$5, ai=false, ai_kind=null, deks=null where id=$1`, [a.id, mk, nAudio, nAudio > 0, newAudio && b.bgm === true]);
        if (charge) await PL.recordUse(tq, Number(a.id), u.id, charge);
        await tq.query('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [a.id]);
      }
      if (poll !== undefined) {
        await tq.query('delete from polls where post_id=$1', [a.id]);
        if (poll) {
          await tq.query('insert into polls(post_id, title, max_pick, show_first, ends_at, allow_change) values ($1,$2,$3,$4,$5,$6)', [a.id, poll.title, poll.max, poll.show_first, poll.ends, poll.allow_change]);
          for (let i = 0; i < poll.opts.length; i++) await tq.query('insert into poll_opts(post_id, pos, label) values ($1,$2,$3)', [a.id, i, poll.opts[i]]);
        }
      }
    });
  } catch (e) { if (put?.key) await delAudio('mongo', put.key).catch(() => {}); throw e; }
  if (put && a.body_key) await delAudio('mongo', a.body_key).catch(() => {});
  await Promise.all(dead.filter((x) => x.key !== a.body_key).map((x) => delAudio(x.store, x.key).catch(() => {})));
  if (mk && !charge) { await q('update media_slot set started=$1, owner=$2, post=$3 where id=1 and (post=$3 or started=0 or $1 - started >= $4)', [t0, u.id, a.id, MEDIA_WINDOW]); }
  return { ok: true, upload: nAudio > 0 && file === 'replace' };
});

route('DELETE', /^\/audios\/(\d+)$/, async (c, m) => {
  const u = c.need();
  const own = await one('select id from audios where id=$1 and owner=$2', [m[1], u.id]);
  if (!own) throw new ApiErr('not_found', 404);
  const bl = await blobsOf('a.id=$1', 'c.post_id=$1', [own.id]);
  await q('delete from audios where id=$1', [own.id]);
  await PL.refundOnDelete(own.id).catch(() => {});
  await q('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [own.id]);
  await Promise.all(bl.map((b) => delAudio(b.store, b.key)));
  return { ok: true };
});

// Menyorot, berkomentar, atau menyimpan berarti sudah melihat: hitung 1 kali per akun (dan jangan pernah ada sorot > dilihat).
async function markViewed(t, postId, userId) {
  const r = await t.query('insert into post_views(post_id, user_id) values ($1,$2) on conflict do nothing', [postId, userId]);
  if (r.rowCount) await t.query('update audios set views=views+1 where id=$1', [postId]);
}

// Putar / lihat: hanya akun masuk, dan tiap akun dihitung 1 kali per post (ulang berapa kali pun tidak menambah).
for (const [kind, table, col] of [['play', 'post_plays', 'plays'], ['view', 'post_views', 'views']]) {
  route('POST', new RegExp(`^\\/audios\\/(\\d+)\\/${kind}$`), async (c, m) => {
    const u = c.need();
    await hit(`${kind}:${u.id}`, 600, 60);
    const a = await one('select id, hidden, bgm, n_audio from audios where id=$1', [m[1]]);
    if (!a || a.hidden) throw new ApiErr('not_found', 404);
    if (kind === 'play' && (a.bgm || !(a.n_audio > 0))) return { plays: 0, views: 0, counted: false }; // teks saja dan backsound tidak punya hitungan putar
    return tx(async (t) => {
      const r = await t.query(`insert into ${table}(post_id, user_id) values ($1,$2) on conflict do nothing`, [a.id, u.id]);
      if (r.rowCount) await t.query(`update audios set ${col}=${col}+1 where id=$1`, [a.id]);
      const x = (await t.query('select plays, views from audios where id=$1', [a.id])).rows[0];
      return { plays: x.plays, views: x.views, counted: r.rowCount > 0 };
    });
  });
}

route('POST', /^\/audios\/(\d+)\/like$/, async (c, m) => {
  const u = c.need();
  await hit(`like:${u.id}`, 120, 60);
  const a = await one(`select a.id, a.owner, a.rand, a.hidden from audios a where a.id=$1`, [m[1]]);
  if (!a || a.hidden) throw new ApiErr('not_found', 404);
  return tx(async (t) => {
    const d = await t.query('delete from likes where user_id=$1 and audio_id=$2', [u.id, a.id]);
    let liked;
    if (d.rowCount) { liked = false; await t.query('update audios set likes=greatest(0, likes-1) where id=$1', [a.id]); }
    else {
      liked = true;
      await t.query('insert into likes(user_id, audio_id) values ($1,$2)', [u.id, a.id]);
      await t.query('update audios set likes=likes+1 where id=$1', [a.id]);
      await markViewed(t, a.id, u.id);
      await notify(t, Number(a.owner), 'like', u.id, Number(a.id));
    }
    return { liked, likes: (await t.query('select likes from audios where id=$1', [a.id])).rows[0].likes };
  });
});

route('POST', /^\/audios$/, async (c) => {
  const u = c.need();
  await hit(`up:${u.id}`, 20, 3600);
  const body = await readBody(c.req, MAX_AUDIO + 1024);
  if (!body.length || body.length > MAX_AUDIO) throw new ApiErr('too_big', 413);
  const mime = audioMime(body);
  if (!mime) throw new ApiErr('bad_file');
  const f = c.query;
  const rnd = parseAud(f.rand, false, true) ?? 'public';
  await ownLabels(u.id, rnd);
  let to = [];
  if (audList(rnd).includes('accounts')) {
    const names = String(f.to ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 200);
    const us = names.length ? await many('select id from users where username = any($1) and id<>$2 and status=$3', [names, u.id, 'active']) : [];
    to = us.map((r) => r.id);
    if (!to.length) throw new ApiErr('need_accounts');
  }
  const secs = Math.min(15, Math.max(1, parseInt(f.secs, 10) || 15));
  const desc = String(f.desc ?? '').trim().slice(0, MAX_POST_TEXT);
  const store = storeFor(secs);
  const dk = deksAudio(body); logDeks(`u${u.id} audio`, dk);
  const key = await putAudio(store, body, mime);
  let newId = 0;
  try {
    newId = await tx(async (t) => {
      const r = await t.query(`insert into audios(owner, descr, secs, store, blob_key, mime, rand, pprof, created, in_rand, in_hups, ai, ai_kind, deks) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,true,$10,$11,$12) returning id`,
        [u.id, desc, secs, store, key, mime, rnd, f.pprof !== '0', now(), dk.ai, dk.kind, brief(dk)]);
      for (const id of to) { await t.query('insert into audio_to(audio_id, user_id) values ($1,$2)', [r.rows[0].id, id]); await notify(t, Number(id), 'sent', u.id, Number(r.rows[0].id)); }
      return Number(r.rows[0].id);
    });
  } catch (e) { await delAudio(store, key); throw e; }
  if (newId) await PH.later(PH.watchPost(newId));
  return { ok: true };
});

route('GET', /^\/audios\/(\d+)\/file$/, async (c, m) => {
  const a = await accessRow(m[1]);
  if (!a || !(await canOpen(a, c.me ? Number(c.me.id) : 0))) throw new ApiErr('not_found', 404);
  if (lockedOf(a).includes(a.kind === 'image' || a.kind === 'video' ? 'media' : 'audio')) throw new ApiErr('locked', 423);
  const i = parseInt(c.query.i, 10) || 0;
  let f = a;
  if (i > 0) {
    f = await one('select store, blob_key, mime from post_audios where post_id=$1 and idx=$2', [a.id, i]);
    if (!f) throw new ApiErr('not_found', 404);
  }
  if (!f.store) throw new ApiErr('not_found', 404);
  const b = await getAudio(f.store, f.blob_key);
  if (!b) throw new ApiErr('not_found', 404);
  return { binary: b, mime: f.mime, cache: 'private, max-age=86400' };
});


/** Akun resmi (ddouq, hulhup, misyi): foto profil dipasang/diperbarui otomatis dari aset tertanam, tanpa label AI. Sekali per instance. */
const OFFICIAL = Object.keys(OFFICIAL_IMG);
let officialDone = null;
function ensureOfficial() {
  officialDone ??= (async () => {
    for (const un of OFFICIAL) {
      const u = await one(`select id, av_ver, av_ai from users where username=$1`, [un]); if (!u) continue;
      const [mime, b64] = OFFICIAL_IMG[un]; const data = Buffer.from(b64, 'base64');
      const cur = await one(`select md5(data) h from photos where user_id=$1 and kind='avatar'`, [u.id]);
      const want = createHash('md5').update(data).digest('hex');
      if (!cur || (cur.h !== want && un !== 'hulhup')) {
        await q(`insert into photos(user_id, kind, mime, data) values ($1,'avatar',$2,$3) on conflict (user_id, kind) do update set mime=$2, data=$3`, [u.id, mime, data]);
        await q(`update users set av_ver=$2, av_ai=false, av_ai_kind='', av_deks=null where id=$1`, [u.id, now()]);
      } else if (u.av_ai) await q(`update users set av_ai=false, av_ai_kind='' where id=$1`, [u.id]);
    }
  })().catch((e) => { officialDone = null; console.error('official sync', e?.message); });
  return officialDone;
}

route('GET', /^\/users\/([a-z0-9_]+)\/(avatar|cover)$/, async (c, m) => {
  let r = await one(`select p.mime, p.data from photos p join users u on u.id=p.user_id where u.username=$1 and p.kind=$2 and u.status='active'`, [m[1], m[2]]);
  if (!r) throw new ApiErr('not_found', 404);
  return { binary: r.data, mime: r.mime, cache: 'public, max-age=31536000, immutable' };
});

route('POST', /^\/me\/(avatar|cover)$/, async (c, m) => {
  const u = c.need();
  await hit(`img:${u.id}`, 20, 3600);
  const raw = await readBody(c.req, MAX_PACK).catch((e) => { throw e.code === 'too_big' ? new ApiErr('too_big_img', 413) : e; });
  if (!raw.length) throw new ApiErr('bad_file');
  const { meta, img: body } = unpack(raw);
  if (!body.length) throw new ApiErr('bad_file');
  if (body.length > MAX_IMG || (!meta && raw.length > MAX_IMG)) throw new ApiErr('too_big_img', 413);
  const mime = imageMime(body);
  if (!mime || mime === 'image/gif') throw new ApiErr('bad_file');
  const col = m[1] === 'avatar' ? 'av_ver' : 'cv_ver';
  let dk = null;
  if (m[1] === 'avatar') { dk = deksImage(meta || body, meta ? body : null); logDeks(`u${u.id} avatar`, dk); } // Deks memeriksa berkas asli (atau sidecar metadata) + foto yang disimpan
  await tx(async (t) => {
    await t.query(`insert into photos(user_id, kind, mime, data) values ($1,$2,$3,$4) on conflict (user_id, kind) do update set mime=excluded.mime, data=excluded.data`, [u.id, m[1], mime, body]);
    if (dk) await t.query('update users set av_ver=$2, av_ai=$3, av_ai_kind=$4, av_deks=$5 where id=$1', [u.id, now(), dk.ai, dk.kind, brief(dk)]);
    else await t.query(`update users set ${col}=$2 where id=$1`, [u.id, now()]);
  });
  return { ok: true };
});

route('DELETE', /^\/me\/(avatar|cover)$/, async (c, m) => {
  const u = c.need();
  const col = m[1] === 'avatar' ? 'av_ver' : 'cv_ver';
  await tx(async (t) => {
    await t.query('delete from photos where user_id=$1 and kind=$2', [u.id, m[1]]);
    await t.query(`update users set ${col}=0${m[1] === 'avatar' ? ", av_ai=false, av_ai_kind='', av_deks=null" : ''} where id=$1`, [u.id]);
  });
  const r = await one('select * from users where id=$1', [u.id]);
  return { user: await uv(r, r, c.today) };
});

// ---------- hubungan ----------
const relRow = (o, type) => ({ username: o.username, name: o.name, avatar: avUrl(o), type, verified: o.verified, label: o.label_name ?? null, label_id: o.label_id ? Number(o.label_id) : null });

route('POST', /^\/relations$/, async (c) => {
  const u = c.need();
  await hit(`rel:${u.id}`, 30, 3600);
  const t = String(c.body.type), o = await one('select * from users where username=$1 and status=$2', [String(c.body.to ?? '').toLowerCase(), 'active']);
  if (!REL_TYPES.includes(t)) throw new ApiErr('bad_file');
  const lab = cleanLabel(c.body.label);
  if (t === 'custom' && !lab) throw new ApiErr('empty');
  if (!o) throw new ApiErr('not_found', 404);
  if (o.id === u.id) throw new ApiErr('forbidden', 403);
  if (o.username === PH.PH_USER && u.username !== 'qih') throw new ApiErr('forbidden', 403); // ddouq hanya berhubungan dengan bosnya
  await tx(async (c2) => {
    const ex = await c2.query(`select 1 from rels where (a=$1 and b=$2) or (a=$2 and b=$1)`, [u.id, o.id]);
    if (ex.rows.length) throw new ApiErr('rel_exists', 409);
    const la = lab ? await labelId(c2, u.id, lab) : null;
    await c2.query(`insert into rels(a, b, type, status, created, la) values ($1,$2,$3,'pending',$4,$5)`, [u.id, o.id, t, now(), la]);
    await notify(c2, Number(o.id), 'rel_req', u.id, null, t === 'custom' ? lab : t);
  });
  return { ok: true };
});

/** Ubah nama hubungan (milikku sendiri) pada satu hubungan; kosong = hapus nama. */
route('POST', /^\/relations\/([a-z0-9_]+)\/label$/, async (c, m) => {
  const u = c.need();
  await hit(`rl:${u.id}`, 60, 3600);
  const o = await one('select id from users where username=$1', [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  const lab = cleanLabel(c.body.label);
  await tx(async (t) => {
    const r = (await t.query(`select a, b from rels where (a=$1 and b=$2) or (a=$2 and b=$1)`, [u.id, o.id])).rows[0];
    if (!r) throw new ApiErr('not_found', 404);
    const lid = lab ? await labelId(t, u.id, lab) : null;
    await t.query(`update rels set ${Number(r.a) === Number(u.id) ? 'la' : 'lb'}=$3 where a=$1 and b=$2`, [r.a, r.b, lid]);
  });
  return { ok: true, label: lab || null };
});

route('GET', /^\/me\/labels$/, async (c) => {
  const u = c.need();
  const rows = await many(`select l.id, l.name, (select count(*)::int from rels r where r.status='active' and ((r.a=$1 and r.la=l.id) or (r.b=$1 and r.lb=l.id))) n from rel_labels l where l.owner=$1 order by lower(l.name)`, [u.id]);
  return { items: rows.map((x) => ({ id: Number(x.id), name: x.name, n: x.n })) };
});

route('POST', /^\/me\/labels$/, async (c) => {
  const u = c.need();
  await hit(`lbl:${u.id}`, 60, 3600);
  const name = cleanLabel(c.body.name);
  if (!name) throw new ApiErr('empty');
  const id = await tx((t) => labelId(t, u.id, name));
  return { ok: true, id };
});

/** Hapus nama hubungan: hubungan yang memakainya tetap ada (tanpa nama), dan audiens post/profil yang memakainya dicabut (bila habis menjadi "hanya saya"). */
route('DELETE', /^\/me\/labels\/(\d+)$/, async (c, m) => {
  const u = c.need();
  await tx(async (t) => {
    const r = (await t.query('select id from rel_labels where id=$1 and owner=$2', [m[1], u.id])).rows[0];
    if (!r) throw new ApiErr('not_found', 404);
    const tok = 'L' + r.id;
    const strip = "coalesce(nullif(array_to_string(array_remove(string_to_array(%C,','), $2), ','), ''), 'me')";
    await t.query(`update audios set rand=${strip.replace('%C', 'rand')} where owner=$1 and $2=any(string_to_array(rand,','))`, [u.id, tok]);
    await t.query(`update users set pvis=${strip.replace('%C', 'pvis')} where id=$1 and $2=any(string_to_array(pvis,','))`, [u.id, tok]);
    await t.query(`update users set rvis=${strip.replace('%C', 'rvis')} where id=$1 and $2=any(string_to_array(rvis,','))`, [u.id, tok]);
    await t.query('delete from rel_labels where id=$1', [r.id]);
  });
  return { ok: true };
});

route('GET', /^\/me\/relations$/, async (c) => {
  const u = c.need();
  const rows = await many(`select r.*, o.username, o.name, o.av_ver, o.verified, l.name label_name, l.id label_id from rels r join users o on o.id = case when r.a=$1 then r.b else r.a end left join rel_labels l on l.id = case when r.a=$1 then r.la else r.lb end where r.a=$1 or r.b=$1 order by r.created desc`, [u.id]);
  const f = (r) => relRow({ ...r, av_ver: r.av_ver }, r.type);
  return {
    active: rows.filter((r) => r.status === 'active').map(f),
    incoming: rows.filter((r) => r.status === 'pending' && Number(r.b) === Number(u.id)).map(f),
    outgoing: rows.filter((r) => r.status === 'pending' && Number(r.a) === Number(u.id)).map(f),
  };
});

route('GET', /^\/users\/([a-z0-9_]+)\/relations$/, async (c, m) => {
  const o = await one(`select id, rvis from users where username=$1 and status='active'`, [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  if (!(await canSee(o.rvis || 'public', o.id, c.me ? c.me.id : 0))) return { items: [], locked: true };
  const rows = await many(`select r.type, f.username, f.name, f.av_ver, f.verified, l.name label_name, l.id label_id from rels r join users f on f.id = case when r.a=$1 then r.b else r.a end left join rel_labels l on l.id = case when r.a=$1 then r.la else r.lb end where r.status='active' and (r.a=$1 or r.b=$1) and f.status='active' order by r.since desc nulls last limit 200`, [o.id]);
  return { items: rows.map((r) => relRow(r, r.type)) };
});

route('POST', /^\/relations\/([a-z0-9_]+)\/(accept|decline)$/, async (c, m) => {
  const u = c.need();
  const o = await one('select id from users where username=$1', [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  await tx(async (t) => {
    const r = (await t.query(`select * from rels where (a=$1 and b=$2) or (a=$2 and b=$1)`, [u.id, o.id])).rows[0];
    if (!r) throw new ApiErr('not_found', 404);
    if (r.status !== 'pending' || Number(r.b) !== Number(u.id)) throw new ApiErr('forbidden', 403);
    await t.query(`delete from notifs where type='rel_req' and actor=$1 and to_user=$2`, [o.id, u.id]);
    if (m[2] === 'accept') {
      const theirs = r.la ? (await t.query('select name from rel_labels where id=$1', [r.la])).rows[0]?.name : '';
      const given = c.body.label ? cleanLabel(c.body.label) : (r.type === 'custom' ? theirs : '');
      const lb = given ? await labelId(t, u.id, given) : null;
      await t.query(`update rels set status='active', since=$3, lb=$4 where a=$1 and b=$2`, [r.a, r.b, now(), lb]);
      await notify(t, Number(o.id), 'rel_ok', u.id, null, r.type === 'custom' ? (theirs || 'custom') : r.type);
    } else await t.query('delete from rels where a=$1 and b=$2', [r.a, r.b]);
  });
  return { ok: true };
});

route('DELETE', /^\/relations\/([a-z0-9_]+)$/, async (c, m) => {
  const u = c.need();
  const o = await one('select id from users where username=$1', [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  await tx(async (t) => {
    const d = await t.query(`delete from rels where (a=$1 and b=$2) or (a=$2 and b=$1)`, [u.id, o.id]);
    if (!d.rowCount) throw new ApiErr('not_found', 404);
    await t.query(`delete from notifs where type in ('rel_req','rel_ok') and ((actor=$1 and to_user=$2) or (actor=$2 and to_user=$1))`, [u.id, o.id]);
  });
  return { ok: true };
});

// ---------- profil ----------
route('GET', /^\/users\/([a-z0-9_]+)$/, async (c, m) => {
  const u = await one(`select * from users where username=$1 and status='active'`, [m[1]]);
  if (!u) throw new ApiErr('not_found', 404);
  const uid = Number(u.id), vid = c.me ? Number(c.me.id) : 0, mine = vid === uid;
  const locked = !mine && !(await canSee(u.pvis, uid, vid));
  const rows = locked ? [] : await many(`${AUD_SQL} where a.owner=$2 and not a.pending ${mine ? '' : `and not a.hidden and (${audCond(FILTERS.join(',') + ',lbl')})`} order by a.id desc limit 200`, [vid, uid]);
  let rel = { status: 'none', type: '' };
  if (vid && !mine) {
    const r = await one(`select r.*, l.name label_name from rels r left join rel_labels l on l.id = case when r.a=$1 then r.la else r.lb end where (r.a=$1 and r.b=$2) or (r.a=$2 and r.b=$1)`, [vid, uid]);
    if (r) rel = { status: r.status === 'active' ? 'active' : Number(r.a) === Number(vid) ? 'out' : 'in', type: r.type, label: r.label_name ?? null };
  }
  return { user: await uv(u, c.me, c.today), audios: await addTo(rows.map(av), mine ? c.me : null), locked, rel };
});

route('POST', /^\/users\/([a-z0-9_]+)\/follow$/, async (c, m) => {
  const u = c.need();
  await hit(`fol:${u.id}`, 60, 60);
  const o = await one(`select id from users where username=$1 and status='active'`, [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  if (Number(o.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  return tx(async (t) => {
    const d = await t.query('delete from follows where src=$1 and dst=$2', [u.id, o.id]);
    let following;
    if (d.rowCount) {
      following = false;
      await t.query('update users set followers=greatest(0, followers-1) where id=$1', [o.id]);
      await t.query('update users set following=greatest(0, following-1) where id=$1', [u.id]);
    } else {
      following = true;
      await t.query('insert into follows(src, dst) values ($1,$2)', [u.id, o.id]);
      await t.query('update users set followers=followers+1 where id=$1', [o.id]);
      await t.query('update users set following=following+1 where id=$1', [u.id]);
      await notify(t, Number(o.id), 'follow', u.id, null);
    }
    return { following, followers: (await t.query('select followers from users where id=$1', [o.id])).rows[0].followers };
  });
});

route('GET', /^\/users\/([a-z0-9_]+)\/follows$/, async (c, m) => {
  const o = await one(`select id from users where username=$1 and status='active'`, [m[1]]);
  if (!o) throw new ApiErr('not_found', 404);
  const followers = c.query.kind !== 'following';
  const rows = await many(
    `select u.* from follows f join users u on u.id = ${followers ? 'f.src' : 'f.dst'} where ${followers ? 'f.dst' : 'f.src'}=$1 and u.status='active' order by u.username limit 500`, [o.id]);
  return { users: rows.map(mini) };
});


// ---------- Hups: tulisan, banyak audio, komentar, simpan ----------
const cutPreview = (t) => {
  if (t.length <= PREVIEW) return t;
  let c = t.slice(0, PREVIEW);
  const i = c.lastIndexOf(' ');
  if (i > PREVIEW * 0.6) c = c.slice(0, i);
  return c.trimEnd();
};
async function putText(t) {
  if (t.length <= INLINE_TEXT) return { body: t, key: null };
  return { body: null, key: await putAudio('mongo', Buffer.from(t, 'utf8'), 'text/plain') };
}
async function readText(body, key) {
  if (body !== null && body !== undefined) return body;
  if (!key) return '';
  const b = await getAudio('mongo', key);
  return b ? b.toString('utf8') : '';
}
const okText = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim();

/** Kunci semua berkas (audio, teks panjang) milik post/komentar untuk dihapus dari penyimpanan. */
async function blobsOf(postWhere, commentWhere, params) {
  const out = [];
  const add = (store, key) => { if (key) out.push({ store, key }); };
  for (const r of await many(`select a.store, a.blob_key, a.body_key from audios a where ${postWhere}`, params)) { add(r.store, r.blob_key); add('mongo', r.body_key); }
  for (const r of await many(`select pa.store, pa.blob_key from post_audios pa join audios a on a.id=pa.post_id where ${postWhere}`, params)) add(r.store, r.blob_key);
  for (const r of await many(`select c.body_key from comments c where ${commentWhere}`, params)) add('mongo', r.body_key);
  for (const r of await many(`select ca.store, ca.blob_key from comment_audios ca join comments c on c.id=ca.comment_id where ${commentWhere}`, params)) add(r.store, r.blob_key);
  return out;
}

async function accessRow(id) {
  return one(`select a.id, a.owner, a.rand, a.hidden, a.pending, a.expires_at, a.in_hups, a.in_rand, a.store, a.blob_key, a.mime, a.kind, a.unlock_at, a.lock_parts, u.pvis, u.status ostatus from audios a join users u on u.id=a.owner where a.id=$1`, [id]);
}
/** Boleh membuka post: pemilik, atau pemirsa yang masuk audiens post / profil pemilik, atau yang sudah menyorot/menyimpan. */
async function canOpen(a, vid) {
  if (a.expires_at && Number(a.expires_at) <= now()) return false;
  if (vid && vid === Number(a.owner)) return true;
  if (a.hidden || a.pending || a.ostatus !== 'active') return false;
  let ok = false;
  if (audList(a.rand).includes('accounts')) ok = !!vid && !!(await one('select 1 from audio_to where audio_id=$1 and user_id=$2', [a.id, vid]));
  if (!ok) ok = await canSee(a.rand, Number(a.owner), vid, false);
  if (!ok && vid) ok = !!(await one('select 1 from likes where audio_id=$1 and user_id=$2 union select 1 from saves where post_id=$1 and user_id=$2', [a.id, vid]));
  return ok;
}
async function openPost(id, c) {
  const a = await accessRow(id);
  if (!a || !(await canOpen(a, c.me ? Number(c.me.id) : 0))) throw new ApiErr('not_found', 404);
  return a;
}
async function recount(postId) {
  await q("update audios set comments=(select count(*) from comments where post_id=$1 and not pending and ph_state='') where id=$1", [postId]);
}

/** Daftar URL media (hanya URL yang disimpan): http/https, ≤ 2048 huruf, tanpa duplikat, maks 100 sebagai batas anti-penyalahgunaan. */
function okMedia(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new ApiErr('bad_request');
  const out = [];
  for (const x of v) {
    const s = String(x ?? '').trim();
    if (!s || s.length > 2048 || !/^https?:\/\/[^\s]+$/i.test(s)) throw new ApiErr('bad_request');
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > 100) throw new ApiErr('too_long', 413);
  return out;
}

async function slotInfo() {
  const r = await one('select s.started, s.owner, u.username from media_slot s left join users u on u.id=s.owner where s.id=1');
  const started = Number(r?.started || 0), open = !started || now() - started >= MEDIA_WINDOW;
  return { open, reset_at: open ? 0 : started + MEDIA_WINDOW, holder: open ? null : r.username ?? null };
}
route('GET', /^\/media-slot$/, async () => slotInfo());

/** Voting: 2–200 pilihan, tema opsional, batas pilihan per orang, hasil terlihat sebelum memilih atau tidak. */
function okPoll(v) {
  if (v === undefined || v === null || v === false) return null;
  if (typeof v !== 'object') throw new ApiErr('bad_request');
  const opts = (Array.isArray(v.options) ? v.options : []).map((x) => String(x ?? '').trim().slice(0, 100)).filter(Boolean);
  if (opts.length < 2 || opts.length > 200) throw new ApiErr('poll_bad', 400);
  if (new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) throw new ApiErr('poll_dup', 400);
  return { title: String(v.title ?? '').trim().slice(0, 200), opts, max: Math.min(opts.length, Math.max(1, parseInt(v.max, 10) || 1)), show_first: v.show_first !== false, allow_change: v.allow_change !== false, ends: okEnds(v.ends_in) };
}
function okEnds(v) {
  if (v === undefined || v === null || v === '' || v === 0) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new ApiErr('bad_request');
  return now() + Math.min(Math.max(n, 60000), 315360000000);
}
/** Masa aktif post (ms dari sekarang). Kosong = biasa (tanpa batas). Custom bebas, minimal 1 menit teknis. */
function okExpiry(v) {
  if (v === undefined || v === null || v === '' || v === 0) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new ApiErr('bad_request');
  return now() + Math.min(Math.max(n, 60000), 315360000000);
}
let lastSweep = 0;
/** Sapu post habis waktu: peringatan ke pemilik menjelang habis, lalu hapus dari database (+ berkas) dan beri tahu. Dipanggil tiap ≥15 dtk oleh permintaan apa pun. */
async function sweep(force = false) {
  const t = now();
  if (!force && t - lastSweep < 15000) return { skipped: true };
  lastSweep = t;
  const hl = await one(`select id from users where username='hulhup'`); const actor = hl ? Number(hl.id) : null;
  let warned = 0, removed = 0;
  const warn = await many(`select id, owner, descr from audios where expires_at is not null and not exp_warned and expires_at > $1 and expires_at - $1 <= least(3600000, greatest(30000, (expires_at - created) / 5)) limit 50`, [t]);
  for (const w of warn) {
    if (!(await one('update audios set exp_warned=true where id=$1 and not exp_warned returning id', [w.id]))) continue;
    await q(`insert into notifs(to_user, type, actor, audio, extra, created) values ($1,'expiring',$2,$3,$4,$5)`, [w.owner, actor, w.id, String(w.descr || '').slice(0, 80), t]);
    pushLater(Number(w.owner), 'expiring', actor || 0, String(w.descr || '').slice(0, 80)); warned++;
  }
  const due = await many(`select id, owner, descr, body, body_key, media from audios a where a.pending and a.sched_at is not null and a.sched_at <= $1 and (a.n_audio=0 or (case when a.store is not null then 1 else 0 end) + (select count(*) from post_audios x where x.post_id=a.id) >= a.n_audio) limit 50`, [t]);
  for (const d of due) {
    if (!(await one('update audios set pending=false, sched_at=null, created=$2 where id=$1 and pending returning id', [d.id, t]))) continue;
    await q(`insert into notifs(to_user, type, actor, audio, extra, created) values ($1,'posted',$2,$3,$4,$5)`, [d.owner, actor, d.id, String(d.descr || '').slice(0, 80), t]);
    pushLater(Number(d.owner), 'posted', actor || 0, String(d.descr || '').slice(0, 80));
    try {
      await mentionNotify(Number(d.id), Number(d.owner));
      if (Array.isArray(d.media) && d.media.length) await PH.later(PH.watchPost(Number(d.id)));
      const ou = await one('select * from users where id=$1', [d.owner]);
      const text = await readText(d.body, d.body_key);
      if (ou && PH_TAG.test(text) && await PH.accessOf(ou.id)) { await q('update audios set ptag=true where id=$1 and ai_comment', [d.id]); await PH.later(ddouqReply(ou, Number(d.id), null, text)); }
    } catch {}
  }
  const opened = await many('select id, owner, body, body_key, media from audios where not unlock_done and not pending and unlock_at is not null and unlock_at <= $1 limit 50', [t]);
  for (const d of opened) {
    if (!(await one('update audios set unlock_done=true where id=$1 and not unlock_done returning id', [d.id]))) continue;
    try {
      await mentionNotify(Number(d.id), Number(d.owner));
      if (Array.isArray(d.media) && d.media.length) await PH.later(PH.watchPost(Number(d.id)));
      const ou = await one('select * from users where id=$1', [d.owner]);
      const text = await readText(d.body, d.body_key);
      if (ou && PH_TAG.test(text) && await PH.accessOf(ou.id)) { await q('update audios set ptag=true where id=$1 and ai_comment', [d.id]); await PH.later(ddouqReply(ou, Number(d.id), null, text)); }
    } catch {}
  }
  const dead = await many('select id, owner, descr from audios where expires_at is not null and expires_at <= $1 limit 50', [t]);
  for (const d of dead) {
    const bl = await blobsOf('a.id=$1', 'c.post_id=$1', [d.id]);
    if (!(await one('delete from audios where id=$1 returning id', [d.id]))) continue;
    await PL.refundOnDelete(d.id).catch(() => {});
    await q('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [d.id]);
    await Promise.all(bl.map((b) => delAudio(b.store, b.key).catch(() => {})));
    await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'expired',$2,$3,$4)`, [d.owner, actor, String(d.descr || '').slice(0, 80), t]);
    pushLater(Number(d.owner), 'expired', actor || 0, String(d.descr || '').slice(0, 80)); removed++;
  }
  await PL.sweep(async () => {}).catch(() => {});
  return { warned, removed };
}

route('POST', /^\/posts$/, async (c) => {
  const u = c.need();
  await hit(`post:${u.id}`, 40, 3600);
  const b = c.body, text = okText(b.text);
  if (text.length > MAX_POST_TEXT) throw new ApiErr('too_long', 413);
  await needddouqTag(u, text);
  const n = b.audios === undefined ? 0 : parseInt(b.audios, 10); // 0 = hanya teks, 1 = satu audio (biasa atau backsound)
  if (n !== 0 && n !== 1) throw new ApiErr('need_audio');
  const media = okMedia(b.media);
  const poll = okPoll(b.poll);
  // Gembok waktu: post langsung tampil, bagian terpilih tersembunyi sampai unlock_at (waktu absolut, ms).
  let unlockAt = 0;
  if (b.unlock_at !== undefined && b.unlock_at !== null && b.unlock_at !== 0 && b.unlock_at !== '') {
    unlockAt = Number(b.unlock_at);
    if (!Number.isFinite(unlockAt) || unlockAt < now() + 30000 || unlockAt > now() + 315360000000) throw new ApiErr('bad_unlock');
  } else if (b.publish_in !== undefined && b.publish_in !== null && b.publish_in !== 0 && b.publish_in !== '') { // klien lama: jadwal tayang = semua digembok
    const w = Number(b.publish_in);
    if (!Number.isFinite(w) || w < 60000 || w > 31536000000) throw new ApiErr('bad_request');
    unlockAt = now() + w;
  }
  const wait = unlockAt ? unlockAt - now() : 0;
  const has = { text: text.length > 0, audio: n === 1 && !(b.media_kind === 'image' || b.media_kind === 'video'), media: media.length > 0 || (n === 1 && (b.media_kind === 'image' || b.media_kind === 'video')), poll: !!poll };
  let lockParts = [];
  if (unlockAt) {
    const want = Array.isArray(b.lock) ? b.lock.map(String) : (b.publish_in !== undefined && b.unlock_at === undefined ? LOCK_PARTS : LOCK_PARTS);
    lockParts = LOCK_PARTS.filter((k) => want.includes(k) && has[k]);
    if (!lockParts.length) throw new ApiErr('need_lock_part');
  }
  let expAt = null;
  if (b.expires_at !== undefined && b.expires_at !== null && b.expires_at !== 0 && b.expires_at !== '') {
    expAt = Number(b.expires_at);
    if (!Number.isFinite(expAt) || expAt < now() + 60000 || expAt > now() + 315360000000) throw new ApiErr('bad_expiry');
  } else { const e0 = okExpiry(b.expires_in); expAt = e0 && wait ? e0 + wait : e0; }
  if (expAt && unlockAt && expAt < unlockAt + 60000) throw new ApiErr('expiry_before_unlock');
  if (poll && poll.ends && wait && lockParts.includes('poll')) poll.ends += wait;
  if (n === 0 && !text && !media.length && !poll) throw new ApiErr('empty');
  const mk = n === 1 && (b.media_kind === 'image' || b.media_kind === 'video') ? b.media_kind : null;
  const charge = mk ? await PL.chargePlan(u, mk, b.media_secs) : null; // pemilik paket memakai kuota, bukan slot rebutan
  if (mk && !charge && !(await slotInfo()).open) throw new ApiErr('media_slot_taken', 409);
  const bgm = n === 1 && !mk && b.bgm === true, bgmIdx = 0, inRand = b.in_rand === true, inHups = b.in_hups === true; // default mati; pilih Acak, Hups, atau keduanya
  if (!inRand && !inHups) throw new ApiErr('need_where');
  const rnd = parseAud(b.rand, false, true) ?? 'public';
  await ownLabels(u.id, rnd);
  const mentions = [...new Set((text.match(/@([a-z0-9_]{3,20})/g) || []).map((x) => x.slice(1)))].slice(0, 10);
  let to = [];
  if (audList(rnd).includes('accounts')) {
    const names = (Array.isArray(b.to) ? b.to : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 200);
    const us = names.length ? await many('select id from users where username = any($1) and id<>$2 and status=$3', [names, u.id, 'active']) : [];
    to = us.map((r) => r.id);
    if (!to.length) throw new ApiErr('need_accounts');
  }
  const { body, key } = await putText(text);
  let id;
  try {
    id = await tx(async (t) => {
      const r = await t.query(`insert into audios(owner, descr, secs, rand, pprof, created, body, body_key, body_len, in_rand, in_hups, n_audio, pending, bgm, mentions, bgm_idx, media) values ($1,$2,0,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb) returning id`,
        [u.id, cutPreview(text), rnd, b.pprof !== false, now(), body, key, text.length, inRand, inHups, n, n > 0, bgm, mentions.join(','), bgmIdx, JSON.stringify(media)]);
      for (const x of to) { await t.query('insert into audio_to(audio_id, user_id) values ($1,$2)', [r.rows[0].id, x]); if (!(n > 0)) await notify(t, Number(x), 'sent', u.id, Number(r.rows[0].id)); }
      const pid = Number(r.rows[0].id);
      if (charge) await PL.recordUse(t, pid, u.id, charge);
      if (expAt) await t.query('update audios set expires_at=$2 where id=$1', [pid, expAt]);
      if (unlockAt) await t.query('update audios set unlock_at=$2, lock_parts=$3, unlock_done=false where id=$1', [pid, unlockAt, lockParts.join(',')]);
      if (poll) {
        await t.query('insert into polls(post_id, title, max_pick, show_first, ends_at, allow_change) values ($1,$2,$3,$4,$5,$6)', [pid, poll.title, poll.max, poll.show_first, poll.ends, poll.allow_change]);
        for (let i = 0; i < poll.opts.length; i++) await t.query('insert into poll_opts(post_id, pos, label) values ($1,$2,$3)', [pid, i, poll.opts[i]]);
      }
      return pid;
    });
  } catch (e) { if (key) await delAudio('mongo', key); throw e; }
  if (n === 0 && !unlockAt) await mentionNotify(id, u.id);
  if (mk && !charge) {
    const got = await one('update media_slot set started=$1, owner=$2, post=$3 where id=1 and (started=0 or $1 - started >= $4) returning id', [now(), u.id, id, MEDIA_WINDOW]);
    if (!got) { await q('delete from audios where id=$1', [id]); throw new ApiErr('media_slot_taken', 409); }
    await q('update audios set kind=$2 where id=$1', [id, mk]);
  } else if (mk) await q('update audios set kind=$2 where id=$1', [id, mk]);
  if (b.ai_comment === false || b.ai_view === false) await q('update audios set ai_comment=$2, ai_view=$3 where id=$1', [id, b.ai_comment !== false, b.ai_view !== false]);
  if (media.length && !unlockAt) await PH.later(PH.watchPost(id));
  if (!unlockAt && b.ai_comment !== false && PH_TAG.test(text) && await PH.accessOf(u.id)) { await q('update audios set ptag=true where id=$1', [id]); await PH.later(ddouqReply(u, id, null, text)); }
  return { ok: true, id };
});

route('POST', /^\/posts\/(\d+)\/audio$/, async (c, m) => {
  const u = c.need();
  await hit(`pa:${u.id}`, 150, 3600);
  const a = await one('select id, owner, n_audio, store, kind, sched_at, unlock_done from audios where id=$1', [m[1]]);
  if (!a || Number(a.owner) !== Number(u.id)) throw new ApiErr('not_found', 404);
  const have = (a.store ? 1 : 0) + Number((await one('select count(*)::int n from post_audios where post_id=$1', [a.id])).n);
  if (have >= a.n_audio) throw new ApiErr('bad_request');
  const kind = a.kind === 'image' || a.kind === 'video' ? a.kind : null;
  const cap = kind ? MAX_MEDIA : MAX_AUDIO;
  const raw = await readBody(c.req, (kind ? MAX_PACK : cap) + 1024);
  const { meta, img } = kind ? unpack(raw) : { meta: null, img: raw };
  const body = img;
  if (!body.length || body.length > cap) throw new ApiErr('too_big', 413);
  const mime = kind === 'image' ? imageMime(body) : kind === 'video' ? videoMime(body) : audioMime(body);
  if (!mime) throw new ApiErr('bad_file');
  const qu = kind === 'video' ? await one('select secs_max from quota_use where post_id=$1', [a.id]) : null;
  const secs = Math.min(qu ? PL.MAX_VIDEO_SECS : kind === 'video' ? 10 : 15, Math.max(1, parseInt(c.query.secs, 10) || (kind === 'video' ? 10 : 15)));
  if (qu && Number(qu.secs_max) > 0 && secs > Number(qu.secs_max) + 1) throw new ApiErr('video_too_long', 400); // lebih panjang dari yang dibayar kuota
  const store = storeFor(secs), key = await putAudio(store, body, mime);
  const dk = have === 0 ? (kind === 'image' ? deksImage(meta || body, meta ? body : null) : kind === 'video' ? deksVideo(body, meta) : deksAudio(body)) : null; if (dk) logDeks(`u${u.id} post-audio`, dk);
  try {
    if (have === 0) await q('update audios set store=$2, blob_key=$3, mime=$4, secs=$5, ai=$6, ai_kind=$7, deks=$8 where id=$1', [a.id, store, key, mime, secs, dk?.ai ?? false, dk?.kind ?? null, dk ? brief(dk) : null]);
    else await q('insert into post_audios(post_id, idx, store, blob_key, mime, secs) values ($1,$2,$3,$4,$5,$6)', [a.id, have, store, key, mime, secs]);
    if (have + 1 >= a.n_audio && !a.sched_at) await q('update audios set pending=false where id=$1', [a.id]);
  } catch (e) { await delAudio(store, key); throw e; }
  if (have + 1 >= a.n_audio && !a.sched_at && a.unlock_done !== false) { await mentionNotify(a.id, u.id); await PH.later(PH.watchPost(Number(a.id))); }
  return { ok: true, done: have + 1 >= a.n_audio };
});

route('GET', /^\/posts\/(\d+)$/, async (c, m) => {
  const vid = c.me ? Number(c.me.id) : 0;
  await openPost(m[1], c);
  const row = await one(`${AUD_SQL} where a.id=$2`, [vid, m[1]]);
  const full = await one('select body, body_key from audios where id=$1', [m[1]]);
  const p = (await addTo([av(row)], c.me))[0];
  const ex = await many('select idx, secs from post_audios where post_id=$1 order by idx', [m[1]]);
  for (const e of ex) if (p.files[e.idx]) p.files[e.idx].secs = e.secs;
  return { post: p, text: lockedOf(row).includes('text') ? '' : await readText(full.body, full.body_key) };
});

route('POST', /^\/posts\/(\d+)\/vote$/, async (c, m) => {
  const u = c.need();
  await hit(`vote:${u.id}`, 60, 60);
  const acc = await openPost(m[1], c);
  if (lockedOf(acc).includes('poll')) throw new ApiErr('locked', 423);
  const pl = await one('select max_pick, ends_at, allow_change from polls where post_id=$1', [m[1]]);
  if (!pl) throw new ApiErr('not_found', 404);
  if (Number(pl.ends_at || 0) > 0 && Number(pl.ends_at) <= now()) throw new ApiErr('poll_ended', 400);
  const ids = [...new Set((Array.isArray(c.body.options) ? c.body.options : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (ids.length > pl.max_pick) throw new ApiErr('poll_max', 400);
  await tx(async (t) => {
    const ok = ids.length ? (await t.query('select id from poll_opts where post_id=$1 and id = any($2::bigint[])', [m[1], ids])).rows.length : 0;
    if (ok !== ids.length) throw new ApiErr('bad_request');
    if (!pl.allow_change && (await t.query('select 1 from poll_votes where post_id=$1 and user_id=$2', [m[1], u.id])).rows.length) throw new ApiErr('poll_locked', 400);
    const old = (await t.query('delete from poll_votes where post_id=$1 and user_id=$2 returning opt_id', [m[1], u.id])).rows;
    for (const o of old) await t.query('update poll_opts set votes=greatest(0, votes-1) where id=$1', [o.opt_id]);
    for (const id of ids) { await t.query('insert into poll_votes(post_id, user_id, opt_id) values ($1,$2,$3)', [m[1], u.id, id]); await t.query('update poll_opts set votes=votes+1 where id=$1', [id]); }
  });
  const row = await one(`${AUD_SQL} where a.id=$2`, [u.id, m[1]]);
  return { poll: (await addTo([av(row)], c.me))[0].poll };
});

const HUPS_CACHE = new Map(); // tamu: hasil daftar Hups disimpan 15 detik per instance
route('GET', /^\/hups$/, async (c) => {
  await hit(`hups:${c.me ? 'u' + c.me.id : c.ip}`, 240, 60);
  const f = filterOf(c.query.f);
  const vid = c.me ? c.me.id : 0, off = Math.min(2000, Math.max(0, Number(c.query.next) || 0));
  const seed = String(c.query.seed ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 16); // seed baru tiap muat ulang manual → urutan bervariasi, halaman berikutnya memakai seed yang sama agar stabil
  // Peringkat Hups (tanpa "top post"): sinyal utama interaksi 60 menit pertama (komentar & simpan > sorot),
  // percakapan dua arah (komentar yang dibalas), keterbacaan (diputar/dibaca sampai habis), kedekatan dengan penulis,
  // kesegaran. Dikurangi untuk: post bermedia tautan keluar, penulis yang posting >2x dalam 1 jam, dan dominasi satu penulis.
  // Tidak ada normalisasi terhadap post terbaik, jadi satu post viral tidak menenggelamkan yang lain.
  const gk = !vid ? `${f}|${seed}|${off}` : '', gh = gk && HUPS_CACHE.get(gk);
  if (gh && gh.t > Date.now()) return gh.v;
  const T1 = 3600000;
  const score = `((2.0 * ln(1 + 3 * (select count(*) from comments c where c.post_id=a.id and c.created - a.created < ${T1}) + (select count(*) from saves sv where sv.post_id=a.id and sv.created - a.created < ${T1}))
    + 2.5 * ln(1 + 2 * (select count(*) from comments c where c.post_id=a.id and exists(select 1 from comments d where d.parent=c.id)))
    + 0.8 * least(a.plays::float / greatest(a.views, 1), 1)
    + 0.4 * ln(1 + a.likes)
    + (case when exists(select 1 from follows fw where fw.src=$1 and fw.dst=a.owner) then 1.5 else 0 end)
    + (case when a.owner <> $1 then 1.0 * ln(1 + (select count(*) from likes l join audios z on z.id=l.audio_id where l.user_id=$1 and z.owner=a.owner)
        + 2 * (select count(*) from comments cm join audios z on z.id=cm.post_id where cm.owner=$1 and z.owner=a.owner)
        + 2 * (select count(*) from saves s2 join audios z on z.id=s2.post_id where s2.user_id=$1 and z.owner=a.owner)) else 0 end)
    + 0.25 * least(3, (select count(*) from unnest($2::text[]) k where position(k in lower(coalesce(a.descr,'') || ' ' || coalesce(a.body,''))) > 0))
    + (case when exists(select 1 from (select sq from search_log where user_id=$1 order by id desc limit 20) z where position(z.sq in lower(coalesce(a.descr,'') || ' ' || coalesce(a.body,'') || ' ' || u.username || ' ' || coalesce(u.name,''))) > 0) then 0.8 else 0 end)
    + 2.5 * exp(-((${now()} - a.created) / ${T1}.0) / 12.0))
    * (case when jsonb_array_length(coalesce(a.media, '[]'::jsonb)) > 0 then 0.75 else 1 end)
    * (case when a.owner <> $1 and exists(select 1 from post_views pv where pv.post_id=a.id and pv.user_id=$1) then 0.4 else 1 end)
    * ${seed ? `(0.7 + 0.6 * (abs(hashtext(a.id::text || '${seed}' || $1::text)) % 1000) / 1000.0)` : '1'}
    * (case when (select count(*) from audios z where z.owner=a.owner and z.created > ${now() - T1}) > 2 then 0.6 else 1 end)
    * power(0.8, row_number() over (partition by a.owner order by a.created desc) - 1))`;
  // Minat akun: kata yang sering muncul di post yang ia sorot, komentari, atau simpan.
  let kws = [];
  if (vid) {
    const eg = await many(`select coalesce(z.descr,'') || ' ' || coalesce(z.body,'') as t from audios z where z.id in (select audio_id from likes where user_id=$1 union all select post_id from (select post_id from comments where owner=$1 order by id desc limit 20) x union all select post_id from (select post_id from saves where user_id=$1 order by created desc limit 20) y) limit 60`, [vid]);
    const stop = new Set('yang untuk dengan dari ini itu aja saja juga udah sudah tidak nggak gak kalo kalau atau karena jadi bisa pada dalam akan lagi mau ada gue lu lo kita kami mereka dia nya the and for that this with have not you your are was but all can'.split(' '));
    const cnt = new Map();
    for (const r of eg) for (const w of new Set(String(r.t).toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])) if (!stop.has(w)) cnt.set(w, (cnt.get(w) ?? 0) + 1);
    kws = [...cnt.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12).map((x) => x[0]);
  }
  const rows = await many(
    `${AUD_SQL} where a.in_hups and not a.hidden and not a.pending and u.status='active' and a.id in (select a2.id from audios a2 where a2.in_hups and not a2.hidden and not a2.pending order by a2.created desc limit 1500) and (${audCond(f)} or (a.owner=$1 and ${HAS('public')} and '${f}'='public')) order by ${score} desc, a.id desc offset ${off} limit 21`,
    [vid, kws]);
  const items = await addTo(rows.slice(0, 20).map(av), c.me);
  let pins = [];
  if (off === 0 && f === 'public') pins = await addTo((await many(`${AUD_SQL} where a.pin_until > ${now()} and not a.hidden and not a.pending and u.status='active' and ${HAS('public')} order by a.pin_at desc limit 5`, [vid])).map(av), c.me);
  const out = { items, pins, next: rows.length > 20 ? off + 20 : 0, seed };
  if (gk) { if (HUPS_CACHE.size > 200) HUPS_CACHE.clear(); HUPS_CACHE.set(gk, { t: Date.now() + 15000, v: out }); }
  return out;
});

route('POST', /^\/audios\/(\d+)\/save$/, async (c, m) => {
  const u = c.need();
  await hit(`save:${u.id}`, 120, 60);
  await openPost(m[1], c);
  const d = await q('delete from saves where user_id=$1 and post_id=$2', [u.id, m[1]]);
  if (d.rowCount) return { saved: false };
  await q('insert into saves(user_id, post_id, created) values ($1,$2,$3)', [u.id, m[1], now()]);
  await q('insert into post_views(post_id, user_id) values ($1,$2) on conflict do nothing', [m[1], u.id]).then((r) => r.rowCount && q('update audios set views=views+1 where id=$1', [m[1]])).catch(() => {});
  return { saved: true };
});

route('GET', /^\/me\/scheduled$/, async (c) => {
  const u = c.need();
  const rows = await many(`${AUD_SQL} where a.owner=$1 and ((a.pending and a.sched_at is not null) or a.unlock_at > $2) order by coalesce(a.unlock_at, a.sched_at) asc limit 100`, [u.id, now()]);
  return { items: await addTo(rows.map((r) => avx(r, true)), c.me) }; // pemilik tetap bisa melihat isi post yang digembok
});

route('POST', /^\/posts\/(\d+)\/publish-now$/, async (c, m) => {
  const u = c.need();
  const g = await one('select id, unlock_at from audios where id=$1 and owner=$2 and unlock_at > $3', [m[1], u.id, now()]);
  if (g) { await q('update audios set unlock_at=$2 where id=$1', [g.id, now() - 1]); await sweep(true); return { ok: true }; }
  const a = await one('select id, sched_at, expires_at from audios where id=$1 and owner=$2 and pending and sched_at is not null', [m[1], u.id]);
  if (!a) throw new ApiErr('not_found', 404);
  const t = now(), delta = Number(a.sched_at) - t;
  await tx(async (x) => {
    await x.query('update audios set sched_at=$2, created=$2, expires_at=case when expires_at is null then null else expires_at - $3 end where id=$1', [a.id, t - 1, Math.max(0, delta)]);
    await x.query('update polls set ends_at=case when ends_at is null then null else ends_at - $2 end where post_id=$1', [a.id, Math.max(0, delta)]);
  });
  await sweep(true);
  return { ok: true };
});

route('GET', /^\/me\/sent$/, async (c) => {
  const u = c.need();
  const to = String(c.query.to ?? '').trim().toLowerCase();
  if (!to) {
    const rows = await many(`select x.username, x.name, x.av_ver, x.verified, count(*)::int n, max(a.created) last from audio_to t join audios a on a.id=t.audio_id join users x on x.id=t.user_id where a.owner=$1 and not a.pending group by x.username, x.name, x.av_ver, x.verified order by max(a.created) desc limit 200`, [u.id]);
    return { people: rows.map((r) => ({ ...mini(r), n: r.n })) };
  }
  const rows = await many(`${AUD_SQL} where a.owner=$1 and not a.pending and exists(select 1 from audio_to t join users x on x.id=t.user_id where t.audio_id=a.id and x.username=$2) order by a.id desc limit 200`, [u.id, to]);
  return { audios: await addTo(rows.map(av), c.me) };
});

route('GET', /^\/me\/saved$/, async (c) => {
  const u = c.need();
  const rows = await many(`${AUD_SQL} join saves sv on sv.post_id=a.id and sv.user_id=$1 where not a.hidden and not a.pending and u.status='active' order by sv.created desc limit 200`, [u.id]);
  return { audios: await addTo(rows.map(av), c.me) };
});

// ----- tag (@nama) -----
const mentionsOf = (t) => [...new Set((String(t || '').match(/@([a-z0-9_]{3,20})/g) || []).map((x) => x.slice(1)))].slice(0, 10);
/** Beri notifikasi "menyebut" ke akun yang di-tag (hanya yang boleh membuka post), kecuali yang sudah dapat notifikasi lain. */
async function mentionNotify(postId, actorId, names = null, skip = [], snippet = '') {
  const post = await one('select id, owner, mentions from audios where id=$1', [postId]);
  if (!post) return;
  const list = names ?? String(post.mentions || '').split(',').filter(Boolean);
  if (!list.length) return;
  const users = await many(`select id from users where username = any($1) and status='active'`, [list]);
  const row = await accessRow(postId);
  for (const x of users) {
    const id = Number(x.id);
    if (id === Number(actorId) || skip.includes(id)) continue;
    if (!(await canOpen(row, id))) continue;
    await tx(async (t) => { await notify(t, id, 'mention', actorId, Number(postId), snippet); });
  }
}

// ----- komentar -----
function cv(r, me, files) {
  return {
    id: Number(r.id), parent: r.parent ? Number(r.parent) : 0, username: r.username, name: r.name,
    avatar: r.av_ver > 0 ? `/users/${r.username}/avatar?v=${r.av_ver}` : null, verified: r.verified,
    text: r.body, long: !!r.body_key, audios: files || [],
    audio: files && files.length ? files[0] : null,
    likes: r.likes, liked: r.liked === true, created: Number(r.created), mine: !!me && Number(r.owner) === Number(me.id),
    pinned: r.pinned === true, ptag: r.ptag === true, ph: r.ph_state || '',
  };
}
const CMT_SQL = `select c.id, c.parent, c.owner, c.body, c.body_key, c.likes, c.created, c.pinned, c.ptag, c.ph_state, u.username, u.name, u.av_ver, u.verified,
  exists(select 1 from comment_likes l where l.comment_id=c.id and l.user_id=$2) liked from comments c join users u on u.id=c.owner`;

route('GET', /^\/posts\/(\d+)\/comments$/, async (c, m) => {
  await openPost(m[1], c);
  const rows = await many(`${CMT_SQL} where c.post_id=$1 and not c.pending and u.status='active' and not (c.ph_state<>'' and c.created < $3) order by c.id asc limit 500`, [m[1], c.me ? c.me.id : 0, now() - 150000]);
  const fl = await many(`select ca.comment_id, ca.idx, ca.secs from comment_audios ca join comments c on c.id=ca.comment_id where c.post_id=$1 order by ca.comment_id, ca.idx`, [m[1]]);
  const by = new Map();
  for (const f of fl) { const k = Number(f.comment_id); if (!by.has(k)) by.set(k, []); by.get(k).push({ url: `/comments/${k}/file?i=${f.idx}`, secs: f.secs }); }
  return { items: rows.map((r) => cv(r, c.me, by.get(Number(r.id)))) };
});

route('POST', /^\/posts\/(\d+)\/comments$/, async (c, m) => {
  const u = c.need();
  await hit(`cm:${u.id}`, 40, 600);
  const post = await openPost(m[1], c);
  const text = okText(c.body.text);
  if (text.length > MAX_TEXT) throw new ApiErr('too_long', 413);
  await needddouqTag(u, text);
  const na = 0; // komentar tidak boleh berisi audio
  if (!text) throw new ApiErr('empty');
  let parent = null, parentOwner = null;
  if (c.body.parent) {
    const pr = await one('select id, owner from comments where id=$1 and post_id=$2 and not pending', [c.body.parent, post.id]);
    if (!pr) throw new ApiErr('not_found', 404);
    parent = pr.id; parentOwner = Number(pr.owner);
  }
  const body = text.length <= INLINE_TEXT ? text : cutPreview(text);
  const key = text.length <= INLINE_TEXT ? null : await putAudio('mongo', Buffer.from(text, 'utf8'), 'text/plain');
  const snip = (text || '').slice(0, 80);
  let id;
  try {
    id = await tx(async (t) => {
      await markViewed(t, post.id, u.id);
      const r = await t.query('insert into comments(post_id, owner, parent, body, body_key, body_len, pending, n_audio, created) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [post.id, u.id, parent, body, key, text.length, na > 0, na, now()]);
      const cid0 = Number(r.rows[0].id);
      if (parentOwner) await notify(t, parentOwner, 'reply', u.id, Number(post.id), snip, cid0);
      if (Number(post.owner) !== parentOwner) await notify(t, Number(post.owner), 'comment', u.id, Number(post.id), snip, cid0);
      return cid0;
    });
  } catch (e) { if (key) await delAudio('mongo', key); throw e; }
  await recount(post.id);
  await mentionNotify(post.id, u.id, mentionsOf(text), [parentOwner, Number(post.owner)].filter(Boolean), snip);
  const aiOk = (await one('select ai_comment from audios where id=$1', [post.id]))?.ai_comment !== false;
  const tagged = aiOk && PH_TAG.test(text) && await PH.accessOf(u.id);
  if (tagged) await q('update comments set ptag=true where id=$1', [id]);
  // 10 komentar pertama di postingan ddouq dijawab otomatis: siapa pun, tanpa akses, tanpa tag
  let auto = false;
  const phu = await PH.ddouqUser();
  if (phu && Number(post.owner) === Number(phu.id) && u.username !== PH.PH_USER) auto = Number((await one(`select count(*)::int n from comments c join users cu on cu.id=c.owner where c.post_id=$1 and c.id<=$2 and cu.username<>$3 and not c.pending`, [post.id, id, PH.PH_USER])).n) <= 10;
  if (auto || tagged) await PH.later(ddouqReply(u, post.id, id, text, auto));
  return { ok: true, id };
});

route('POST', /^\/comments\/(\d+)\/audio$/, async (c, m) => {
  c.need();
  throw new ApiErr('no_comment_audio', 400);
  // eslint-disable-next-line no-unreachable
  const u = c.need();
  await hit(`ca:${u.id}`, 90, 3600);
  const r = await one('select id, owner, post_id, pending, n_audio from comments where id=$1', [m[1]]);
  if (!r || Number(r.owner) !== Number(u.id) || !r.pending) throw new ApiErr('not_found', 404);
  const have = Number((await one('select count(*)::int n from comment_audios where comment_id=$1', [r.id])).n);
  if (have >= r.n_audio) throw new ApiErr('bad_request');
  const body = await readBody(c.req, MAX_AUDIO + 1024);
  if (!body.length || body.length > MAX_AUDIO) throw new ApiErr('too_big', 413);
  const mime = audioMime(body);
  if (!mime) throw new ApiErr('bad_file');
  const secs = Math.min(15, Math.max(1, parseInt(c.query.secs, 10) || 15));
  const store = storeFor(secs), key = await putAudio(store, body, mime);
  try {
    await q('insert into comment_audios(comment_id, idx, store, blob_key, mime, secs) values ($1,$2,$3,$4,$5,$6)', [r.id, have, store, key, mime, secs]);
    if (have + 1 >= r.n_audio) await q('update comments set pending=false where id=$1', [r.id]);
  } catch (e) { await delAudio(store, key); throw e; }
  if (have + 1 >= r.n_audio) await recount(r.post_id);
  return { ok: true, done: have + 1 >= r.n_audio };
});

route('GET', /^\/comments\/(\d+)\/(file|text)$/, async (c, m) => {
  const r = await one('select id, post_id, body, body_key, pending, owner from comments where id=$1', [m[1]]);
  if (!r || (r.pending && (!c.me || Number(c.me.id) !== Number(r.owner)))) throw new ApiErr('not_found', 404);
  await openPost(r.post_id, c);
  if (m[2] === 'text') return { text: await readText(r.body_key ? null : r.body, r.body_key) };
  const f = await one('select store, blob_key, mime from comment_audios where comment_id=$1 and idx=$2', [r.id, parseInt(c.query.i, 10) || 0]);
  if (!f) throw new ApiErr('not_found', 404);
  const b = await getAudio(f.store, f.blob_key);
  if (!b) throw new ApiErr('not_found', 404);
  return { binary: b, mime: f.mime, cache: 'private, max-age=86400' };
});

// Pemilik post menyematkan satu komentar utama (menekan lagi = lepas).
route('POST', /^\/comments\/(\d+)\/pin$/, async (c, m) => {
  const u = c.need();
  const r = await one('select c.id, c.post_id, c.parent, c.pinned, c.pending, a.owner post_owner from comments c join audios a on a.id=c.post_id where c.id=$1', [m[1]]);
  if (!r || r.pending) throw new ApiErr('not_found', 404);
  if (Number(r.post_owner) !== Number(u.id)) throw new ApiErr('forbidden', 403);
  if (r.parent) throw new ApiErr('bad_request');
  const on = !r.pinned;
  await tx(async (t) => {
    await t.query('update comments set pinned=false where post_id=$1', [r.post_id]);
    if (on) await t.query('update comments set pinned=true where id=$1', [r.id]);
  });
  return { pinned: on };
});

route('DELETE', /^\/comments\/(\d+)$/, async (c, m) => {
  const u = c.need();
  const r = await one('select c.id, c.owner, c.post_id, a.owner post_owner from comments c join audios a on a.id=c.post_id where c.id=$1', [m[1]]);
  if (!r) throw new ApiErr('not_found', 404);
  if (Number(r.owner) !== Number(u.id) && Number(r.post_owner) !== Number(u.id)) throw new ApiErr('forbidden', 403);
  const tree = `with recursive t as (select id, body_key from comments where id=$1 union all select c.id, c.body_key from comments c join t on c.parent=t.id)`;
  const bl = [
    ...(await many(`${tree} select body_key from t where body_key is not null`, [r.id])).map((x) => ({ store: 'mongo', key: x.body_key })),
    ...(await many(`${tree} select ca.store, ca.blob_key from comment_audios ca join t on t.id=ca.comment_id`, [r.id])).map((x) => ({ store: x.store, key: x.blob_key })),
  ];
  const phU = await PH.ddouqUser().catch(() => null);
  const phIn = phU ? await one(`${tree} select 1 x from t where exists (select 1 from comments c where c.id=t.id and c.owner=$2) limit 1`, [r.id, phU.id]) : null;
  await q('delete from comments where id=$1', [r.id]);
  await recount(r.post_id);
  await Promise.all(bl.map((b) => delAudio(b.store, b.key)));
  return { ok: true };
});

route('POST', /^\/comments\/(\d+)\/like$/, async (c, m) => {
  const u = c.need();
  await hit(`cl:${u.id}`, 120, 60);
  const r = await one('select id, post_id from comments where id=$1 and not pending', [m[1]]);
  if (!r) throw new ApiErr('not_found', 404);
  await openPost(r.post_id, c);
  return tx(async (t) => {
    const d = await t.query('delete from comment_likes where user_id=$1 and comment_id=$2', [u.id, r.id]);
    let liked;
    if (d.rowCount) { liked = false; await t.query('update comments set likes=greatest(0, likes-1) where id=$1', [r.id]); }
    else { liked = true; await t.query('insert into comment_likes(user_id, comment_id) values ($1,$2)', [u.id, r.id]); await t.query('update comments set likes=likes+1 where id=$1', [r.id]); }
    return { liked, likes: (await t.query('select likes from comments where id=$1', [r.id])).rows[0].likes };
  });
});


// ---------- ddouq (AI) ----------
const needAdmin = (c) => { const u = c.need(); if (u.role !== 'admin') throw new ApiErr('forbidden', 403); return u; };
const phStatus = async (u) => ({ ...PH.statusOf(await PH.accessOf(u.id), null), admin: u.role === 'admin' });

route('GET', /^\/ddouq\/status$/, async (c) => ({ ok: true, ...(await phStatus(c.need())) }));



/** Progres satu jawaban (di-poll saat ddouq sedang mencari). */
route('POST', /^\/clientlog$/, async (c) => { // laporan error dari browser, supaya penyebab crash kunjungan pertama kelihatan di log
  await hit(`clog:${c.ip}`, 10, 600);
  const b = c.body || {}; const cut = (x, n) => String(x ?? '').replace(/[\r\n]+/g, ' | ').slice(0, n);
  console.error('CLIENTERR', cut(b.m, 300), '#', cut(b.s, 700), '#', cut(b.u, 120), '#', cut(b.ua, 120), '#', cut(b.b, 40));
  return { ok: true };
});

// admin (hanya akun ber-role admin): tinjau permintaan, kirim kode lewat notifikasi, atur pengecualian batas
route('GET', /^\/ddouq\/admin$/, async (c) => {
  needAdmin(c);
  const acc = await many(`select u.username, u.name, a.exempt, a.lim, a.used, a.win_start from ddouq_access a join users u on u.id=a.user_id order by a.granted desc limit 300`);
  return { access: acc.map((a) => ({ username: a.username, name: a.name, exempt: !!a.exempt, lim: a.lim, used: PH.statusOf(a, null).used })), window_hours: PH.PH_WINDOW / 3600000, default_limit: PH.PH_LIMIT };
});
// ---------- centang & dasbor admin (akun hulhup) ----------
const BADGES = ['blue', 'purple', 'orange'];
route('GET', /^\/badges$/, async () => {
  const r = await many(`select username, badge from users where badge is not null and status='active'`);
  return { badges: Object.fromEntries(r.map((x) => [x.username, x.badge])) };
});
route('GET', /^\/admin\/overview$/, async (c) => {
  needAdmin(c);
  const d0 = new Date(); d0.setUTCHours(0, 0, 0, 0);
  const [us, ps, bd, ac] = await Promise.all([
    one(`select count(*)::int n from users where status='active'`), one(`select count(*)::int n from audios`),
    many(`select badge, count(*)::int n from users where badge is not null group by badge`),
    one(`select count(*)::int n from ddouq_access`)]);
  return { users: us.n, posts: ps.n, badges: Object.fromEntries(bd.map((x) => [x.badge, x.n])), ai_holders: ac.n, ai_window_hours: PH.PH_WINDOW / 3600000, ai_default_limit: PH.PH_LIMIT };
});
route('GET', /^\/admin\/users$/, async (c) => {
  needAdmin(c);
  const qs = String(c.query.q ?? '').toLowerCase().replace(/[\\%_]/g, '').slice(0, 40);
  const r = await many(`select u.username, u.name, u.badge, u.role, u.status, a.user_id is not null ai, a.exempt, a.lim, a.used, a.win_start from users u left join ddouq_access a on a.user_id=u.id where ($1='' or u.username like $2 or lower(u.name) like $2) order by (u.badge is null), u.id limit 60`, [qs, `%${qs}%`]);
  return { users: r.map((x) => ({ username: x.username, name: x.name, badge: x.badge, role: x.role, status: x.status, banned: x.status === 'banned', ai: x.ai, exempt: !!x.exempt, lim: x.lim, used: x.ai ? PH.statusOf(x, null).used : 0 })) };
});
route('GET', /^\/admin\/reports$/, async (c) => {
  needAdmin(c);
  const st = c.query.status === 'all' ? '' : "and r.status='open'";
  const r = await many(`select r.id, r.reason, r.status, r.created, r.target_audio, r.target_comment, ru.username reporter, tu.username target, coalesce(nullif(a.body,''), nullif(a.descr,'')) post_text, a.mime post_mime, a.media post_media, a.hidden, cm.body comment_text
    from reports r left join users ru on ru.id=r.reporter left join users tu on tu.id=r.target_user left join audios a on a.id=r.target_audio left join comments cm on cm.id=r.target_comment
    where true ${st} order by r.id desc limit 100`);
  return { reports: r.map((x) => ({ id: Number(x.id), reason: x.reason, status: x.status, created: Number(x.created), reporter: x.reporter, target: x.target, post: x.target_audio ? Number(x.target_audio) : null, comment: x.target_comment ? Number(x.target_comment) : null, post_text: ((x.post_text ? String(x.post_text).slice(0, 200) : '') + (String(x.post_mime || '').startsWith('image') ? ' [Foto]' : String(x.post_mime || '').startsWith('video') ? ' [Video]' : String(x.post_mime || '').startsWith('audio') ? ' [Audio]' : '') + (Array.isArray(x.post_media) && x.post_media.length ? ' ' + x.post_media.join(' ') : '')).trim() || (x.target_audio ? '[Post tanpa teks]' : null), comment_text: x.comment_text ? String(x.comment_text).slice(0, 200) : null, taken_down: !!x.hidden })) };
});
route('POST', /^\/admin\/reports\/(\d+)\/dismiss$/, async (c, m) => { needAdmin(c); await q(`update reports set status='dismissed' where id=$1`, [m[1]]); return { ok: true }; });
/** Takedown postingan atau komentar publik: pemiliknya otomatis diberi tahu lewat notifikasi beserta alasannya. */
route('POST', /^\/admin\/takedown$/, async (c) => {
  const me = needAdmin(c);
  const reason = String(c.body.reason ?? '').trim().slice(0, 200);
  if (!reason) throw new ApiErr('bad_request');
  let aid = Number(c.body.audio) || 0; const cid = Number(c.body.comment) || 0;
  if (!aid && !cid && c.body.ref) aid = Number(refToId(c.body.ref)) || 0;
  if (cid) {
    const cm = await one('select id, owner from comments where id=$1', [cid]);
    if (!cm) throw new ApiErr('not_found', 404);
    await q('delete from comments where id=$1', [cid]);
    await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'takedown_comment',$2,$3,$4)`, [cm.owner, me.id, reason, now()]);
    pushLater(Number(cm.owner), 'takedown_comment', Number(me.id), reason);
    await q(`update reports set status='done' where target_comment=$1`, [cid]);
  } else if (aid) {
    const a = await one('select id, owner from audios where id=$1', [aid]);
    if (!a) throw new ApiErr('not_found', 404);
    await q('update audios set hidden=true where id=$1', [aid]);
    await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'takedown_post',$2,$3,$4)`, [a.owner, me.id, reason, now()]);
    pushLater(Number(a.owner), 'takedown_post', Number(me.id), reason);
    await q(`update reports set status='done' where target_audio=$1`, [aid]);
  } else throw new ApiErr('bad_request');
  await q('insert into admin_log(admin, action, target_audio, reason, created) values ($1,$2,$3,$4,$5)', [me.id, cid ? 'takedown_comment' : 'takedown_post', aid || null, reason, now()]).catch(() => {});
  return { ok: true };
});
route('POST', /^\/admin\/ban$/, async (c) => {
  const me = needAdmin(c);
  const o = await one('select id, username, role from users where username=$1', [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  if (Number(o.id) === Number(me.id) || o.role === 'admin') throw new ApiErr('forbidden', 403);
  const unban = c.body.unban === true;
  await q('update users set status=$2 where id=$1', [o.id, unban ? 'active' : 'banned']);
  if (!unban) await q('delete from sessions where user_id=$1', [o.id]).catch(() => {});
  await q('insert into admin_log(admin, action, reason, created) values ($1,$2,$3,$4)', [me.id, unban ? 'unban' : 'ban', `@${o.username}: ${String(c.body.reason ?? '').slice(0, 160)}`, now()]).catch(() => {});
  return { ok: true };
});
route('GET', /^\/admin\/content$/, async (c) => {
  needAdmin(c);
  const qs = String(c.query.q ?? '').toLowerCase().replace(/[\\%_]/g, '').slice(0, 40);
  if (c.query.kind === 'comment') {
    const r = await many(`select c.id, c.body, u.username from comments c join users u on u.id=c.owner where ($1='' or lower(c.body) like $2 or u.username like $2) order by c.id desc limit 40`, [qs, `%${qs}%`]);
    return { items: r.map((x) => ({ id: Number(x.id), user: x.username, text: String(x.body ?? '').slice(0, 160) })) };
  }
  const r = await many(`select a.id, a.descr, a.hidden, u.username from audios a join users u on u.id=a.owner where ($1='' or lower(a.descr) like $2 or u.username like $2) order by a.id desc limit 40`, [qs, `%${qs}%`]);
  return { items: r.map((x) => ({ id: Number(x.id), user: x.username, text: String(x.descr ?? '').slice(0, 160), taken_down: !!x.hidden })) };
});
route('GET', /^\/admin\/pins$/, async (c) => {
  needAdmin(c);
  const rows = await many(`${AUD_SQL} where a.pin_until > ${now()} and not a.hidden order by a.pin_at desc limit 20`, [0]);
  return { items: rows.map(av) };
});
/** Sematkan/lepas post (hanya post publik) di Hups, dengan lama bebas (menit). */
route('POST', /^\/admin\/pin$/, async (c) => {
  const me = needAdmin(c);
  let aid = Number(c.body.audio) || 0;
  if (!aid && c.body.ref) aid = Number(refToId(c.body.ref)) || 0;
  const a = aid ? await one('select id, rand, hidden, pending from audios where id=$1', [aid]) : null;
  if (!a) throw new ApiErr('not_found', 404);
  if (c.body.unpin === true) { await q('update audios set pin_until=0, pin_at=0 where id=$1', [aid]); return { ok: true, pinned: false }; }
  if (a.hidden || a.pending || !String(a.rand).split(',').includes('public')) throw new ApiErr('pin_public_only', 400);
  const mins = Number(c.body.minutes);
  if (!Number.isFinite(mins) || mins <= 0) throw new ApiErr('bad_request');
  const until = now() + Math.min(mins, 525600 * 5) * 60000;
  await q('update audios set pin_until=$2, pin_at=$3 where id=$1', [aid, until, now()]);
  await q('insert into admin_log(admin, action, target_audio, reason, created) values ($1,$2,$3,$4,$5)', [me.id, 'pin', aid, String(mins), now()]).catch(() => {});
  return { ok: true, pinned: true, until };
});

route('PUT', /^\/admin\/badge$/, async (c) => {
  const me = needAdmin(c);
  const o = await one(`select id, username, badge from users where username=$1`, [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  const b = c.body.badge === null || c.body.badge === '' || c.body.badge === undefined ? null : String(c.body.badge);
  if (b !== null && !BADGES.includes(b)) throw new ApiErr('bad_badge');
  await q('update users set badge=$2, verified=$3 where id=$1', [o.id, b, b !== null]);
  if (b && b !== o.badge) { await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'badge',$2,$3,$4)`, [o.id, me.id, b, now()]); pushLater(Number(o.id), 'badge', Number(me.id), ''); }
  return { ok: true, username: o.username, badge: b };
});
// ---------- paket, kuota, token ----------
route('GET', /^\/me\/plan$/, async (c) => PL.planStatus(c.need()));
route('POST', /^\/me\/plan\/request$/, async (c) => {
  const u = c.need();
  await hit(`plr:${u.id}`, 20, 3600);
  return PL.createRequest(u, String(c.body.kind ?? ''), String(c.body.item ?? ''));
});
route('GET', /^\/pay\/qr$/, async (c) => {
  const u = c.need();
  if (!(await PL.isBeta(u)) || (await PL.kvGet('pay_qr_on', '0')) !== '1') throw new ApiErr('not_found', 404);
  const key = await PL.kvGet('pay_qr_key', ''), mime = await PL.kvGet('pay_qr_mime', 'image/png');
  if (!key) throw new ApiErr('not_found', 404);
  const b = await getAudio('mongo', key);
  return { binary: b, mime, cache: 'private, no-store' };
});
const reqView = async (r) => { const us = await one('select username, name from users where id=$1', [r.user_id]); return { id: Number(r.id), user: us?.username, name: us?.name, kind: r.kind, item: r.item, status: r.status, price: Number(r.price), created: Number(r.created), decided: r.decided ? Number(r.decided) : null }; };
route('GET', /^\/admin\/plans$/, async (c) => {
  needAdmin(c);
  const pend = await many(`select * from sub_requests where status='pending' order by id`);
  const done = await many(`select * from sub_requests where status<>'pending' order by id desc limit 30`);
  const subs = await many(`select s.*, u.username from subs s join users u on u.id=s.user_id order by s.end_at desc limit 100`);
  return {
    requests: await Promise.all(pend.map(reqView)), history: await Promise.all(done.map(reqView)),
    catalog: (await PL.catalogList(true)).map((r) => ({ ...PL.priceView(r), next_price: r.next_price === null ? null : Number(r.next_price) })),
    beta: await PL.betaList(), public: (await PL.kvGet('plan_public', '0')) === '1', popup: (await PL.kvGet('plan_popup', '1')) === '1', qr_on: (await PL.kvGet('pay_qr_on', '0')) === '1', qr_has: !!(await PL.kvGet('pay_qr_key', '')),
    subs: subs.map((x) => ({ user: x.username, plan: x.plan, start_at: Number(x.start_at), end_at: Number(x.end_at), active: Number(x.end_at) > now() })),
  };
});
route('POST', /^\/admin\/plans\/requests\/(\d+)\/(approve|reject)$/, async (c, m) => { needAdmin(c); return PL.decide(m[1], m[2] === 'approve'); });
route('PUT', /^\/admin\/plans\/catalog\/([a-z0-9_]{2,30})$/, async (c, m) => {
  needAdmin(c);
  const r = await one('select * from catalog where key=$1', [m[1]]);
  if (!r) throw new ApiErr('not_found', 404);
  const b = c.body, n = (v, d) => (v === undefined ? d : Math.max(0, Math.floor(Number(v)) || 0));
  const next = b.next_price === undefined ? r.next_price : (b.next_price === null || b.next_price === '' ? null : n(b.next_price, 0));
  await q('update catalog set label=$2, quota=$3, tokens=$4, amount=$5, price=$6, discount=$7, next_price=$8, active=$9 where key=$1',
    [m[1], b.label === undefined ? r.label : String(b.label).slice(0, 40) || r.label, n(b.quota, r.quota), n(b.tokens, r.tokens), n(b.amount, r.amount), n(b.price, Number(r.price)), n(b.discount, Number(r.discount)), next, b.active === undefined ? r.active : !!b.active]);
  return { ok: true };
});
route('PUT', /^\/admin\/plans\/beta$/, async (c) => {
  needAdmin(c);
  const list = [...new Set((Array.isArray(c.body.users) ? c.body.users : []).map((x) => String(x).trim().toLowerCase().replace(/^@/, '')).filter((x) => UN.test(x)))].slice(0, 500);
  await PL.kvSet('beta_users', list.join(','));
  return { ok: true, beta: list };
});
route('PUT', /^\/admin\/plans\/launch$/, async (c) => {
  needAdmin(c);
  if (c.body.public !== undefined) await PL.kvSet('plan_public', c.body.public === true ? '1' : '0');
  if (c.body.popup !== undefined) await PL.kvSet('plan_popup', c.body.popup === true ? '1' : '0');
  return { ok: true };
});
route('POST', /^\/admin\/plans\/grant$/, async (c) => {
  needAdmin(c);
  const o = await one('select id from users where username=$1', [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  const plan = String(c.body.plan ?? '');
  if (plan === 'free') { await q('delete from subs where user_id=$1', [o.id]); await q(`update users set badge=null, verified=false where id=$1 and badge='purple'`, [o.id]); return { ok: true }; }
  await PL.applyPlan(o.id, plan);
  return { ok: true };
});
route('PUT', /^\/admin\/plans\/qr$/, async (c) => { needAdmin(c); await PL.kvSet('pay_qr_on', c.body.on ? '1' : '0'); return { ok: true }; });
route('POST', /^\/admin\/plans\/qr$/, async (c) => {
  needAdmin(c);
  const raw = await readBody(c.req, 3 * 1024 * 1024 + 1);
  const mime = imageMime(raw);
  if (!raw.length || !mime) throw new ApiErr('bad_file');
  const old = await PL.kvGet('pay_qr_key', '');
  const key = await putAudio('mongo', raw, mime);
  await PL.kvSet('pay_qr_key', key); await PL.kvSet('pay_qr_mime', mime);
  if (old) await delAudio('mongo', old).catch(() => {});
  return { ok: true };
});
route('DELETE', /^\/admin\/plans\/qr$/, async (c) => {
  needAdmin(c);
  const old = await PL.kvGet('pay_qr_key', '');
  await PL.kvSet('pay_qr_key', ''); await PL.kvSet('pay_qr_on', '0');
  if (old) await delAudio('mongo', old).catch(() => {});
  return { ok: true };
});

route('POST', /^\/ddouq\/admin\/grant$/, async (c) => {
  needAdmin(c);
  const o = await one(`select id from users where username=$1 and status='active'`, [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  const ph = await PH.ddouqUser();
  const told = async (type) => { if (!ph) return; await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,$2,$3,'',$4)`, [o.id, type, ph.id, now()]); pushLater(Number(o.id), type, Number(ph.id), ''); };
  if (c.body.revoke === true) { const had = await PH.accessOf(o.id); await q('delete from ddouq_access where user_id=$1', [o.id]); if (had) await told('ddouq_revoked'); return { ok: true }; }
  const had0 = await PH.accessOf(o.id);
  const lim = c.body.lim === null || c.body.lim === undefined || c.body.lim === '' ? null : Math.max(1, Math.min(10000, Number(c.body.lim) | 0));
  await q(`insert into ddouq_access(user_id, granted, exempt, lim) values ($1,$2,$3,$4) on conflict (user_id) do update set exempt=$3, lim=$4`, [o.id, now(), c.body.exempt === true, lim]);
  if (!had0) await told('ddouq_granted');
  return { ok: true };
});

/** Tag @ddouq di post/komentar: jawab sebagai komentar (hanya bila pengirim punya akses). */
const PH_TAG = /(^|[^a-z0-9_])@(?:ddouq|ddouq)(?![a-z0-9_])/i;
/** Tag @ddouq hanya untuk akun yang diberi izin admin; tanpa izin ditolak sebelum apa pun disimpan. */
async function needddouqTag(u, text) { if (PH_TAG.test(String(text ?? '')) && u.username !== PH.PH_USER && !(await PH.accessOf(u.id))) throw new ApiErr('ddouq_locked', 403); }
async function ddouqReply(u, postId, parentId, text, free = false) {
  let ph = null, cid = 0;
  try {
    ph = await PH.ddouqUser(); if (!ph || Number(u.id) === Number(ph.id)) return;
    const post = await one(`select a.id, a.rand, a.body, a.body_key, a.descr, a.unlock_at, a.lock_parts, o.username ou from audios a join users o on o.id=a.owner where a.id=$1`, [postId]);
    if (!post) return;
    if (lockedOf(post).length) { post.body = null; post.body_key = null; post.descr = ''; } // isi yang digembok tidak boleh dibaca AI
    const clean = String(text).replace(/@(?:ddouq|ddouq)(?![a-z0-9_])/ig, '').trim() || 'halo';
    // balasan langsung muncul sebagai komentar "sedang mikir/mencari" (animasi), lalu diisi saat jawaban jadi
    cid = Number((await one(`insert into comments(post_id, owner, parent, body, body_len, pending, n_audio, created, ph_state) values ($1,$2,$3,'',0,false,0,$4,'run:mikir') returning id`, [postId, ph.id, parentId, now()])).id);
    const label = (st) => { const x = st[st.length - 1]; return x ? `run:${x.k}|${x.t}`.slice(0, 120) : 'run:mikir'; };
    const ctx = [await PH.buildThread(Number(postId)), await PH.buildContext(clean.slice(0, PH.PH_MAX_IN))].filter(Boolean).join('\n');
    const priv = !String(post.rand || 'public').split(',').includes('public');
    let reply, links = [];
    try {
      const r = await PH.askFull(u.id, clean, { ctx, allowId: Number(postId), who: `@${u.username}`, where: 'komentar', priv, free, onStep: (st) => { q('update comments set ph_state=$2 where id=$1', [cid, label(st)]).catch(() => {}); } });
      reply = r.reply; links = r.links;
    } catch (e) { if (e.code === 'ddouq_limit') reply = PH.LIMIT_LINES[Math.floor(Math.random() * PH.LIMIT_LINES.length)]; else throw e; }
    const web = links.filter((x) => !/hulhup\.my\.id\/p\//.test(x)), hul = links.find((x) => /hulhup\.my\.id\/p\//.test(x));
    const body = (reply + (hul && !priv && /\b(post|ini|itu)\b/i.test(reply) ? `\n${hul}` : '') + (web.length ? '\n' + web.slice(0, 3).join('\n') : '')).slice(0, 4000);
    await tx(async (t) => {
      await t.query(`update comments set body=$2, body_len=$3, ph_state='', created=$4 where id=$1`, [cid, body, body.length, now()]);
      await notify(t, Number(u.id), parentId ? 'reply' : 'comment', Number(ph.id), Number(postId), reply.slice(0, 80), Number(cid));
    });
    await recount(postId);
  } catch (e) { if (cid) await q('delete from comments where id=$1', [cid]).catch(() => {}); }
}

/** Diagnostik internal hanya untuk pemegang CRON_SECRET. */
function cronOk(req, url) {
  const k = process.env.CRON_SECRET; if (!k) return false;
  const got = Buffer.from(String(req.headers.authorization || '').replace('Bearer ', '') || String(url.searchParams.get('key') || ''));
  const ka = Buffer.from(k);
  return got.length === ka.length && timingSafeEqual(got, ka);
}

export async function handle(req, url) {
  const m0 = req.method;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/cron/sweep') return { ok: true, ...(await sweep(true)) };
  if (path === '/cron/reminder') {
    const k = process.env.CRON_SECRET, got = String(req.headers.authorization || '').replace('Bearer ', '') || url.searchParams.get('key');
    const ga = Buffer.from(String(got)), ka = Buffer.from(String(k || ''));
    if (!k || ga.length !== ka.length || !timingSafeEqual(ga, ka)) throw new ApiErr('unauthorized', 401);
    return { ok: true, ...(await pushReminders()) };
  }
  if (path === '/' || path === '/health') { if (url.searchParams.get('warm')) await one('select 1 as x'); if (url.searchParams.get('push') && cronOk(req, url)) return { ok: true, push: await pushDiag() }; return { ok: true, service: 'hulhup-api' }; }
  if (path === '/deks/selftest') { if (!cronOk(req, url)) throw new ApiErr('not_found', 404); return runSelfTest(); }
  await ensureOfficial();
  if (process.env.PGLITE) await sweep().catch(() => {}); else PH.later(sweep().catch(() => {})); // pekerjaan berkala tidak menahan respons pengguna
  const me = await authUser(req);
  const ip = ipOf(req);
  if (!/^\/users\/[a-z0-9_]+\/(avatar|cover)$/.test(path)) await hit(`ip:${ip}`, 600, 60); // foto profil di-cache lama; tidak dihitung agar daftar panjang tidak terblokir
  const query = Object.fromEntries(url.searchParams);
  const ctx = { req, me, ip, query, today: todayOf(req), body: {}, need() { if (!me) throw new ApiErr('unauthorized', 401); return me; } };
  for (const [method, re, fn] of routes) {
    if (method !== m0) continue;
    const m = re.exec(path);
    if (!m) continue;
    if (['POST', 'PATCH', 'PUT'].includes(m0) && String(req.headers['content-type'] || '').includes('json')) {
      const raw = await readBody(req, /^\/(posts|comments)/.test(path) ? 1024 * 1024 : 64 * 1024);
      try { ctx.body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch { throw new ApiErr('bad_file'); }
      if (typeof ctx.body !== 'object' || ctx.body === null || Array.isArray(ctx.body)) ctx.body = {};
    }
    try { return await fn(ctx, m); } catch (e) {
      if (e && typeof e.code === 'string' && /^22/.test(e.code)) throw new ApiErr('bad_request', 400); // masukan tak valid untuk tipe kolom
      throw e;
    }
  }
  throw new ApiErr('not_found', 404);
}
