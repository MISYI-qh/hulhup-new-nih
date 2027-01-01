// Hulhup API: akun, audio acak dengan filter ketat, hubungan dua pihak, notifikasi.
// Semua izin ditegakkan di sini. Tidak ada endpoint admin: moderasi hanya lewat database.
import { preview, imgUrlOf, fetchImage } from './preview.js';
import { q, one, many, tx } from './db.js';
import { redisIncr } from './redis.js';
import { sendMail } from './mail.js';
import { ApiErr, now, sha, dayStr, okBirth, ageOf, MIN_AGE, okEmail, imageMime, audioMime, videoMime, readBody } from './util.js';
import { storeFor, putAudio, getAudio, delAudio } from './blobs.js';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import * as PH from './ddouq.js';
import { checkOne } from './turncheck.js';
import { OFFICIAL_IMG } from './official_assets.js';
import { refToId } from './phtools.js';
import { pushLater, pushDiag, pushReminders, vapid } from './push.js';
import { deksImage, deksAudio, deksVideo, brief } from './deks/index.js';
import * as PL from './quota.js';
import { streakOf, checkinStreak, parseAud, audPlan, relAllows, followAllows, place, hasToken, isPub, openGate, hupsScore, kocok, perluKunci } from './filter.js';
import { jadwalBaru, jadwalUbah, lockedOf, masaAktif, tayangSekarang, sematanSampai, aturanSorot, SAPU, HITUNG, putarDihitung, aturanPilih } from './waktu.js';
import { runSelfTest } from './deks/selftest.js';

const MEDIA_WINDOW = 14 * 86400e3, MAX_MEDIA = 4 * 1024 * 1024, MAX_PHOTO = 4 * 1024 * 1024, MAX_VIDEOS = 30; // foto/video: 1 jatah per 2 minggu untuk seluruh akun, file sudah dikompres klien
// Batas badan permintaan Vercel 4,5 MB: berkas dikompres di perangkat, yang disimpan maks 4 MB (±15 menit audio 32 kbps). Durasi bebas.
const MAX_IMG = 4 * 1024 * 1024, MAX_AUDIO = 4 * 1024 * 1024, MAX_SECS = 6 * 3600;
const MAKS_AUDIO_SECS = 300; // audio post dan Jeyp maksimal 5 menit (+1 detik toleransi pembulatan)
const cekDurasi = (v) => { if (parseInt(v, 10) > MAKS_AUDIO_SECS + 1) throw new ApiErr('audio_max', 400); };
const secsOf = (v) => Math.min(MAX_SECS, Math.max(1, parseInt(v, 10) || 1));
/** Potongan yang diputar (ms) dari berkas berdurasi `secs`; berkas aslinya tidak diubah. null = utuh. */
function okClip(from, to, secs) {
  if (from === undefined && to === undefined) return null;
  const end = secs * 1000, f = Number(from), t = Math.min(Number(to), end);
  if (!Number.isInteger(f) || !Number.isInteger(t) || f < 0 || t - f < 1000) throw new ApiErr('bad_clip');
  return f === 0 && t >= end ? null : [f, t];
}
const clipSecs = (c) => Math.max(1, Math.round((c[1] - c[0]) / 1000));
const MAX_PACK = 4 * 1024 * 1024 + 400 * 1024; // paket foto profil + berkas asli untuk Deks (batas badan Vercel 4,5 MB)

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
  const cepat = await redisIncr(`rl:${key}:${windowSec}:${win}`, windowSec * 2); // Redis bila ada
  if (cepat !== null) { if (cepat > limit) throw new ApiErr('rate_limited', 429); return; }
  const r = await one(
    `insert into rate_hits(k, win, n) values ($1, $2, 1) on conflict (k, win) do update set n = rate_hits.n + 1 returning n`,
    [key, win]);
  if (r.n > limit) throw new ApiErr('rate_limited', 429);
  if (Math.random() < 0.01) q('delete from rate_hits where win < $1', [Math.floor(now() / 1000 / 60) - 1440]).catch(() => {});
}

// ---------- audiens ----------
const FOLLOW = (a, b) => `exists(select 1 from follows x where x.src=${a} and x.dst=${b})`;

// Aturan filternya ada di Rust (filter-rs); di sini hanya pengambilan data.
const audList = (s) => String(s || 'public').split(',').filter(Boolean);
/** Filter dari query: daftar valid, kalau kosong 'public'. */
const filterOf = (x) => parseAud(x, true, false, false) ?? 'public';

/** Apakah pemirsa boleh melihat sesuatu berdasarkan audiens pemilik (boleh banyak; untuk profil/hubungan). */
async function canSee(mode, ownerId, viewerId, self = true) {
  const plan = audPlan(mode);
  if (plan.open) return true;
  viewerId = Number(viewerId) || 0; ownerId = Number(ownerId);
  if (!viewerId) return false;
  if (viewerId === ownerId) return self;
  if (plan.rel) {
    const r = await one(`select a, type, la, lb from rels where status='active' and ((a=$1 and b=$2) or (a=$2 and b=$1))`, [viewerId, ownerId]);
    if (r && relAllows(mode, r.type, Number(r.a) === ownerId ? r.la : r.lb)) return true;
  }
  if (plan.follow) {
    const r = await one(`select ${FOLLOW('$1', '$2')} as fol, ${FOLLOW('$2', '$1')} as ing`, [viewerId, ownerId]);
    if (followAllows(mode, r.fol, r.ing)) return true;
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
const avUrl = (u) => (u.av_ver > 0 && u.status !== 'banned' ? `/users/${u.username}/avatar?v=${u.av_ver}` : null);
const cvUrl = (u) => (u.cv_ver > 0 && u.status !== 'banned' ? `/users/${u.username}/cover?v=${u.cv_ver}` : null);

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
    avatar: avUrl(u), avatar_ai: u.av_ver > 0 && u.av_ai === true && !OFFICIAL.includes(u.username), avatar_ai_kind: u.av_ver > 0 && u.av_ai === true && !OFFICIAL.includes(u.username) ? (u.av_ai_kind || 'made') : '', cover: cvUrl(u), taps: mine ? Number(u.taps) : 0, pvis: mine ? u.pvis : '', rvis: mine ? (u.rvis || 'public') : '', dvis: mine ? (u.dvis || 'public') : '',
    streak: streakOf(u, today), days: mine ? u.days : 0,
    followers: u.followers, following: u.following, audios: r.audios, is_following: r.isf, is_me: mine, verified: u.verified,
    labels: mine ? (await many('select id, name from rel_labels where owner=$1 order by lower(name)', [u.id])).map((x) => ({ id: Number(x.id), name: x.name })) : undefined,
  };
}

/** Rencana berkas satu post: 'bgm' (maks 1, selalu paling depan), 'audio' (maks 5), 'image' (maks sisa kuota foto, 3/minggu). Tersimpan di audios.plan. */
const PLAN_AUDIO_MAX = 5, PLAN_MAX = 9;
function parsePlan(b, legacy) {
  if (!Array.isArray(b.files)) return legacy;
  const k = b.files.map((x) => (x === 'image' || x === 'bgm' || x === 'audio' ? x : null));
  if (k.includes(null) || k.length > PLAN_MAX) throw new ApiErr('bad_request');
  const nb = k.filter((x) => x === 'bgm').length, na = k.filter((x) => x === 'audio').length, ni = k.filter((x) => x === 'image').length;
  if (nb > 1 || na > PLAN_AUDIO_MAX || ni > PL.PHOTOS_PER_WEEK) throw new ApiErr('too_many_files', 400);
  return [...k.filter((x) => x === 'bgm'), ...k.filter((x) => x !== 'bgm')];
}
/** Jenis tiap berkas post: dari plan; post lama (tanpa plan) semua berkas sejenis. */
function planOf(a) {
  if (a.plan) return String(a.plan).split(',').filter(Boolean);
  const n = Number(a.n_audio ?? 1), k = a.kind === 'image' || a.kind === 'video' ? a.kind : 'audio';
  return Array.from({ length: n }, (_, i) => (k === 'audio' && a.bgm === true && i === (a.bgm_idx || 0) ? 'bgm' : k));
}
const kindOfPlan = (pl) => { const im = pl.filter((x) => x === 'image').length; return im && im === pl.length ? 'image' : im ? 'mixed' : 'audio'; };

const AUD_SQL = `select a.hidden, a.takedown_at, a.takedown_reason, (select ap.status from appeals ap where ap.kind='post' and ap.target=a.id order by ap.id desc limit 1) appeal, a.plan, a.file_gone, a.bgm_gone, a.id, a.descr, a.secs, a.pprof, a.rand, a.created, a.likes, a.plays, a.views, a.owner, a.body_len, a.in_rand, a.in_hups, a.n_audio, a.comments, a.bgm, a.bgm_idx, a.in_jeyp, a.jeyp_at, a.topic, a.media, a.ai, a.ai_kind, a.ptag, a.kind, a.ai_comment, a.ai_view, a.expires_at, a.pin_until, a.sched_at, a.unlock_at, a.lock_parts, a.edited_at, a.body btext, u.username ou, u.name oname, u.av_ver oav, u.av_ai oai, u.av_ai_kind oaik, u.verified ov, u.pvis opvis, a.bgm_src, a.blur, a.clips, (select ow.username from jeyp sj join users ow on ow.id=sj.owner where sj.id=a.bgm_src) bgm_by, (select tj.title from jeyp tj where tj.id=a.bgm_src) bgm_title,
  exists(select 1 from likes l where l.audio_id=a.id and l.user_id=$1) liked, exists(select 1 from saves sv where sv.post_id=a.id and sv.user_id=$1) saved from audios a join users u on u.id=a.owner`;

const av = (a) => avx(a, false); // jangan teruskan indeks map() sebagai reveal
const LOCK_PARTS = ['text', 'audio', 'media', 'poll'];
function avx(a, reveal) {
  if (a.hidden && a.takedown_at) a = { ...a, descr: '', body_len: 0, n_audio: 0, plan: null, media: null, poll: null, url: '', clips: null, to_users: null, taken: { at: Number(a.takedown_at), reason: a.takedown_reason || '', appeal: a.appeal || '' } };
  const na = a.n_audio ?? 1, plan = planOf(a);
  const lk = reveal ? [] : lockedOf(a);
  const hideText = lk.includes('text'), hideMedia = lk.includes('media');
  const gone = a.file_gone === true, bgmGone = a.bgm_gone === true;
  const cl = a.clips || {};
  const hideK = (k) => lk.includes(k === 'image' || k === 'video' ? 'media' : 'audio');
  const files = gone ? [] : Array.from({ length: na }, (_, i) => ({ k: plan[i] || 'audio', i }))  .filter((x) => !hideK(x.k) && !(bgmGone && x.k === 'bgm')).map(({ k, i }) => ({ url: `/audios/${a.id}/file${i ? `?i=${i}` : ''}`, secs: cl[i] ? clipSecs(cl[i]) : i === 0 ? a.secs : 0, ...(cl[i] ? { from: cl[i][0], to: cl[i][1] } : {}), kind: k === 'image' || k === 'video' ? k : 'audio', bgm: k === 'bgm' }));
  const hideFiles = !files.length && na > 0;
  return {
    takedown: a.taken, unlock_at: Number(a.unlock_at || 0), lock: String(a.lock_parts || '').split(',').filter((x) => LOCK_PARTS.includes(x)), hidden: lk,
    id: Number(a.id), gone, kind: a.plan ? kindOfPlan(plan) : (a.kind || 'audio'), ptag: a.ptag === true, ai_comment: a.ai_comment !== false, ai_view: a.ai_view !== false, desc: hideText ? '' : a.descr, secs: cl[0] ? clipSecs(cl[0]) : a.secs, popup: true, vis: 'public', url: files.length ? files[0].url : '', pprof: a.pprof, rand: a.rand,
    created: Number(a.created), edited: a.edited_at ? Number(a.edited_at) : 0, likes: a.likes, plays: a.plays || 0, views: a.views || 0, liked: a.liked, owner: a.ou, owner_name: a.oname,
    owner_avatar: a.oav > 0 ? `/users/${a.ou}/avatar?v=${a.oav}` : null, owner_avatar_ai: a.oav > 0 && a.oai === true && !OFFICIAL.includes(a.ou), owner_avatar_ai_kind: a.oav > 0 && a.oai === true && !OFFICIAL.includes(a.ou) ? (a.oaik || 'made') : '', ai: a.ai === true, ai_kind: a.ai === true ? (a.ai_kind || 'made') : '', owner_verified: a.ov,
    long: !hideText && Number(a.body_len || 0) > String(a.descr || '').length, in_rand: a.in_rand !== false, in_hups: a.in_hups === true,
    files, comments: a.comments || 0, saved: a.saved === true,
    blur: hideText ? '' : (a.blur || ''), bgm_by: a.bgm_by || '', bgm_title: a.bgm_title || '', bgm_src: a.bgm_src ? Number(a.bgm_src) : 0, bgm_gone: bgmGone, in_jeyp: a.in_jeyp === true, jeyp_at: Number(a.jeyp_at || 0), topic: hideText ? '' : String(a.topic || ''),
    bgm: !bgmGone && (a.plan ? plan.includes('bgm') : a.bgm === true) && !hideFiles, bgm_idx: Math.max(0, plan.indexOf('bgm')), text: hideText ? null : (a.btext ?? null),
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
  const ids = items.filter((p) => p.owner === me.username && hasToken(p.rand, 'accounts')).map((p) => p.id);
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

// Akun yang diblokir: tetap masuk dan bisa melihat, tetapi tidak bisa berbuat apa-apa selain ini.
const BAN_TUTUP_BACA = /^\/(random|hups|search|jeyp|media-slot)(\/|$)|^\/posts\/\d+|^\/audios\//;
const BAN_BOLEH_TULIS = /^\/(logout|appeals|clientlog|notifications\/delete)$|^\/me\/(push|password|logout-others)$|^\/me\/sessions\/|^\/me$|^\/chats\/[a-z0-9_]+\/(read|saved)$|^\/admin\//;
function bolehDiblokir(method, path) {
  if (method === 'GET' || method === 'HEAD') return !BAN_TUTUP_BACA.test(path);
  if (path === '/me') return method === 'DELETE';
  return BAN_BOLEH_TULIS.test(path);
}

async function authUser(req) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!t || t.length > 200) return null;
  const u = await one(`select u.*, s.last_seen as sess_seen from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires>$2`, [sha(t), now()]);
  if (!u) return null;
  if (now() - Number(u.sess_seen) > 5 * 60 * 1000) await q('update sessions set last_seen=$2 where token_hash=$1', [sha(t), now()]);
  return u; // akun diblokir tetap masuk, tetapi dibatasi (lihat bolehDiblokir)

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

const DUMMY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

// ---------- penangan ----------
const routes = [];
const route = (method, re, fn) => routes.push([method, re, fn]);

// Masuk dan daftar dikerjakan layanan Rust (AUTH_RS_URL = alamat dasar, mis. https://hulhup-auth.vercel.app/v1).
async function rustAuth(path, c, body) {
  const base = process.env.AUTH_RS_URL, secret = process.env.AUTH_RS_SECRET;
  if (!base || !secret) throw new ApiErr('auth_unavailable', 503);
  let r, j;
  try {
    r = await fetch(base.replace(/\/+$/, '') + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-auth-secret': secret }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ ...body, ip: c.ip, device: deviceOf(c.req) }) });
    j = await r.json().catch(() => null);
  } catch (e) { console.error('auth_rs_down', e.message); throw new ApiErr('auth_unavailable', 503); }
  if (!j) { console.error('auth_rs_bad_body', r.status); throw new ApiErr('auth_unavailable', 503); }
  if (!r.ok) {
    if (r.status >= 500 || r.status === 401 && j.error === 'unauthorized') { console.error('auth_rs_fail', r.status, String(j.error || '').slice(0, 160)); throw new ApiErr('auth_unavailable', 503); }
    throw new ApiErr(j.error || 'server_error', r.status);
  }
  return j;
}

const escHtml = (x) => String(x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const codeMail = (name, code, intro, note) => `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#1b1b1f"><img src="https://hulhup.my.id/icons/Icon-192.png" width="56" height="56" alt="Hulhup" style="border-radius:14px;display:block;margin-bottom:16px"><p>Halo${name ? ' ' + escHtml(name) : ''},</p><p>${escHtml(intro)}</p><p style="font-size:32px;letter-spacing:6px;font-weight:bold;margin:12px 0">${escHtml(code)}</p><p>Berlaku 10 menit dan hanya bisa dipakai sekali. Jika bukan kamu yang meminta, abaikan email ini.</p>${note ? `<p style="color:#6b6b73;font-size:13px">${escHtml(note)}</p>` : ''}</div>`;

// Kode verifikasi email untuk pendaftaran (Rust membuat/menyimpan kode, email dikirim dari sini).
route('POST', /^\/register\/code$/, async (c) => {
  const j = await rustAuth('/register/code', c, { email: String(c.body.email ?? '') });
  const { to, code } = j.mail;
  try { await sendMail({ to, subject: `Kode verifikasi email Hulhup: ${code}`, html: codeMail('', code, 'Kode untuk memverifikasi email saat mendaftar di Hulhup:', ''), text: `Halo,\n\nKode untuk memverifikasi email saat mendaftar di Hulhup: ${code}\nBerlaku 10 menit dan hanya bisa dipakai sekali. Jika bukan kamu yang meminta, abaikan email ini.` }); }
  catch (e) { console.error('mail_fail', e.message); throw new ApiErr('mail_failed', 502); }
  return { ok: true };
});

route('POST', /^\/register$/, async (c) => {
  const b = c.body;
  const j = await rustAuth('/register', c, { name: String(b.name ?? ''), username: String(b.username ?? ''), password: String(b.password ?? ''), birth: String(b.birth ?? ''), email: String(b.email ?? ''), email_code: String(b.email_code ?? ''), slot: b.slot ? String(b.slot).slice(0, 10) : null });
  const u = await one('select * from users where id=$1', [j.user_id]);
  return { token: j.token, user: await uv(u, u, c.today) };
});

route('POST', /^\/login$/, async (c) => {
  const j = await rustAuth('/login', c, { username: String(c.body.username ?? ''), password: String(c.body.password ?? '') });
  const u = await one('select * from users where id=$1', [j.user_id]);
  return { token: j.token, user: await uv(u, u, c.today) };
});

// ---------- lupa kata sandi: kode 6 angka lewat email (Resend) ----------
route('POST', /^\/password\/forgot$/, async (c) => {
  const j = await rustAuth('/password/forgot', c, { id: String(c.body.id ?? '') });
  if (j.mail) { // Rust yang membuat dan menyimpan kode; email dikirim dari sini (kunci Resend hanya ada di backend ini)
    const { to, name, code } = j.mail;
    const html = codeMail(name, code, 'Kode untuk mengatur ulang kata sandi Hulhup kamu:', 'PENTING: kata sandi Hulhup bukan kata sandi email kamu.');
    try { await sendMail({ to, subject: `Kode pemulihan Hulhup: ${code}`, html, text: `Halo ${name},\n\nKode untuk mengatur ulang kata sandi Hulhup kamu: ${code}\nBerlaku 10 menit dan hanya bisa dipakai sekali. Jika bukan kamu yang meminta, abaikan email ini.\n\nPENTING: kata sandi Hulhup bukan kata sandi email kamu.` }); }
    catch (e) { console.error('mail_fail', e.message); throw new ApiErr('mail_failed', 502); }
  }
  return { ok: true }; // selalu ok agar akun tidak bisa ditebak
});
route('POST', /^\/password\/reset$/, async (c) => {
  await rustAuth('/password/reset', c, { id: String(c.body.id ?? ''), code: String(c.body.code ?? ''), new: String(c.body.new ?? '') });
  return { ok: true };
});

// ---------- masuk dengan Google + sesi: semuanya dikerjakan layanan Rust (verifikasi token, akun, sesi) ----------
const curHash = (c) => { const h = c.req.headers.authorization || ''; return h.startsWith('Bearer ') ? sha(h.slice(7)) : ''; };
const asUser = async (j, c) => { const u = await one('select * from users where id=$1', [j.user_id]); return { token: j.token, user: await uv(u, u, c.today) }; };

route('POST', /^\/auth\/google\/handoff$/, async (c) => rustAuth('/google/handoff', c, { token: String(c.body.token ?? ''), state: String(c.body.state ?? '') }));
route('POST', /^\/auth\/google\/claim$/, async (c) => rustAuth('/google/claim', c, { code: String(c.body.code ?? ''), state: String(c.body.state ?? '') }));
route('POST', /^\/auth\/google$/, async (c) => {
  const b = c.body;
  const j = await rustAuth('/google', c, { token: String(b.token ?? ''), name: b.name === undefined ? null : String(b.name), username: b.username === undefined ? null : String(b.username), birth: b.birth === undefined ? null : String(b.birth), slot: b.slot ? String(b.slot).slice(0, 10) : null });
  return j.need_signup ? j : asUser(j, c);
});
route('GET', /^\/me\/google$/, async (c) => rustAuth('/google/info', c, { user_id: Number(c.need().id) }));
route('POST', /^\/me\/google$/, async (c) => rustAuth('/google/link', c, { user_id: Number(c.need().id), token: String(c.body.token ?? '') }));
route('DELETE', /^\/me\/google$/, async (c) => rustAuth('/google/unlink', c, { user_id: Number(c.need().id) }));

route('POST', /^\/logout$/, async (c) => rustAuth('/session/logout', c, { cur: curHash(c) }));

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
  const base = `from audios a join users u on u.id=a.owner where ${place('acak', f)}`;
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
  // Acak di Rust: seluruh kandidat dikocok dengan OsRng, ambil yang teratas.
  const pool = await many(`select a.id ${base} and a.id <> all($2::bigint[])`, [vid, avoid]);
  if (!pool.length) return { taps, audio: null };
  const row = { id: kocok(pool.map((r) => Number(r.id)))[0] };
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
    users.push(...await many(`select * from users where ${place('cari_akun', terms.length)} order by (lower(username) like $${terms.length + 1}) desc, username limit 30`, [...terms.map((x) => '%' + esc(x) + '%'), esc(terms[0]) + '%']));
  }
  if (c.query.m === '1' && !(c.me && await PH.accessOf(c.me.id))) { for (let i = users.length - 1; i >= 0; i--) if (users[i].username === PH.PH_USER) users.splice(i, 1); }
  const vid = c.me ? Number(c.me.id) : 0;
  const rows = await many(`${AUD_SQL} where ${place('cari', now())} and ${place('cari_post', terms.length)} order by a.id desc limit 120`, [vid, ...terms.map((x) => '%' + esc(x) + '%')]);
  const audios = [];
  for (const a of rows) {
    if (await canOpen({ id: a.id, owner: a.owner, rand: a.rand, hidden: false, pending: false, ostatus: 'active', pvis: a.opvis }, vid)) audios.push(av(a));
    if (audios.length >= 40) break;
  }
  return { users: users.map(mini), audios };
});

async function unreadCounts(id) {
  const r = await one(`select count(*)::int u, count(*) filter (where type in ('like','follow','rel_req','rel_ok','comment','reply','mention','sent'))::int s from notifs where to_user=$1 and not seen`, [id]);
  const m = { n: await chatUnread(id) };
  return { unread: r.u, unread_social: r.s, unread_chat: m.n };
}

route('GET', /^\/me$/, async (c) => {
  const u = c.need();
  let banned;
  if (u.status !== 'active') {
    const ap = await one("select status from appeals where user_id=$1 and kind='account' order by id desc limit 1", [u.id]);
    banned = { reason: u.ban_reason || '', at: Number(u.banned_at || 0), appeal: ap?.status || '' };
  }
  return { user: { ...(await uv(u, c.me, c.today)), banned }, ...(await unreadCounts(c.me.id)) };
});

route('PATCH', /^\/me\/settings$/, async (c) => {
  const u = c.need();
  const pv = c.body.pvis === undefined ? u.pvis : parseAud(c.body.pvis, true), rv = c.body.rvis === undefined ? (u.rvis || 'public') : parseAud(c.body.rvis, true), dv = c.body.dvis === undefined ? (u.dvis || 'public') : parseAud(c.body.dvis, true);
  if (!pv || !rv || !dv) throw new ApiErr('bad_file');
  await ownLabels(u.id, pv + ',' + rv + ',' + dv);
  const r = await one('update users set pvis=$2, rvis=$3, dvis=$4 where id=$1 returning *', [u.id, pv, rv, dv]);
  return { user: await uv(r, r, c.today) };
});

route('POST', /^\/me\/checkin$/, async (c) => {
  const u = c.need(), today = c.today;
  const { isNew, streak, days, missed } = checkinStreak(u, today); // aturan streak di Rust
  if (isNew) {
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
  if (email !== (u.email || '') && u.email) throw new ApiErr('email_locked', 403); // email pemulihan yang sudah ada tidak boleh diganti tanpa verifikasi kode
  if (email && email !== (u.email || '') && await one('select 1 x from users where lower(email)=$1 and id<>$2 limit 1', [email, u.id])) throw new ApiErr('email_taken', 409);
  let r;
  try { r = await one('update users set name=$2, bio=$3, username=$4, birth=$5, email=$6 where id=$1 returning *', [u.id, name, bio, nu, birth, email || null]); }
  catch (e) { if (e.code === '23505') throw new ApiErr('username_taken', 409); throw e; }
  return { user: await uv(r, r, c.today) };
});

route('POST', /^\/me\/password$/, async (c) => {
  const u = c.need();
  const cur = curHash(c);
  await rustAuth('/password/change', c, { user_id: Number(u.id), old: String(c.body.old ?? ''), new: String(c.body.new ?? ''), cur });
  return { ok: true };
});

route('POST', /^\/me\/logout-others$/, async (c) => rustAuth('/session/logout-others', c, { user_id: Number(c.need().id), cur: curHash(c) }));
route('GET', /^\/me\/sessions$/, async (c) => rustAuth('/session/list', c, { user_id: Number(c.need().id), cur: curHash(c) }));
route('DELETE', /^\/me\/sessions\/([0-9a-f]{16})$/, async (c, m) => rustAuth('/session/delete', c, { user_id: Number(c.need().id), cur: curHash(c), sid: m[1] }));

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

route('GET', /^\/push\/key$/, async () => ({ key: vapid()?.publicKey || null }));

// Alamat langganan hanya boleh milik layanan push browser resmi, supaya server tidak bisa disuruh memanggil alamat sembarang.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
route('POST', /^\/me\/push\/web$/, async (c) => {
  const u = c.need();
  await hit(`wpush:${u.id}`, 30, 600);
  const endpoint = String(c.body.endpoint || '').slice(0, 800);
  let url; try { url = new URL(endpoint); } catch { throw new ApiErr('bad_request'); }
  if (url.protocol !== 'https:' || url.port || !PUSH_HOSTS.test(url.hostname)) throw new ApiErr('bad_request');
  if (c.body.on === false) { await q('delete from web_push where endpoint=$1 and user_id=$2', [endpoint, u.id]); return { ok: true }; }
  const p256dh = String(c.body.p256dh || ''), auth = String(c.body.auth || '');
  if (!/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,40}$/.test(auth)) throw new ApiErr('bad_request');
  await q(`insert into web_push(endpoint, user_id, p256dh, auth, lang, remind, created) values ($1,$2,$3,$4,$5,$6,$7) on conflict (endpoint) do update set user_id=$2, p256dh=$3, auth=$4, lang=$5, remind=$6`, [endpoint, u.id, p256dh, auth, c.body.lang === 'en' ? 'en' : 'id', c.body.remind !== false, now()]);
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

/** Buang sisa data milik akun/post yang sudah tidak ada (tabel tanpa kaskade). Aman dijalankan berulang. */
async function bersihSisa() {
  const gone = (t, col) => q(`delete from ${t} x where x.${col} is not null and not exists(select 1 from users u where u.id=x.${col})`);
  await Promise.all([
    gone('search_log', 'user_id'), gone('quota_use', 'user_id'), gone('photo_log', 'user_id'), gone('pw_reset', 'user_id'),
    q('update media_slot set started=0, owner=null, post=null where (owner is not null and not exists(select 1 from users u where u.id=owner)) or (post is not null and not exists(select 1 from audios a where a.id=post))'),
    q('delete from ddouq_pmem m where m.post_id<>0 and not exists(select 1 from audios a where a.id=m.post_id)'),
    q("delete from ddouq_media m where m.ref like 'p:%' and not exists(select 1 from audios a where 'p:'||a.id=m.ref)"),
    q('delete from admin_log l where l.target_audio is not null and not exists(select 1 from audios a where a.id=l.target_audio)'),
    q("delete from admin_log l where l.action in ('ban','unban') and not exists(select 1 from users u where l.reason like '@'||u.username||':%')"),
  ].map((p) => p.catch(() => {})));
}

route('DELETE', /^\/me$/, async (c) => {
  const u = c.need();
  const bl = await blobsOf('a.owner=$1', 'c.owner=$1 or c.post_id in (select id from audios where owner=$1)', [u.id]);
  const jb = await many('select store, blob_key from jeyp where owner=$1', [u.id]);
  bl.push(...jb.map((x) => ({ store: x.store, key: x.blob_key })));
  const mail = await one('select email from users where id=$1', [u.id]);
  await q('delete from users where id=$1', [u.id]); // semua data terkait ikut terhapus (CASCADE)
  if (mail?.email) await q('delete from email_codes where lower(email)=lower($1)', [mail.email]);
  await q('delete from ddouq_pmem where post_id=0'); // ingatan umum AI bisa memuat isi milik akun ini
  await bersihSisa();
  await Promise.all(bl.map((b) => delAudio(b.store, b.key)));
  await lepasBgm();
  return { ok: true };
});

route('GET', /^\/me\/liked$/, async (c) => {
  const u = c.need();
  const rows = await many(`${AUD_SQL} where ${place('disorot')} and exists(select 1 from likes l where l.audio_id=a.id and l.user_id=$1) order by a.id desc limit 200`, [u.id]);
  return { audios: await addTo((await openable(rows, Number(u.id))).map(av), c.me) };
});

route('GET', /^\/notifications$/, async (c) => {
  const u = c.need();
  const rows = await many(
    `select n.id, n.type, n.created, n.seen, n.n, n.extra, n.actor, n.audio, n.cmt, a.username, a.name, a.av_ver, au.descr from notifs n
     left join users a on a.id=n.actor left join audios au on au.id=n.audio where n.to_user=$1 order by n.created desc, n.id desc limit 60`, [u.id]);
  const ids = [...new Set(rows.filter((r) => r.audio).map((r) => Number(r.audio)))];
  const seeable = new Set((await openable(ids.map((id) => ({ id })), Number(u.id))).map((r) => r.id));
  for (const r of rows) if (r.audio && !seeable.has(Number(r.audio))) r.descr = '';
  const t0 = now(); const live = (r) => { if (r.type !== 'admin') return true; try { const e = JSON.parse(r.extra || '{}').exp; return !e || e > t0; } catch { return true; } };
  const items = rows.filter((r) => live(r) && (r.actor === null || r.username)).map((r) => (r.actor === null
    ? { id: Number(r.id), type: r.type, created: Number(r.created), seen: r.seen, n: r.n, username: '', name: 'Hulhup', avatar: null, desc: '', extra: r.type === 'admin' ? r.extra : undefined }
    : { id: Number(r.id), type: r.type, created: Number(r.created), seen: r.seen, username: r.username, name: r.name, avatar: r.av_ver > 0 ? `/users/${r.username}/avatar?v=${r.av_ver}` : null, desc: r.descr ?? '', extra: r.extra, post: r.audio ? Number(r.audio) : 0, comment: r.cmt ? Number(r.cmt) : 0 }));
  if (c.query.peek !== '1') await q('update notifs set seen=true where to_user=$1 and not seen', [u.id]); // peek=1: salinan untuk dibaca offline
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
  const mime = imageMime(b) || videoMime(b);
  if (!mime) throw new ApiErr('not_found', 404);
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
  const a = await one('select id, created, body_key, body, n_audio, media, kind, store, expires_at, unlock_at, unlock_done, lock_parts, rand, in_rand, in_hups, pprof, bgm, bgm_idx, plan from audios where id=$1 and owner=$2', [m[1], u.id]);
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
  if (file === 'replace' && b.media_kind === 'video') throw new ApiErr('video_off', 400);
  const rp = file === 'replace' ? parsePlan(b, [b.media_kind === 'image' ? 'image' : b.bgm === true ? 'bgm' : 'audio']) : null;
  const rpImg = rp ? rp.filter((x) => x === 'image').length : 0;
  const mk = rp && rpImg && rpImg === rp.length ? 'image' : null;
  const newAudio = file === 'replace' && !mk;
  let nAudio = file === 'keep' ? Number(a.n_audio) : file === 'remove' ? 0 : rp.length;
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
  // waktu hapus & gembok (aturannya di Go)
  const fin = file === 'keep' ? planOf(a) : (rp || []);
  const jw = jadwalUbah(a, b, { text: finalText.length > 0, audio: fin.some((x) => x !== 'image' && x !== 'video'), media: media.length > 0 || fin.some((x) => x === 'image' || x === 'video'), poll: hasPoll });
  const expAt = jw.exp_at, unlockAt = jw.unlock_at, lockParts = jw.parts, unlockDone = jw.done;
  // kuota / slot untuk media baru
  let charge = null;
  if (rpImg) { if ((await PL.photoState(u.id)).left < rpImg) throw new ApiErr('photo_limit', 429); charge = true; }
  else if (mk === 'video') {
    if (Number(b.media_secs) > PL.MAX_VIDEO_SECS) throw new ApiErr('video_too_long', 400);
    const sl = await one('select owner, post from media_slot where id=1'); const mine = sl && Number(sl.post) === Number(a.id);
    if (!mine && !(await slotInfo()).open) throw new ApiErr('media_slot_taken', 409);
  }
  if (text !== null) put = await putText(text, perluKunci(rnd, unlockAt));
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
        await tq.query(`update audios set bgm_gone=false, store=null, blob_key=null, mime=null, secs=0, clips=null, kind=$2, n_audio=$3, pending=$4, bgm=$5, bgm_idx=0, plan=$6, ai=false, ai_kind=null, deks=null where id=$1`, [a.id, mk, nAudio, nAudio > 0, !!rp && rp[0] === 'bgm', rp && rp.length ? rp.join(',') : null]);
        if (charge) for (let i = 0; i < rpImg; i++) await PL.recordUse(tq, Number(a.id), u.id);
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
  await q('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [own.id]);
  await Promise.all(bl.map((b) => delAudio(b.store, b.key)));
  await bersihSisa();
  return { ok: true };
});

// Pemilik audio Jeyp tetap memegang kendali: begitu audionya keluar dari Jeyp atau dihapus, backsound di post yang memanggilnya ikut hilang.
async function lepasBgm() {
  const r = await many(`update audios d set store=null, blob_key=null, n_audio=case when d.plan is not null and d.n_audio>1 then d.n_audio else 0 end, bgm=false, bgm_src=null, bgm_gone=true, clips=d.clips - '0'
    from (select id, store, blob_key from audios where bgm_src is not null) o
    where d.id=o.id and not exists (select 1 from jeyp s where s.id=d.bgm_src)
    returning o.store ostore, o.blob_key okey`);
  for (const x of r) if (x.ostore && x.okey) await delAudio(x.ostore, x.okey).catch(() => {});
}

// Menyorot, berkomentar, atau menyimpan berarti sudah melihat: hitung 1 kali per akun (dan jangan pernah ada sorot > dilihat).
async function markViewed(t, postId, userId) {
  const r = await t.query(HITUNG.catat_view, [postId, userId]);
  if (r.rowCount) await t.query(HITUNG.tambah_view, [postId]);
}

// Hanya akun masuk. Lihat: 1 kali per akun per post. Putar: tiap putaran menambah 1 (sama dengan Jeyp), bukan per akun.
for (const kind of ['play', 'view']) {
  route('POST', new RegExp(`^\\/audios\\/(\\d+)\\/${kind}$`), async (c, m) => {
    const u = c.need();
    await hit(`${kind}:${u.id}`, 600, 60);
    const a = await one('select id, hidden, bgm, bgm_idx, n_audio, kind, plan from audios where id=$1', [m[1]]);
    if (!a || a.hidden) throw new ApiErr('not_found', 404);
    await openPost(a.id, c); // di luar audiens: tidak bisa menambah hitungan atau mengintip angkanya
    if (kind === 'play' && !putarDihitung(a.plan ? planOf(a).every((x) => x === 'bgm') : a.bgm, a.n_audio)) return { plays: 0, views: 0, counted: false }; // teks saja dan backsound tidak punya hitungan putar
    if (kind === 'play') { // n: putaran yang tertunda saat offline, dikirim sekaligus
      const n = Math.min(50, Math.max(1, Math.floor(Number(c.body?.n) || 1)));
      const x = await one('update audios set plays=plays+$2 where id=$1 returning plays, views', [a.id, n]);
      return { plays: x.plays, views: x.views, counted: true };
    }
    return tx(async (t) => {
      const r = await t.query(HITUNG[`catat_${kind}`], [a.id, u.id]);
      if (r.rowCount) await t.query(HITUNG[`tambah_${kind}`], [a.id]);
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
  // Menyorot baru hanya boleh bila post-nya bisa dibuka; mencabut sorot selalu boleh.
  const sudah = await one('select 1 from likes where user_id=$1 and audio_id=$2', [u.id, a.id]);
  if (aturanSorot(sudah).cek_akses) await openPost(a.id, c);
  return tx(async (t) => {
    const d = await t.query('delete from likes where user_id=$1 and audio_id=$2', [u.id, a.id]);
    let liked;
    if (d.rowCount) { liked = false; await t.query(HITUNG.kurang_sorot, [a.id]); }
    else {
      liked = true;
      await t.query('insert into likes(user_id, audio_id) values ($1,$2)', [u.id, a.id]);
      await t.query(HITUNG.tambah_sorot, [a.id]);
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
  const secs = secsOf(f.secs);
  const desc = String(f.desc ?? '').trim().slice(0, MAX_POST_TEXT);
  const store = storeFor(secs);
  const dk = deksAudio(body); logDeks(`u${u.id} audio`, dk);
  const key = await putAudio(store, body, mime, perluKunci(rnd, 0));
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
  const i = parseInt(c.query.i, 10) || 0;
  { const k = planOf(a)[i] || 'audio'; if (lockedOf(a).includes(k === 'image' || k === 'video' ? 'media' : 'audio')) throw new ApiErr('locked', 423); }
  let f = a;
  if (i > 0) {
    f = await one('select store, blob_key, mime from post_audios where post_id=$1 and idx=$2', [a.id, i]);
    if (!f) throw new ApiErr('not_found', 404);
  }
  if (!f.store) throw new ApiErr('not_found', 404);
  const b = await getAudio(f.store, f.blob_key);
  if (!b) throw new ApiErr('not_found', 404);
  return { binary: b, mime: f.mime, cache: String(a.rand) === 'public' ? 'public, max-age=86400, s-maxage=600, stale-while-revalidate=86400' : 'private, max-age=86400' };
});


/** Akun resmi (ddouq, hulhup, misyi): foto bawaan dipasang hanya bila belum punya foto (unggahan pemilik tidak pernah ditimpa), tanpa label AI. Sekali per instance. */
const OFFICIAL = Object.keys(OFFICIAL_IMG);
let officialDone = null;
function ensureOfficial() {
  officialDone ??= (async () => {
    for (const un of OFFICIAL) {
      const u = await one(`select id, av_ver, av_ai from users where username=$1`, [un]); if (!u) continue;
      const [mime, b64] = OFFICIAL_IMG[un]; const data = Buffer.from(b64, 'base64');
      const cur = await one(`select 1 x from photos where user_id=$1 and kind='avatar'`, [u.id]);
      if (!cur) {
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
  if (m[1] === 'avatar' && dk && !dk.ai) await PH.later(PH.judgeAvatar(Number(u.id))); // Deks menyerah: AI ikut menilai di latar belakang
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
    await t.query(`update users set dvis=${strip.replace('%C', 'dvis')} where id=$1 and $2=any(string_to_array(dvis,','))`, [u.id, tok]);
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
/** Kepribadian ddouq milik sebuah akun, sesuai pengaturan "siapa yang bisa melihat". */
route('GET', /^\/users\/([a-z0-9_]+)\/ddouq$/, async (c, m) => {
  const u = await one(`select id, dvis from users where username=$1 and status='active'`, [m[1]]);
  if (!u) throw new ApiErr('not_found', 404);
  const vid = c.me ? Number(c.me.id) : 0;
  if (!(await canSee(u.dvis || 'public', u.id, vid))) return { allowed: false };
  const a = await PH.accessOf(u.id);
  if (!a) return { allowed: true, has: false };
  const persona = PH.PERSONA_KEYS.includes(a.persona) ? a.persona : 'brutal';
  return { allowed: true, has: true, persona, custom: persona === 'custom' ? a.persona_custom || '' : '' };
});
route('GET', /^\/users\/([a-z0-9_]+)$/, async (c, m) => {
  const u = await one(`select * from users where username=$1 and status='active'`, [m[1]]);
  if (!u) throw new ApiErr('not_found', 404);
  const uid = Number(u.id), vid = c.me ? Number(c.me.id) : 0, mine = vid === uid;
  const locked = !mine && !(await canSee(u.pvis, uid, vid));
  const rows = locked ? [] : await many(`${AUD_SQL} where a.owner=$2 and ${place(mine ? 'profil_sendiri' : 'profil')} order by a.id desc limit 200`, [vid, uid]);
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
    `select u.* from follows f join users u on u.id = ${followers ? 'f.src' : 'f.dst'} where ${followers ? 'f.dst' : 'f.src'}=$1 and ${place('akun_aktif')} order by u.username limit 500`, [o.id]);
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
async function putText(t, tutup) {
  if (t.length <= INLINE_TEXT) return { body: t, key: null };
  return { body: null, key: await putAudio('mongo', Buffer.from(t, 'utf8'), 'text/plain', tutup) };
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
  return one(`select a.plan, a.n_audio, a.bgm, a.bgm_idx, a.id, a.owner, a.rand, a.hidden, a.pending, a.expires_at, a.in_hups, a.in_rand, a.store, a.blob_key, a.mime, a.kind, a.unlock_at, a.lock_parts, a.takedown_at, u.pvis, u.status ostatus from audios a join users u on u.id=a.owner where a.id=$1`, [id]);
}
/** Boleh membuka post: pemilik, atau pemirsa yang masuk audiens post. */
async function canOpen(a, vid) {
  const g = openGate(!!a.expires_at && Number(a.expires_at) <= now(), !!vid && vid === Number(a.owner), a.hidden, a.pending, a.ostatus === 'active');
  if (g !== 'check') return g === 'allow';
  let ok = false;
  if (hasToken(a.rand, 'accounts')) ok = !!vid && !!(await one('select 1 from audio_to where audio_id=$1 and user_id=$2', [a.id, vid]));
  if (!ok) ok = await canSee(a.rand, Number(a.owner), vid, false);
  return ok;
}
/** Dari daftar post, sisakan yang masih boleh dibuka pemirsa. */
async function openable(rows, vid) {
  const out = [];
  for (const r of rows) {
    const a = await accessRow(r.id);
    if (a && (await canOpen(a, vid))) out.push(r);
  }
  return out;
}
async function openPost(id, c) {
  const a = await accessRow(id);
  if (a && a.hidden && a.takedown_at && a.ostatus === 'active' && !(c.me && Number(c.me.id) === Number(a.owner))) throw new ApiErr('taken_down', 410);
  if (!a || !(await canOpen(a, c.me ? Number(c.me.id) : 0))) throw new ApiErr('not_found', 404);
  return a;
}
async function recount(postId) {
  await q(HITUNG.komentar, [postId]);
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
/** Simpan paling banyak MAX_VIDEOS video: yang terlama dihapus berkasnya, post tetap ada dengan keterangan. */
async function pruneVideos() {
  const old = await many(`select id, store, blob_key from audios where kind='video' and blob_key is not null order by created desc, id desc offset $1 limit 200`, [MAX_VIDEOS]);
  for (const o of old) {
    await q(`update audios set file_gone=true, store=null, blob_key=null, mime=null where id=$1`, [o.id]);
    await delAudio(o.store, o.blob_key).catch(() => {});
  }
}
route('GET', /^\/media-slot$/, async (c) => ({ ...(await slotInfo()), max_video_secs: PL.MAX_VIDEO_SECS, photo: c.me ? await PL.photoState(c.me.id) : null }));

/** Voting: 2–200 pilihan, tema opsional, batas pilihan per orang, hasil terlihat sebelum memilih atau tidak. */
function okPoll(v) {
  if (v === undefined || v === null || v === false) return null;
  if (typeof v !== 'object') throw new ApiErr('bad_request');
  const opts = (Array.isArray(v.options) ? v.options : []).map((x) => String(x ?? '').trim().slice(0, 100)).filter(Boolean);
  if (opts.length < 2 || opts.length > 200) throw new ApiErr('poll_bad', 400);
  if (new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) throw new ApiErr('poll_dup', 400);
  return { title: String(v.title ?? '').trim().slice(0, 200), opts, max: Math.min(opts.length, Math.max(1, parseInt(v.max, 10) || 1)), show_first: v.show_first !== false, allow_change: v.allow_change !== false, ends: okEnds(v.ends_in) };
}
const okEnds = (v) => masaAktif(v) ?? 0; // batas waktu voting: aturan sama dengan masa aktif (Go)
let lastSweep = 0;
/** Sapu post habis waktu: peringatan ke pemilik menjelang habis, lalu hapus dari database (+ berkas) dan beri tahu. Dipanggil tiap ≥15 dtk oleh permintaan apa pun. */
async function sweep(force = false) {
  const t = now();
  if (!force && t - lastSweep < 15000) return { skipped: true };
  lastSweep = t;
  const hl = await one(`select id from users where username='hulhup'`); const actor = hl ? Number(hl.id) : null;
  let warned = 0, removed = 0;
  const warn = await many(`select id, owner, descr from audios where ${SAPU.peringatan} limit 50`, [t]);
  for (const w of warn) {
    if (!(await one('update audios set exp_warned=true where id=$1 and not exp_warned returning id', [w.id]))) continue;
    await q(`insert into notifs(to_user, type, actor, audio, extra, created) values ($1,'expiring',$2,$3,$4,$5)`, [w.owner, actor, w.id, String(w.descr || '').slice(0, 80), t]);
    pushLater(Number(w.owner), 'expiring', actor || 0, String(w.descr || '').slice(0, 80)); warned++;
  }
  const due = await many(`select id, owner, descr, body, body_key, media from audios a where ${SAPU.tayang} limit 50`, [t]);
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
  const opened = await many(`select id, owner, body, body_key, media from audios where ${SAPU.buka} limit 50`, [t]);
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
  await PH.later(PH.backfillNotes(2).catch(() => {}));
  const dead = await many(`select id, owner, descr from audios where ${SAPU.mati} limit 50`, [t]);
  for (const d of dead) {
    const bl = await blobsOf('a.id=$1', 'c.post_id=$1', [d.id]);
    if (!(await one('delete from audios where id=$1 returning id', [d.id]))) continue;
    await q('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [d.id]);
    await Promise.all(bl.map((b) => delAudio(b.store, b.key).catch(() => {})));
    await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'expired',$2,$3,$4)`, [d.owner, actor, String(d.descr || '').slice(0, 80), t]);
    pushLater(Number(d.owner), 'expired', actor || 0, String(d.descr || '').slice(0, 80)); removed++;
  }
  // Takedown lebih dari 30 hari tanpa dicabut: hapus permanen beserta berkasnya.
  const tua = t - 30 * 86400000;
  for (const d of await many('select id from audios where takedown_at is not null and takedown_at < $1 limit 30', [tua])) {
    const bl = await blobsOf('a.id=$1', 'c.post_id=$1', [d.id]);
    if (!(await one('delete from audios where id=$1 returning id', [d.id]))) continue;
    await q('update media_slot set started=0, owner=null, post=null where id=1 and post=$1', [d.id]);
    await q("delete from appeals where kind='post' and target=$1", [d.id]);
    await Promise.all(bl.map((b) => delAudio(b.store, b.key).catch(() => {}))); removed++;
  }
  for (const d of await many('select id, post_id from comments where takedown_at is not null and takedown_at < $1 limit 50', [tua])) {
    const keys = await many('with recursive r as (select id, body_key from comments where id=$1 union all select c.id, c.body_key from comments c join r on c.parent=r.id) select body_key from r where body_key is not null', [d.id]);
    if (!(await one('delete from comments where id=$1 returning id', [d.id]))) continue;
    await q("delete from appeals where kind='comment' and target=$1", [d.id]);
    await recount(d.post_id);
    await Promise.all(keys.map((k) => delAudio('mongo', k.body_key).catch(() => {}))); removed++;
  }
  await bersihSisa();
  return { warned, removed };
}

route('POST', /^\/posts$/, async (c) => {
  const u = c.need();
  await hit(`post:${u.id}`, 40, 3600);
  const b = c.body, text = okText(b.text);
  if (text.length > MAX_POST_TEXT) throw new ApiErr('too_long', 413);
  await needddouqTag(u, text);
  const n0 = b.audios === undefined ? 0 : parseInt(b.audios, 10); // lama: 0 = hanya teks, 1 = satu berkas
  if (!Array.isArray(b.files) && n0 !== 0 && n0 !== 1) throw new ApiErr('need_audio');
  if (b.media_kind === 'video') throw new ApiErr('video_off', 400); // unggah video dinonaktifkan; video lama tetap bisa diputar
  // rencana berkas: files:['bgm','audio'×≤5,'image'×≤kuota]; bentuk lama (audios/media_kind/bgm) jadi satu berkas
  const plan = parsePlan(b, n0 === 1 ? [b.media_kind === 'image' ? 'image' : (b.bgm === true || b.bgm_src !== undefined) ? 'bgm' : 'audio'] : []);
  const n = plan.length, nImg = plan.filter((x) => x === 'image').length;
  if (b.bgm_src !== undefined && plan[0] !== 'bgm') throw new ApiErr('bad_request');
  const media = okMedia(b.media);
  const poll = okPoll(b.poll);
  // Gembok waktu & jadwal hapus (aturannya di Go). unlock_at = waktu absolut, ms.
  const jw = jadwalBaru(b, { text: text.length > 0, audio: plan.some((x) => x !== 'image'), media: media.length > 0 || nImg > 0, poll: !!poll });
  const unlockAt = jw.unlock_at, wait = jw.wait, lockParts = jw.parts, expAt = jw.exp_at;
  if (poll && poll.ends && wait && lockParts.includes('poll')) poll.ends += wait;
  if (n === 0 && !text && !media.length && !poll) throw new ApiErr('empty');
  const mk = nImg && nImg === n ? 'image' : null; // semua berkas foto -> post foto; campuran -> kind kosong, jenis tiap berkas ada di plan
  let charge = false;
  if (nImg) { if ((await PL.photoState(u.id)).left < nImg) throw new ApiErr('photo_limit', 429); charge = true; } // foto: 3 per minggu per akun, tiap foto memakai 1
  const bgm = plan[0] === 'bgm', bgmIdx = 0, inRand = b.in_rand === true, inHups = b.in_hups === true; // default mati; pilih Acak, Hups, atau keduanya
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
  const { body, key } = await putText(text, perluKunci(rnd, unlockAt));
  // Backsound dari Jeyp: memakai berkas yang sama (tanpa salinan); berkas baru dihapus hanya bila tak ada yang memakainya lagi.
  let src = null, srcClip = null;
  if (b.bgm_src !== undefined) {
    const o = await one(`select store, blob_key, mime, secs, clip_from, clip_to from jeyp where id=$1`, [b.bgm_src]);
    if (!o) throw new ApiErr('not_found', 404);
    src = { store: o.store, key: o.blob_key, mime: o.mime, secs: o.secs };
    srcClip = b.bgm_from === undefined && b.bgm_to === undefined ? (o.clip_to ? [o.clip_from, o.clip_to] : null) : okClip(b.bgm_from, b.bgm_to, o.secs);
  }
  const topic = ''; // label/topik saat membuat post dinonaktifkan (topik lama tetap tampil)
  const jtitle = String(b.jeyp_title ?? '').replace(/\s+/g, ' ').trim();
  const inJeyp = !src && plan.length === 1 && plan[0] === 'audio' && b.in_jeyp === true && rnd === 'public' && !unlockAt;
  if (inJeyp && (!jtitle || [...jtitle].length > 50)) throw new ApiErr(jtitle ? 'too_long' : 'need_title', jtitle ? 413 : 400);
  let id;
  try {
    id = await tx(async (t) => {
      const r = await t.query(`insert into audios(owner, descr, secs, rand, pprof, created, body, body_key, body_len, in_rand, in_hups, n_audio, pending, bgm, mentions, bgm_idx, media, plan) values ($1,$2,0,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17) returning id`,
        [u.id, cutPreview(text), rnd, b.pprof !== false, now(), body, key, text.length, inRand, inHups, n, n > 0, bgm, mentions.join(','), bgmIdx, JSON.stringify(media), n ? plan.join(',') : null]);
      for (const x of to) { await t.query('insert into audio_to(audio_id, user_id) values ($1,$2)', [r.rows[0].id, x]); if (!(n > 0)) await notify(t, Number(x), 'sent', u.id, Number(r.rows[0].id)); }
      const pid = Number(r.rows[0].id);
      if (src) await t.query('update audios set store=$2, blob_key=$3, mime=$4, secs=$5, pending=$7, bgm=true, bgm_src=$6 where id=$1', [pid, src.store, src.key, src.mime, src.secs, Number(b.bgm_src), n > 1]);
      if (srcClip) await t.query('update audios set clips=$2::jsonb where id=$1', [pid, JSON.stringify({ 0: srcClip })]);
      if (topic) await t.query('update audios set topic=$2 where id=$1', [pid, topic]);
      if (nImg && /^[A-Za-z0-9+/=]{20,1600}$/.test(String(b.blur ?? ''))) await t.query('update audios set blur=$2 where id=$1', [pid, b.blur]);
    if (inJeyp) await t.query('update audios set in_jeyp=true, jeyp_at=$2, jeyp_title=$3 where id=$1', [pid, now(), jtitle]);
      if (charge) for (let i = 0; i < nImg; i++) await PL.recordUse(t, pid, u.id);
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
  if (mk) await q('update audios set kind=$2 where id=$1', [id, mk]);
  if (b.ai_comment === false || b.ai_view === false) await q('update audios set ai_comment=$2, ai_view=$3 where id=$1', [id, b.ai_comment !== false, b.ai_view !== false]);
  if (media.length && !unlockAt) await PH.later(PH.watchPost(id));
  if (!unlockAt && b.ai_comment !== false && PH_TAG.test(text) && await PH.accessOf(u.id)) { await q('update audios set ptag=true where id=$1', [id]); await PH.later(ddouqReply(u, id, null, text)); }
  return { ok: true, id };
});

route('POST', /^\/posts\/(\d+)\/audio$/, async (c, m) => {
  const u = c.need();
  await hit(`pa:${u.id}`, 150, 3600);
  const a = await one('select id, owner, plan, bgm, bgm_idx, n_audio, store, kind, sched_at, unlock_done, rand, unlock_at, in_jeyp, jeyp_title from audios where id=$1', [m[1]]);
  if (!a || Number(a.owner) !== Number(u.id)) throw new ApiErr('not_found', 404);
  const have = (a.store ? 1 : 0) + Number((await one('select count(*)::int n from post_audios where post_id=$1', [a.id])).n);
  if (have >= a.n_audio) throw new ApiErr('bad_request');
  const pk = planOf(a)[have] || 'audio';
  const kind = pk === 'image' || pk === 'video' ? pk : null;
  const cap = kind === 'image' ? MAX_PHOTO : kind === 'video' ? MAX_MEDIA : MAX_AUDIO;
  const raw = await readBody(c.req, MAX_PACK + 1024);
  const { meta, img } = unpack(raw); // audio terkompres juga boleh membawa berkas asli untuk Deks
  const body = img;
  if (!body.length || body.length > cap) throw new ApiErr('too_big', 413);
  const mime = kind === 'image' ? imageMime(body) : kind === 'video' ? videoMime(body) : audioMime(body);
  if (!mime) throw new ApiErr('bad_file');
  if (kind !== 'video') cekDurasi(c.query.secs);
  const secs = kind === 'video' ? Math.min(PL.MAX_VIDEO_SECS, Math.max(1, parseInt(c.query.secs, 10) || 10)) : secsOf(c.query.secs);
  const clip = kind ? null : okClip(c.query.from, c.query.to, secs);
  const store = storeFor(secs), key = await putAudio(store, body, mime, perluKunci(a.rand, a.unlock_at));
  const dk = have === 0 ? (kind === 'image' ? deksImage(meta || body, meta ? body : null) : kind === 'video' ? deksVideo(body, meta) : deksAudio(meta?.length ? meta : body)) : null; if (dk) logDeks(`u${u.id} post-audio`, dk);
  try {
    if (have === 0) await q('update audios set store=$2, blob_key=$3, mime=$4, secs=$5, ai=$6, ai_kind=$7, deks=$8 where id=$1', [a.id, store, key, mime, secs, dk?.ai ?? false, dk?.kind ?? null, dk ? brief(dk) : null]);
    else await q('insert into post_audios(post_id, idx, store, blob_key, mime, secs) values ($1,$2,$3,$4,$5,$6)', [a.id, have, store, key, mime, secs]);
    if (clip) await q(`update audios set clips = coalesce(clips, '{}'::jsonb) || $2::jsonb where id=$1`, [a.id, JSON.stringify({ [have]: clip })]);
    if (have === 0 && a.in_jeyp && a.jeyp_title && !kind) await q('insert into jeyp(owner, title, store, blob_key, mime, secs, created, clip_from, clip_to) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [u.id, a.jeyp_title, store, key, mime, secs, now(), clip?.[0] ?? null, clip?.[1] ?? null]);
    if (have + 1 >= a.n_audio && !a.sched_at) await q('update audios set pending=false where id=$1', [a.id]);
  } catch (e) { await delAudio(store, key); throw e; }
  if (kind === 'video') await pruneVideos().catch((e) => console.error('prune_fail', e.message));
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
  for (const e of ex) if (p.files[e.idx] && p.files[e.idx].from === undefined) p.files[e.idx].secs = e.secs;
  return { post: p, text: lockedOf(row).includes('text') ? '' : await readText(full.body, full.body_key) };
});

route('POST', /^\/posts\/(\d+)\/vote$/, async (c, m) => {
  const u = c.need();
  await hit(`vote:${u.id}`, 60, 60);
  const acc = await openPost(m[1], c);
  if (lockedOf(acc).includes('poll')) throw new ApiErr('locked', 423);
  const pl = await one('select max_pick, ends_at, allow_change from polls where post_id=$1', [m[1]]);
  if (!pl) throw new ApiErr('not_found', 404);
  const ids = aturanPilih(pl, c.body.options); // aturan voting di Go
  await tx(async (t) => {
    const ok = ids.length ? (await t.query('select id from poll_opts where post_id=$1 and id = any($2::bigint[])', [m[1], ids])).rows.length : 0;
    if (ok !== ids.length) throw new ApiErr('bad_request');
    if (!pl.allow_change && (await t.query('select 1 from poll_votes where post_id=$1 and user_id=$2', [m[1], u.id])).rows.length) throw new ApiErr('poll_locked', 400);
    const old = (await t.query('delete from poll_votes where post_id=$1 and user_id=$2 returning opt_id', [m[1], u.id])).rows;
    for (const o of old) await t.query(HITUNG.kurang_suara, [o.opt_id]);
    for (const id of ids) { await t.query('insert into poll_votes(post_id, user_id, opt_id) values ($1,$2,$3)', [m[1], u.id, id]); await t.query(HITUNG.tambah_suara, [id]); }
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
  const score = hupsScore(now(), seed);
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
    `${AUD_SQL} where ${place('hups', f)} order by ${score} desc, a.id desc offset ${off} limit 21`,
    [vid, kws]);
  const items = await addTo(rows.slice(0, 20).map(av), c.me);
  let pins = [];
  if (off === 0 && f === 'public') pins = await addTo((await many(`${AUD_SQL} where ${place('sematan', now())} order by a.pin_at desc limit 5`, [vid])).map(av), c.me);
  const out = { items, pins, next: rows.length > 20 ? off + 20 : 0, seed };
  if (gk) { if (HUPS_CACHE.size > 200) HUPS_CACHE.clear(); HUPS_CACHE.set(gk, { t: Date.now() + 15000, v: out }); }
  return out;
});

const BLN = { jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5, jul: 6, agu: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, des: 11, dec: 11 };
/** Waktu dalam kata-kata → rentang ms (WIB). Mengerti 2026-12-10, 10/12/2026, 10/12, 2026-12, 12/2026, "10 des 2026", "des 2026", "hari ini", "kemarin". */
export function parseWhen(s0, now = Date.now()) {
  const s = String(s0).trim().toLowerCase(), W = 7 * 3600e3, wib = new Date(now + W), Y = wib.getUTCFullYear();
  const day = (y, m, d) => { const f = Date.UTC(y, m, d) - W, g = new Date(Date.UTC(y, m, d)); return g.getUTCMonth() === m && g.getUTCDate() === d ? { from: f, to: f + 864e5 } : null; };
  const mon = (y, m) => (m >= 0 && m <= 11 ? { from: Date.UTC(y, m, 1) - W, to: Date.UTC(y, m + 1, 1) - W } : null);
  let r;
  if (s === 'hari ini' || s === 'today') return day(Y, wib.getUTCMonth(), wib.getUTCDate());
  if (s === 'kemarin' || s === 'yesterday') { const y = new Date(now + W - 864e5); return day(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate()); }
  if ((r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return day(+r[1], +r[2] - 1, +r[3]);
  if ((r = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s))) return day(+r[3], +r[2] - 1, +r[1]);
  if ((r = /^(\d{1,2})[/-](\d{1,2})$/.exec(s))) return day(Y, +r[2] - 1, +r[1]);
  if ((r = /^(\d{4})-(\d{1,2})$/.exec(s))) return mon(+r[1], +r[2] - 1);
  if ((r = /^(\d{1,2})[/-](\d{4})$/.exec(s))) return mon(+r[2], +r[1] - 1);
  if ((r = /^(?:(\d{1,2})\s+)?([a-z]{3,9})\s*(\d{4})?$/.exec(s)) && BLN[r[2].slice(0, 3)] !== undefined) return r[1] ? day(+(r[3] || Y), BLN[r[2].slice(0, 3)], +r[1]) : mon(+(r[3] || Y), BLN[r[2].slice(0, 3)]);
  return null;
}

route('POST', /^\/jeyp$/, async (c) => {
  const u = c.need();
  await hit(`jeyp:${u.id}`, 30, 3600);
  const title = String(c.query.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title) throw new ApiErr('need_title');
  if ([...title].length > 50) throw new ApiErr('too_long', 413);
  const raw = await readBody(c.req, MAX_PACK + 1024);
  const body = unpack(raw).img;
  if (!body.length || body.length > MAX_AUDIO) throw new ApiErr('too_big', 413);
  const mime = audioMime(body);
  if (!mime) throw new ApiErr('bad_file');
  cekDurasi(c.query.secs);
  const secs = secsOf(c.query.secs), clip = okClip(c.query.from, c.query.to, secs);
  const store = storeFor(secs), key = await putAudio(store, body, mime);
  try {
    const r = await one('insert into jeyp(owner, title, store, blob_key, mime, secs, created, album, clip_from, clip_to) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id', [u.id, title, store, key, mime, secs, now(), c.query.album === '1', clip?.[0] ?? null, clip?.[1] ?? null]);
    return { ok: true, id: Number(r.id) };
  } catch (e) { await delAudio(store, key); throw e; }
});

route('POST', /^\/jeyp\/(\d+)\/cover$/, async (c, m) => {
  const u = c.need();
  await hit(`jcover:${u.id}`, 30, 3600);
  const raw = await readBody(c.req, MAX_PACK).catch((e) => { throw e.code === 'too_big' ? new ApiErr('too_big_img', 413) : e; });
  const body = unpack(raw).img;
  if (!body.length || body.length > MAX_IMG) throw new ApiErr('too_big_img', 413);
  const mime = imageMime(body);
  if (!mime || mime === 'image/gif') throw new ApiErr('bad_file');
  const r = await one('update jeyp set cover=$3, cover_mime=$4 where id=$1 and owner=$2 returning id', [m[1], u.id, body, mime]);
  if (!r) throw new ApiErr('not_found', 404);
  return { ok: true };
});

route('GET', /^\/jeyp\/(\d+)\/cover$/, async (c, m) => {
  const j = await one('select j.cover, j.cover_mime from jeyp j join users u on u.id=j.owner where j.id=$1 and u.status=$2 and j.cover is not null', [m[1], 'active']);
  if (!j) throw new ApiErr('not_found', 404);
  return { binary: j.cover, mime: j.cover_mime, cache: 'public, max-age=86400, s-maxage=600, stale-while-revalidate=86400' };
});

route('POST', /^\/jeyp\/(\d+)\/save$/, async (c, m) => {
  const u = c.need();
  await hit(`jsave:${u.id}`, 120, 3600);
  const r = await one('insert into jeyp_saves(user_id, jeyp_id, created) select $1, id, $3 from jeyp where id=$2 on conflict do nothing returning jeyp_id', [u.id, m[1], now()]);
  if (!r && !(await one('select 1 x from jeyp_saves where user_id=$1 and jeyp_id=$2', [u.id, m[1]]))) throw new ApiErr('not_found', 404);
  return { ok: true };
});

route('DELETE', /^\/jeyp\/(\d+)\/save$/, async (c, m) => {
  const u = c.need();
  await q('delete from jeyp_saves where user_id=$1 and jeyp_id=$2', [u.id, m[1]]);
  return { ok: true };
});

route('DELETE', /^\/jeyp\/(\d+)$/, async (c, m) => {
  const u = c.need();
  const j = await one('delete from jeyp where id=$1 and owner=$2 returning store, blob_key', [m[1], u.id]);
  if (!j) throw new ApiErr('not_found', 404);
  await lepasBgm();
  await delAudio(j.store, j.blob_key);
  return { ok: true };
});

route('GET', /^\/jeyp\/(\d+)\/file$/, async (c, m) => {
  c.need(); // melihat daftar Jeyp boleh tamu, memutar audionya harus masuk
  const j = await one('select j.store, j.blob_key, j.mime from jeyp j join users u on u.id=j.owner where j.id=$1 and u.status=$2', [m[1], 'active']);
  if (!j) throw new ApiErr('not_found', 404);
  const b = await getAudio(j.store, j.blob_key);
  if (!b) throw new ApiErr('not_found', 404);
  return { binary: b, mime: j.mime, cache: 'private, max-age=86400' };
});

route('POST', /^\/jeyp\/(\d+)\/like$/, async (c, m) => {
  const u = c.need(); await hit(`jlike:${u.id}`, 120, 60);
  if (!(await one('select 1 x from jeyp where id=$1', [m[1]]))) throw new ApiErr('not_found', 404);
  await q('insert into jeyp_likes(user_id, jeyp_id, created) values ($1,$2,$3) on conflict do nothing', [u.id, m[1], now()]);
  return { ok: true, liked: true, likes: (await one('select count(*)::int n from jeyp_likes where jeyp_id=$1', [m[1]])).n };
});
route('DELETE', /^\/jeyp\/(\d+)\/like$/, async (c, m) => {
  const u = c.need(); await hit(`jlike:${u.id}`, 120, 60);
  await q('delete from jeyp_likes where user_id=$1 and jeyp_id=$2', [u.id, m[1]]);
  return { ok: true, liked: false, likes: (await one('select count(*)::int n from jeyp_likes where jeyp_id=$1', [m[1]])).n };
});
/** Hitungan putar Jeyp: setiap putaran (online maupun offline yang dikirim belakangan) menambah 1, bukan per akun. */
route('POST', /^\/jeyp\/(\d+)\/play$/, async (c, m) => {
  const u = c.need(); await hit(`jplay:${u.id}`, 600, 60);
  const b = c.body || {}; const n = Math.min(50, Math.max(1, Math.floor(Number(b?.n) || 1)));
  const r = await one('update jeyp set plays=plays+$2 where id=$1 returning plays', [m[1], n]);
  if (!r) throw new ApiErr('not_found', 404);
  return { ok: true, plays: Number(r.plays) };
});
const JCM_SQL = `select k.id, k.parent, k.body, k.created, k.owner, k.ph_state, k.likes, k.pinned, u.username, u.name, u.av_ver, u.verified,
  exists(select 1 from jeyp_comment_likes l where l.comment_id=k.id and l.user_id=$2) liked from jeyp_comments k join users u on u.id=k.owner`;
/** Komentar Jeyp: bentuk sama dengan komentar post (balasan, sorot, sematan), urut lama ke baru. */
const jcv = (r, vid, jowner) => ({
  id: Number(r.id), parent: r.parent ? Number(r.parent) : 0, username: r.username, name: r.name,
  avatar: r.av_ver > 0 ? `/users/${r.username}/avatar?v=${r.av_ver}` : null, verified: r.verified === true,
  text: r.body, long: false, audios: [], audio: null, likes: r.likes || 0, liked: r.liked === true, created: Number(r.created),
  mine: vid > 0 && Number(r.owner) === vid, pinned: r.pinned === true, ptag: false, ph: r.ph_state || '',
  can_del: vid > 0 && (Number(r.owner) === vid || Number(jowner) === vid),
});
route('GET', /^\/jeyp\/(\d+)\/comments$/, async (c, m) => {
  const vid = c.me ? Number(c.me.id) : 0;
  const j = await one('select owner from jeyp where id=$1', [m[1]]); if (!j) throw new ApiErr('not_found', 404);
  const rows = await many(`${JCM_SQL} where k.jeyp_id=$1 and u.status='active' order by k.id asc limit 500`, [m[1], vid]);
  return { items: rows.map((r) => jcv(r, vid, j.owner)) };
});
route('POST', /^\/jeyp\/(\d+)\/comments$/, async (c, m) => {
  const u = c.need(); await hit(`jcmt:${u.id}`, 40, 600);
  const b = c.body || {}; const body = String(b.text ?? b.body ?? '').trim();
  if (!body) throw new ApiErr('empty', 400);
  if (body.length > 500) throw new ApiErr('too_long', 413);
  if (!(await one('select 1 x from jeyp where id=$1', [m[1]]))) throw new ApiErr('not_found', 404);
  await needddouqTag(u, body); // @ddouq hanya untuk akun yang diberi izin
  let parent = null;
  if (b.parent) { const pr = await one('select id from jeyp_comments where id=$1 and jeyp_id=$2', [b.parent, m[1]]); if (!pr) throw new ApiErr('not_found', 404); parent = pr.id; }
  const r = await one('insert into jeyp_comments(jeyp_id, owner, body, created, parent) values ($1,$2,$3,$4,$5) returning id', [m[1], u.id, body, now(), parent]);
  if (PH_TAG.test(body) && await PH.accessOf(u.id)) await PH.later(ddouqJeypReply(u, Number(m[1]), body, Number(r.id)));
  return { ok: true, id: Number(r.id), comments: (await one('select count(*)::int n from jeyp_comments where jeyp_id=$1', [m[1]])).n };
});
route('POST', /^\/jeyp\/comments\/(\d+)\/like$/, async (c, m) => {
  const u = c.need(); await hit(`jcl:${u.id}`, 120, 60);
  if (!(await one('select 1 x from jeyp_comments where id=$1', [m[1]]))) throw new ApiErr('not_found', 404);
  return tx(async (t) => {
    const d = await t.query('delete from jeyp_comment_likes where user_id=$1 and comment_id=$2', [u.id, m[1]]);
    const liked = !d.rowCount;
    if (liked) await t.query('insert into jeyp_comment_likes(user_id, comment_id) values ($1,$2)', [u.id, m[1]]);
    const r = await t.query('update jeyp_comments set likes=greatest(0, likes + $2) where id=$1 returning likes', [m[1], liked ? 1 : -1]);
    return { liked, likes: r.rows[0].likes };
  });
});
route('POST', /^\/jeyp\/comments\/(\d+)\/pin$/, async (c, m) => {
  const u = c.need();
  const r = await one('select k.id, k.jeyp_id, k.parent, k.pinned, j.owner jowner from jeyp_comments k join jeyp j on j.id=k.jeyp_id where k.id=$1', [m[1]]);
  if (!r) throw new ApiErr('not_found', 404);
  if (Number(r.jowner) !== Number(u.id)) throw new ApiErr('forbidden', 403);
  if (r.parent) throw new ApiErr('bad_request');
  const on = !r.pinned;
  await tx(async (t) => { await t.query('update jeyp_comments set pinned=false where jeyp_id=$1', [r.jeyp_id]); if (on) await t.query('update jeyp_comments set pinned=true where id=$1', [r.id]); });
  return { pinned: on };
});
route('DELETE', /^\/jeyp\/comments\/(\d+)$/, async (c, m) => {
  const u = c.need();
  const r = await one('delete from jeyp_comments k using jeyp j where k.id=$1 and j.id=k.jeyp_id and (k.owner=$2 or j.owner=$2) returning k.jeyp_id', [m[1], u.id]);
  if (!r) throw new ApiErr('not_found', 404);
  return { ok: true };
});

route('GET', /^\/jeyp$/, async (c) => {
  const off = Math.max(0, parseInt(c.query.off, 10) || 0);
  const qs = String(c.query.q || '').trim().slice(0, 60), ps = []; let ex = '';
  const by = String(c.query.by || '').trim().toLowerCase();
  const kind = String(c.query.kind || '');
  const one1 = parseInt(c.query.id, 10) > 0 ? parseInt(c.query.id, 10) : 0; // satu Jeyp (tautan bagikan)
  if (one1) ex += ` and j.id=${one1}`;
  const lim = Math.min(300, Math.max(1, parseInt(c.query.lim, 10) || 20));
  // saved = album (Jeyp yang disimpan akun itu), mine = Jeyp yang diunggahnya, all = keduanya (tanpa `by` = seluruh Jeyp)
  const meId = c.me ? Number(c.me.id) : 0;
  let tid = meId;
  if (by) { const t = await one("select id from users where username=$1 and status='active'", [by]); if (!t) return { items: [], next: 0 }; tid = Number(t.id); }
  const sv = `exists(select 1 from jeyp_saves sv where sv.jeyp_id=j.id and sv.user_id=${tid})`;
  if (kind === 'saved') ex += ` and ${sv}`;
  else if (kind === 'mine') ex += ` and j.owner=${tid}`;
  else if (by) ex += ` and (j.owner=${tid} or ${sv})`;
  if (qs) {
    const w = parseWhen(qs); ps.push(`%${qs.replace(/^@/, '').toLowerCase().replace(/[\\%_]/g, '\\$&')}%`);
    const li = `$${ps.length}`;
    const cond = [`lower(u.username) like ${li}`, `lower(u.name) like ${li}`, `lower(j.title) like ${li}`];
    const idm = qs.match(/^#?(\d{1,15})$/); if (idm) { ps.push(Number(idm[1])); cond.push(`j.id=$${ps.length}`); }
    if (w) { ps.push(w.from, w.to); cond.push(`(j.created >= $${ps.length - 1} and j.created < $${ps.length})`); }
    ex += ` and (${cond.join(' or ')})`;
  }
  const rows = await many(`select j.id, j.title, j.secs, j.clip_from, j.clip_to, j.created, j.album, (j.cover_mime is not null) has_cover, exists(select 1 from jeyp_saves sx where sx.jeyp_id=j.id and sx.user_id=${meId}) saved, exists(select 1 from jeyp_likes lk where lk.jeyp_id=j.id and lk.user_id=${meId}) liked, (select count(*)::int from jeyp_likes lc where lc.jeyp_id=j.id) likes, (select count(*)::int from jeyp_comments cc where cc.jeyp_id=j.id) comments, (select count(*)::int from audios ua where ua.bgm_src=j.id and not ua.hidden) uses, j.plays, j.owner, u.username, u.name, u.av_ver, u.verified from jeyp j join users u on u.id=j.owner where u.status='active'${ex} order by j.created desc, j.id desc offset ${off} limit ${lim + 1}`, ps);
  const vid = c.me ? Number(c.me.id) : 0;
  const items = rows.slice(0, lim).map((r) => ({ liked: r.liked === true, likes: Number(r.likes || 0), comments: Number(r.comments || 0), uses: Number(r.uses || 0), plays: Number(r.plays || 0), album: r.album === true, saved: r.saved === true, cover: r.has_cover === true, id: Number(r.id), title: r.title, secs: r.clip_to ? clipSecs([r.clip_from, r.clip_to]) : Number(r.secs), full_secs: Number(r.secs), ...(r.clip_to ? { from: r.clip_from, to: r.clip_to } : {}), created: Number(r.created), owner: r.username, name: r.name, av_ver: Number(r.av_ver || 0), verified: r.verified === true, mine: vid > 0 && Number(r.owner) === vid }));
  return { items, next: rows.length > lim ? off + lim : 0 };
});

route('POST', /^\/audios\/(\d+)\/save$/, async (c, m) => {
  const u = c.need();
  await hit(`save:${u.id}`, 120, 60);
  await openPost(m[1], c);
  const d = await q('delete from saves where user_id=$1 and post_id=$2', [u.id, m[1]]);
  if (d.rowCount) return { saved: false };
  await q('insert into saves(user_id, post_id, created) values ($1,$2,$3)', [u.id, m[1], now()]);
  await q(HITUNG.catat_view, [m[1], u.id]).then((r) => r.rowCount && q(HITUNG.tambah_view, [m[1]])).catch(() => {});
  return { saved: true };
});

route('GET', /^\/me\/scheduled$/, async (c) => {
  const u = c.need();
  const rows = await many(`${AUD_SQL} where ${SAPU.terjadwal} order by coalesce(a.unlock_at, a.sched_at) asc limit 100`, [u.id, now()]);
  return { items: await addTo(rows.map((r) => avx(r, true)), c.me) }; // pemilik tetap bisa melihat isi post yang digembok
});

route('POST', /^\/posts\/(\d+)\/publish-now$/, async (c, m) => {
  const u = c.need();
  const g = await one('select id, unlock_at from audios where id=$1 and owner=$2 and unlock_at > $3', [m[1], u.id, now()]);
  if (g) { await q('update audios set unlock_at=$2 where id=$1', [g.id, now() - 1]); await sweep(true); return { ok: true }; }
  const a = await one('select id, sched_at, expires_at from audios where id=$1 and owner=$2 and pending and sched_at is not null', [m[1], u.id]);
  if (!a) throw new ApiErr('not_found', 404);
  const t = now(), { delta, until } = tayangSekarang(a.sched_at);
  await tx(async (x) => {
    await x.query('update audios set sched_at=$2, created=$2, expires_at=case when expires_at is null then null else expires_at - $3 end where id=$1', [a.id, until, delta]);
    await x.query('update polls set ends_at=case when ends_at is null then null else ends_at - $2 end where post_id=$1', [a.id, delta]);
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
  const rows = await many(`${AUD_SQL} join saves sv on sv.post_id=a.id and sv.user_id=$1 where ${place('disimpan')} order by sv.created desc limit 200`, [u.id]);
  return { audios: await addTo((await openable(rows, Number(u.id))).map(av), c.me) };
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
    text: r.takedown_at ? '' : r.body, long: !r.takedown_at && !!r.body_key, audios: r.takedown_at ? [] : files || [],
    audio: !r.takedown_at && files && files.length ? files[0] : null,
    takedown: r.takedown_at ? { at: Number(r.takedown_at), reason: me && Number(r.owner) === Number(me.id) ? r.takedown_reason || '' : '', appeal: me && Number(r.owner) === Number(me.id) ? r.appeal || '' : '' } : undefined,
    likes: r.likes, liked: r.liked === true, created: Number(r.created), mine: !!me && Number(r.owner) === Number(me.id),
    pinned: r.pinned === true, ptag: r.ptag === true, ph: r.ph_state || '',
  };
}
const CMT_SQL = `select c.takedown_at, c.takedown_reason, (select ap.status from appeals ap where ap.kind='comment' and ap.target=c.id order by ap.id desc limit 1) appeal, c.id, c.parent, c.owner, c.body, c.body_key, c.likes, c.created, c.pinned, c.ptag, c.ph_state, u.username, u.name, u.av_ver, u.verified,
  exists(select 1 from comment_likes l where l.comment_id=c.id and l.user_id=$2) liked from comments c join users u on u.id=c.owner`;

route('GET', /^\/posts\/(\d+)\/comments$/, async (c, m) => {
  await openPost(m[1], c);
  const rows = await many(`${CMT_SQL} where c.post_id=$1 and ${place('komentar', now() - 150000)} order by c.id asc limit 500`, [m[1], c.me ? c.me.id : 0]);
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
  const key = text.length <= INLINE_TEXT ? null : await putAudio('mongo', Buffer.from(text, 'utf8'), 'text/plain', perluKunci(post.rand, post.unlock_at));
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
  const secs = secsOf(c.query.secs);
  const store = storeFor(secs), key = await putAudio(store, body, mime);
  try {
    await q('insert into comment_audios(comment_id, idx, store, blob_key, mime, secs) values ($1,$2,$3,$4,$5,$6)', [r.id, have, store, key, mime, secs]);
    if (have + 1 >= r.n_audio) await q('update comments set pending=false where id=$1', [r.id]);
  } catch (e) { await delAudio(store, key); throw e; }
  if (have + 1 >= r.n_audio) await recount(r.post_id);
  return { ok: true, done: have + 1 >= r.n_audio };
});

route('GET', /^\/comments\/(\d+)\/(file|text)$/, async (c, m) => {
  const r = await one('select id, post_id, body, body_key, pending, owner, takedown_at from comments where id=$1', [m[1]]);
  if (!r || (r.pending && (!c.me || Number(c.me.id) !== Number(r.owner)))) throw new ApiErr('not_found', 404);
  await openPost(r.post_id, c);
  if (m[2] === 'text') return { text: r.takedown_at ? '' : await readText(r.body_key ? null : r.body, r.body_key) };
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
    if (d.rowCount) { liked = false; await t.query(HITUNG.kurang_sorot_k, [r.id]); }
    else { liked = true; await t.query('insert into comment_likes(user_id, comment_id) values ($1,$2)', [u.id, r.id]); await t.query(HITUNG.tambah_sorot_k, [r.id]); }
    return { liked, likes: (await t.query('select likes from comments where id=$1', [r.id])).rows[0].likes };
  });
});


// ---------- ddouq (AI) ----------
const needAdmin = (c) => { const u = c.need(); if (u.role !== 'admin') throw new ApiErr('forbidden', 403); return u; };
const phReq = (uid) => one(`select id from ddouq_requests where user_id=$1 and status='pending' limit 1`, [uid]);
const phStatus = async (u) => { const a = await PH.accessOf(u.id); return { ...PH.statusOf(a, a ? null : await phReq(u.id)), persona: PH.PERSONA_KEYS.includes(a?.persona) ? a.persona : 'brutal', custom: a?.persona_custom || '', admin: u.role === 'admin' }; };

route('GET', /^\/ddouq\/status$/, async (c) => ({ ok: true, ...(await phStatus(c.need())) }));
route('POST', /^\/ddouq\/request$/, async (c) => {
  const u = c.need(); await hit(`dqreq:${u.id}`, 5, 3600);
  if (await PH.accessOf(u.id)) return { ok: true, ...(await phStatus(u)) };
  const why = String(c.body.why ?? '').trim().slice(0, 600);
  if (!why) throw new ApiErr('bad_request');
  if (!(await phReq(u.id))) await q('insert into ddouq_requests(user_id, why, created) values ($1,$2,$3)', [u.id, why, now()]);
  return { ok: true, ...(await phStatus(u)) };
});
route('POST', /^\/ddouq\/persona$/, async (c) => {
  const u = c.need(); await hit(`dqper:${u.id}`, 30, 600);
  const p = String(c.body.persona ?? '');
  if (!PH.PERSONA_KEYS.includes(p)) throw new ApiErr('bad_request');
  if (!(await PH.accessOf(u.id))) throw new ApiErr('ddouq_locked', 403);
  if (p === 'custom') {
    const t = String(c.body.custom ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!t) throw new ApiErr('empty');
    await q('update ddouq_access set persona=$2, persona_custom=$3 where user_id=$1', [u.id, p, t]);
  } else await q('update ddouq_access set persona=$2 where user_id=$1', [u.id, p]);
  return { ok: true, ...(await phStatus(u)) };
});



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
  const rq = await many(`select u.username, u.name, r.why, r.created from ddouq_requests r join users u on u.id=r.user_id where r.status='pending' and u.status='active' order by r.id limit 200`);
  return { requests: rq.map((r) => ({ username: r.username, name: r.name, why: r.why, created: Number(r.created) })), access: acc.map((a) => ({ username: a.username, name: a.name, exempt: !!a.exempt, lim: a.lim, used: PH.statusOf(a, null).used })), window_hours: PH.PH_WINDOW / 3600000, default_limit: PH.PH_LIMIT };
});
// ---------- centang & dasbor admin (akun hulhup) ----------
const BADGES = ['blue', 'purple', 'orange'];
route('GET', /^\/badges$/, async () => {
  const r = await many(`select username, badge from users where badge is not null and status='active'`);
  return { badges: Object.fromEntries(r.map((x) => [x.username, 'purple'])) }; // semua centang tampil ungu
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
  return { reports: r.map((x) => ({ id: Number(x.id), reason: x.reason, status: x.status, created: Number(x.created), reporter: x.reporter, target: x.target, post: x.target_audio ? Number(x.target_audio) : null, comment: x.target_comment ? Number(x.target_comment) : null, post_text: ((x.post_text ? String(x.post_text).slice(0, 200) : '') + (String(x.post_mime || '').startsWith('image') ? ' [Foto]' : String(x.post_mime || '').startsWith('video') ? ' [Video]' : String(x.post_mime || '').startsWith('audio') ? ' [Audio]' : '') + (Array.isArray(x.post_media) && x.post_media.length ? ' ' + x.post_media.join(' ') : '')).trim() || (x.target_audio ? '[Post tanpa teks]' : ''), comment_text: x.comment_text ? String(x.comment_text).slice(0, 200) : '', taken_down: !!x.hidden })) };
});
route('POST', /^\/admin\/reports\/(\d+)\/dismiss$/, async (c, m) => { needAdmin(c); await q(`update reports set status='dismissed' where id=$1`, [m[1]]); return { ok: true }; });
/** Takedown postingan atau komentar publik: pemiliknya otomatis diberi tahu lewat notifikasi beserta alasannya. */
route('POST', /^\/admin\/takedown$/, async (c) => {
  const me = needAdmin(c);
  const lift = c.body.lift === true;
  const reason = String(c.body.reason ?? '').trim().slice(0, 200);
  if (!lift && !reason) throw new ApiErr('bad_request');
  let aid = Number(c.body.audio) || 0; const cid = Number(c.body.comment) || 0;
  if (!aid && !cid && c.body.ref) aid = Number(refToId(c.body.ref)) || 0;
  if (cid) await setTakedown(me, 'comment', cid, lift ? null : reason);
  else if (aid) await setTakedown(me, 'post', aid, lift ? null : reason);
  else throw new ApiErr('bad_request');
  return { ok: true };
});
/** reason = null berarti takedown dicabut. */
async function setTakedown(me, kind, id, reason) {
  const table = kind === 'post' ? 'audios' : 'comments';
  const row = await one(`select id, owner from ${table} where id=$1`, [id]);
  if (!row) throw new ApiErr('not_found', 404);
  const extra = kind === 'post' ? ', hidden=$4' : '';
  await q(`update ${table} set takedown_at=$2, takedown_reason=$3${extra} where id=$1`, kind === 'post' ? [id, reason === null ? null : now(), reason, reason !== null] : [id, reason === null ? null : now(), reason]);
  const type = reason === null ? 'takedown_lifted' : `takedown_${kind}`;
  await q('insert into notifs(to_user, type, actor, audio, extra, created) values ($1,$2,$3,$4,$5,$6)', [row.owner, type, me.id, kind === 'post' ? id : null, reason || '', now()]);
  pushLater(Number(row.owner), type, Number(me.id), reason || '');
  if (reason === null) await q("update appeals set status='accepted' where kind=$1 and target=$2 and status='open'", [kind, id]);
  else await q(`update reports set status='done' where ${kind === 'post' ? 'target_audio' : 'target_comment'}=$1`, [id]);
  await q('insert into admin_log(admin, action, target_audio, reason, created) values ($1,$2,$3,$4,$5)', [me.id, reason === null ? 'lift_takedown' : type, kind === 'post' ? id : null, reason || '', now()]).catch(() => {});
}
async function setBan(me, userId, ban, reason) {
  await q('update users set status=$2, ban_reason=$3, banned_at=$4 where id=$1', [userId, ban ? 'banned' : 'active', ban ? reason : null, ban ? now() : null]);
  if (!ban) await q("update appeals set status='accepted' where user_id=$1 and kind='account' and status='open'", [userId]);
  const type = ban ? 'banned' : 'unbanned';
  await q('insert into notifs(to_user, type, actor, extra, created) values ($1,$2,$3,$4,$5)', [userId, type, me.id, ban ? reason : '', now()]);
  pushLater(Number(userId), type, Number(me.id), ban ? reason : '');
}
route('POST', /^\/admin\/ban$/, async (c) => {
  const me = needAdmin(c);
  const o = await one('select id, username, role from users where username=$1', [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  if (Number(o.id) === Number(me.id) || o.role === 'admin') throw new ApiErr('forbidden', 403);
  const unban = c.body.unban === true, reason = String(c.body.reason ?? '').trim().slice(0, 200);
  await setBan(me, o.id, !unban, reason);
  await q('insert into admin_log(admin, action, reason, created) values ($1,$2,$3,$4)', [me.id, unban ? 'unban' : 'ban', `@${o.username}: ${reason}`, now()]).catch(() => {});
  return { ok: true };
});

// ---------- banding ----------
route('POST', /^\/appeals$/, async (c) => {
  const u = c.need(); await hit(`ap:${u.id}`, 10, 3600);
  const kind = String(c.body.kind ?? ''), target = kind === 'account' ? 0 : Number(c.body.id) || 0;
  const text = String(c.body.text ?? '').trim().slice(0, 1000);
  if (!text) throw new ApiErr('empty');
  if (kind === 'account') { if (u.status === 'active') throw new ApiErr('bad_request'); }
  else {
    if (u.status !== 'active') throw new ApiErr('banned', 403);
    if (kind !== 'post' && kind !== 'comment') throw new ApiErr('bad_request');
    const r = await one(`select 1 from ${kind === 'post' ? 'audios' : 'comments'} where id=$1 and owner=$2 and takedown_at is not null`, [target, u.id]);
    if (!r) throw new ApiErr('not_found', 404);
  }
  await q('insert into appeals(user_id, kind, target, body, created) values ($1,$2,$3,$4,$5) on conflict do nothing', [u.id, kind, target, text, now()]);
  return { ok: true, status: 'open' };
});
route('GET', /^\/admin\/appeals$/, async (c) => {
  needAdmin(c);
  const r = await many(`select p.id, p.kind, p.target, p.body, p.created, u.username,
      case p.kind when 'post' then (select takedown_reason from audios where id=p.target) when 'comment' then (select takedown_reason from comments where id=p.target) else u.ban_reason end reason,
      case p.kind when 'post' then (select descr from audios where id=p.target) when 'comment' then (select body from comments where id=p.target) else '' end preview
    from appeals p join users u on u.id=p.user_id where p.status='open' order by p.id asc limit 100`);
  return { items: r.map((x) => ({ id: Number(x.id), kind: x.kind, target: Number(x.target), text: x.body, created: Number(x.created), username: x.username, reason: x.reason || '', preview: String(x.preview || '').slice(0, 200) })) };
});
route('POST', /^\/admin\/appeals\/(\d+)$/, async (c, m) => {
  const me = needAdmin(c);
  const a = await one("select * from appeals where id=$1 and status='open'", [m[1]]);
  if (!a) throw new ApiErr('not_found', 404);
  if (c.body.accept === true) {
    if (a.kind === 'account') await setBan(me, a.user_id, false, '');
    else await setTakedown(me, a.kind, Number(a.target), null);
    await q("update appeals set status='accepted' where id=$1", [a.id]);
  } else {
    await q("update appeals set status='rejected' where id=$1", [a.id]);
    await q('insert into notifs(to_user, type, actor, extra, created) values ($1,$2,$3,$4,$5)', [a.user_id, 'appeal_rejected', me.id, '', now()]);
    pushLater(Number(a.user_id), 'appeal_rejected', Number(me.id), '');
  }
  return { ok: true };
});
route('GET', /^\/admin\/content$/, async (c) => {
  needAdmin(c);
  const qs = String(c.query.q ?? '').toLowerCase().replace(/[\\%_]/g, '').slice(0, 40);
  if (c.query.kind === 'comment') {
    const r = await many(`select c.id, c.body, c.takedown_at, u.username from comments c join users u on u.id=c.owner where ($1='' or lower(c.body) like $2 or u.username like $2) order by c.id desc limit 40`, [qs, `%${qs}%`]);
    return { items: r.map((x) => ({ id: Number(x.id), user: x.username, text: String(x.body ?? '').slice(0, 160), taken_down: !!x.takedown_at })) };
  }
  const r = await many(`select a.id, a.descr, a.hidden, u.username from audios a join users u on u.id=a.owner where ($1='' or lower(a.descr) like $2 or u.username like $2) order by a.id desc limit 40`, [qs, `%${qs}%`]);
  return { items: r.map((x) => ({ id: Number(x.id), user: x.username, text: String(x.descr ?? '').slice(0, 160), taken_down: !!x.hidden })) };
});
route('GET', /^\/admin\/pins$/, async (c) => {
  needAdmin(c);
  const rows = await many(`${AUD_SQL} where ${place('sematan_admin', now())} order by a.pin_at desc limit 20`, [0]);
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
  if (a.hidden || a.pending || !isPub(a.rand)) throw new ApiErr('pin_public_only', 400);
  const mins = Number(c.body.minutes);
  const until = sematanSampai(c.body.minutes);
  await q('update audios set pin_until=$2, pin_at=$3 where id=$1', [aid, until, now()]);
  await q('insert into admin_log(admin, action, target_audio, reason, created) values ($1,$2,$3,$4,$5)', [me.id, 'pin', aid, String(mins), now()]).catch(() => {});
  return { ok: true, pinned: true, until };
});

route('PUT', /^\/admin\/badge$/, async (c) => {
  const me = needAdmin(c);
  const o = await one(`select id, username, badge from users where username=$1`, [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  const b = c.body.badge === null || c.body.badge === '' || c.body.badge === undefined ? null : String(c.body.badge);
  if (b !== null && b !== 'purple') throw new ApiErr('bad_badge'); // centang hanya ungu
  await q('update users set badge=$2, verified=$3 where id=$1', [o.id, b, b !== null]);
  if (b && b !== o.badge) { await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,'badge',$2,$3,$4)`, [o.id, me.id, b, now()]); pushLater(Number(o.id), 'badge', Number(me.id), ''); }
  return { ok: true, username: o.username, badge: b };
});
route('POST', /^\/ddouq\/admin\/grant$/, async (c) => {
  needAdmin(c);
  const o = await one(`select id from users where username=$1 and status='active'`, [String(c.body.username ?? '').toLowerCase()]);
  if (!o) throw new ApiErr('not_found', 404);
  const ph = await PH.ddouqUser();
  const told = async (type) => { if (!ph) return; await q(`insert into notifs(to_user, type, actor, extra, created) values ($1,$2,$3,'',$4)`, [o.id, type, ph.id, now()]); pushLater(Number(o.id), type, Number(ph.id), ''); };
  if (c.body.reject === true) { await q(`update ddouq_requests set status='rejected' where user_id=$1 and status='pending'`, [o.id]); return { ok: true }; }
  if (c.body.revoke === true) { const had = await PH.accessOf(o.id); await q('delete from ddouq_access where user_id=$1', [o.id]); if (had) await told('ddouq_revoked'); return { ok: true }; }
  const had0 = await PH.accessOf(o.id);
  const lim = c.body.lim === null || c.body.lim === undefined || c.body.lim === '' ? null : Math.max(1, Math.min(10000, Number(c.body.lim) | 0));
  await q(`insert into ddouq_access(user_id, granted, exempt, lim) values ($1,$2,$3,$4) on conflict (user_id) do update set exempt=$3, lim=$4`, [o.id, now(), c.body.exempt === true, lim]);
  await q(`update ddouq_requests set status='sent' where user_id=$1 and status='pending'`, [o.id]);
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
    const priv = !isPub(post.rand);
    let reply, links = [];
    try {
      const r = await PH.askFull(u.id, clean, { ctx, allowId: Number(postId), who: `@${u.username}`, where: 'komentar', priv, free, onStep: (st) => { q('update comments set ph_state=$2 where id=$1', [cid, label(st)]).catch(() => {}); }, onText: PH.throttleText((t) => q('update comments set body=$2, body_len=$3 where id=$1 and ph_state<>\'\'', [cid, t.slice(0, 4000), Math.min(4000, t.length)]).catch(() => {})) });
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

/** Balasan ddouq di komentar Jeyp: sama seperti di post (animasi sesuai kerjanya, jawaban mengetik), tapi tersimpan di jeyp_comments. */
async function ddouqJeypReply(u, jid, text, parentId) {
  let cid = 0;
  try {
    const ph = await PH.ddouqUser(); if (!ph || Number(u.id) === Number(ph.id)) return;
    const j = await one('select j.title, j.secs, o.username ou from jeyp j join users o on o.id=j.owner where j.id=$1', [jid]);
    if (!j) return;
    const clean = String(text).replace(/@(?:ddouq|ddouq)(?![a-z0-9_])/ig, '').trim() || 'halo';
    cid = Number((await one(`insert into jeyp_comments(jeyp_id, owner, body, created, ph_state, parent) values ($1,$2,'',$3,'run:mikir',$4) returning id`, [jid, ph.id, now(), parentId || null])).id);
    const label = (st) => { const x = st[st.length - 1]; return x ? `run:${x.k}|${x.t}`.slice(0, 120) : 'run:mikir'; };
    const env = { step: (k, t) => { q('update jeyp_comments set ph_state=$2 where id=$1', [cid, `run:${k}|${t}`.slice(0, 120)]).catch(() => {}); }, link() {}, sources: [] };
    const note = await PH.jeypNote(jid, env);
    const cm = await many(`select u.username, k.body from jeyp_comments k join users u on u.id=k.owner where k.jeyp_id=$1 and k.id<>$2 and k.ph_state='' and k.body<>'' order by k.id desc limit 8`, [jid, cid]);
    const ctx = [`[audio Jeyp "${j.title}" (${j.secs} dtk) milik @${j.ou}; ini komentar di kartu Jeyp itu, bukan di post biasa]`, note ? `isi audio (hasil telinga yang tersimpan): ${note}` : 'isi audionya belum bisa didengar (gagal diproses); bilang jujur kalau ditanya isinya', cm.length ? 'komentar lain: ' + cm.reverse().map((x) => `@${x.username}: ${x.body.slice(0, 160)}`).join(' | ') : ''].filter(Boolean).join('\n');
    let reply;
    try {
      const r = await PH.askFull(u.id, clean, { ctx: [ctx, await PH.buildContext(clean.slice(0, PH.PH_MAX_IN))].filter(Boolean).join('\n'), allowId: 0, who: `@${u.username}`, where: 'komentar', onStep: (st) => { q('update jeyp_comments set ph_state=$2 where id=$1', [cid, label(st)]).catch(() => {}); }, onText: PH.throttleText((t) => q("update jeyp_comments set body=$2 where id=$1 and ph_state<>''", [cid, String(t).slice(0, 500)]).catch(() => {})) });
      reply = r.reply;
    } catch (e) { if (e.code === 'ddouq_limit') reply = PH.LIMIT_LINES[Math.floor(Math.random() * PH.LIMIT_LINES.length)]; else throw e; }
    await q(`update jeyp_comments set body=$2, ph_state='', created=$3 where id=$1`, [cid, String(reply).slice(0, 500), now()]);
  } catch (e) { if (cid) await q('delete from jeyp_comments where id=$1', [cid]).catch(() => {}); }
}

/** Diagnostik internal hanya untuk pemegang CRON_SECRET. */
function cronOk(req, url) {
  const k = process.env.CRON_SECRET; if (!k) return false;
  const got = Buffer.from(String(req.headers.authorization || '').replace('Bearer ', ''));
  const ka = Buffer.from(k);
  return got.length === ka.length && timingSafeEqual(got, ka);
}

export async function handle(req, url) {
  const m0 = req.method;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path === '/cron/sweep') { if (!cronOk(req, url)) throw new ApiErr('unauthorized', 401); return { ok: true, ...(await sweep(true)), chat: await chatSweep() }; }
  if (path === '/cron/reminder') {
    const k = process.env.CRON_SECRET, got = String(req.headers.authorization || '').replace('Bearer ', '');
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
    if (me && me.status !== 'active' && !bolehDiblokir(m0, path)) throw new ApiErr('banned', 403);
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


// ───────── Pesan (chat) E2EE + blokir — lihat docs/chat-e2e.md ─────────
// Server hanya menyimpan ciphertext. Tiap pesan punya dua salinan (env_s pengirim, env_r penerima); "hapus" = salinan itu benar-benar dibuang.
const DM_ENV_MAX = 22000, DM_MEDIA_MAX = 4 * 1024 * 1024, DM_DAY = 86400000, DM_KINDS = ['text', 'image', 'video', 'audio', 'voice', 'react'];
const pairOf = (x, y) => (Number(x) < Number(y) ? [Number(x), Number(y)] : [Number(y), Number(x)]);
const sideOf = (th, id) => (Number(th.a) === Number(id) ? 'a' : 'b');
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

async function dmPeer(name) {
  const p = await one(`select id, username, name, av_ver, verified, status, seen_at from users where username=$1`, [String(name || '').toLowerCase()]);
  if (!p || p.status !== 'active') throw new ApiErr('not_found', 404);
  return p;
}
async function blockState(me, peer) {
  const r = await many('select blocker from blocks where (blocker=$1 and blocked=$2) or (blocker=$2 and blocked=$1)', [me, peer]);
  return { by_me: r.some((x) => Number(x.blocker) === Number(me)), me: r.some((x) => Number(x.blocker) === Number(peer)) };
}
const dmThread = (u, p) => { const [a, b] = pairOf(u, p); return one('select * from dm_threads where a=$1 and b=$2', [a, b]); };
const online = (p) => now() - Number(p.seen_at || 0) <= 45000; // denyut tiap 20 dtk selama Hulhup terbuka

// Hapus nyata: baris yang kedua salinannya sudah tiada, pesan kedaluwarsa, dan media yatim dibuang beserta datanya.
let lastPurge = 0;
async function chatPurge(force) {
  if (!force && now() - lastPurge < 30000) return; lastPurge = now();
  const t = now();
  await q(`with d as (delete from dm_msgs where (expires is not null and expires <= $1) or (not vis_s and not vis_r) returning media)
           delete from dm_media where id in (select media from d where media is not null)`, [t]);
  await q('delete from dm_media where exp is not null and exp <= $1', [t]);
  await q(`delete from dm_media where created < $1 and id not in (select media from dm_msgs where media is not null)`, [t - 3600000]);
}
// Server hanya cadangan: isi (envelope + media) pesan yang lebih lama dari 5 terakhir dibuang, TAPI hanya
// setelah kedua sisi melapor sudah menyimpannya di perangkat (POST /chats/:user/saved). Baris kosongnya
// tetap ada supaya "hapus untuk semua" masih sampai. Klien lama tidak pernah melapor, jadi tidak ada yang hilang.
export const DM_KEEP = 5;
async function dmPrune(th) {
  const t = now();
  // Video tidak ikut cadangan: begitu kedua sisi sudah menyimpannya di perangkat, berkasnya langsung dihapus dari server.
  await q(`delete from dm_media where id in (select media from dm_msgs where thread=$1 and kind='video' and media is not null and not once and vis<=$2 and (saved_s or not vis_s) and (saved_r or not vis_r))`, [th, t]);
  const edge = await one(`select vis, id from dm_msgs where thread=$1 and kind<>'react' and not gone and vis<=$2 and (vis_s or vis_r)
    and (expires is null or expires>$2) order by vis desc, id desc offset ${DM_KEEP - 1} limit 1`, [th, t]);
  if (!edge) return;
  await q(`with old as (select id, media from dm_msgs where thread=$1 and (vis, id) < ($2, $3) and not pruned and not gone
      and (saved_s or not vis_s) and (saved_r or not vis_r) and (lock_until is null or lock_until<=$4) and (not once or opened_at is not null)),
    upd as (update dm_msgs m set env_s=null, env_r=null, media=null, pruned=true from old where m.id=old.id)
    delete from dm_media where id in (select media from old where media is not null)`, [th, edge.vis, edge.id, t]);
}
// Buang salinan milik `me` pada semua (atau sebagian) pesan satu percakapan.
const dropCopies = (tq, me, where, params) => tq(`update dm_msgs set
    vis_s = case when sender=$1 then false else vis_s end, env_s = case when sender=$1 then null else env_s end,
    vis_r = case when sender<>$1 then false else vis_r end, env_r = case when sender<>$1 then null else env_r end, upd=${now()}
  where ${where}`, [me, ...params]);

async function chatUnread(id) {
  const t = now();
  const r = await one(`select count(*)::int n from dm_msgs m join dm_threads h on h.id=m.thread
    where m.sender<>$1 and (h.a=$1 or h.b=$1) and m.vis_r and not m.gone and m.kind<>'react' and m.vis<=$2 and (m.expires is null or m.expires>$2)
      and m.vis > case when h.a=$1 then h.read_a else h.read_b end`, [id, t]);
  return r.n;
}

// — kunci akun —
route('GET', /^\/chat\/key$/, async (c) => {
  const u = c.need();
  const k = await one('select pub, wrapped, ver from chat_keys where user_id=$1', [u.id]);
  return k ? { has: true, pub: k.pub, wrapped: k.wrapped, ver: k.ver } : { has: false };
});
const chkKey = (b) => {
  const pub = String(b.pub ?? ''), wrapped = String(b.wrapped ?? '');
  if (!B64.test(pub) || Buffer.from(pub, 'base64').length !== 65 || Buffer.from(pub, 'base64')[0] !== 4) throw new ApiErr('bad_request', 400);
  if (wrapped.length < 40 || wrapped.length > 4000) throw new ApiErr('bad_request', 400);
  try { const w = JSON.parse(wrapped); if (w.v !== 1 || !w.salt || !w.iv || !w.ct || !(w.iter >= 100000)) throw 0; } catch { throw new ApiErr('bad_request', 400); }
  return { pub, wrapped };
};
route('PUT', /^\/chat\/key$/, async (c) => {
  const u = c.need(); await hit(`ck:${u.id}`, 20, 3600);
  const { pub, wrapped } = chkKey(c.body);
  const r = await q('insert into chat_keys(user_id, pub, wrapped, ver, created) values ($1,$2,$3,1,$4) on conflict do nothing', [u.id, pub, wrapped, now()]);
  if (!r.rowCount) throw new ApiErr('exists', 409);
  return { ok: true, ver: 1 };
});
route('POST', /^\/chat\/key\/change$/, async (c) => {
  const u = c.need(); await hit(`ck:${u.id}`, 20, 3600);
  const wrapped = String(c.body.wrapped ?? '');
  chkKey({ pub: (await one('select pub from chat_keys where user_id=$1', [u.id]))?.pub ?? '', wrapped });
  const r = await q('update chat_keys set wrapped=$2 where user_id=$1', [u.id, wrapped]);
  if (!r.rowCount) throw new ApiErr('no_key_me', 404);
  return { ok: true };
});
route('POST', /^\/chat\/key\/reset$/, async (c) => {
  const u = c.need(); await hit(`ck:${u.id}`, 10, 3600);
  const { pub, wrapped } = chkKey(c.body);
  const ver = await tx(async (t) => {
    const qq = (s, p) => t.query(s, p);
    await dropCopies(qq, u.id, 'thread in (select id from dm_threads where a=$1 or b=$1)', []);
    const r = await t.query(`insert into chat_keys(user_id, pub, wrapped, ver, created) values ($1,$2,$3,1,$4)
      on conflict (user_id) do update set pub=excluded.pub, wrapped=excluded.wrapped, ver=chat_keys.ver+1, created=excluded.created returning ver`, [u.id, pub, wrapped, now()]);
    return r.rows[0].ver;
  });
  await chatPurge(true);
  return { ok: true, ver };
});
route('GET', /^\/chat\/keys\/([a-z0-9_]+)$/, async (c, m) => {
  c.need(); const p = await dmPeer(m[1]);
  const k = await one('select pub, ver from chat_keys where user_id=$1', [p.id]);
  if (!k) throw new ApiErr('no_key', 404);
  return { pub: k.pub, ver: k.ver };
});

// — daftar percakapan —
route('GET', /^\/chats$/, async (c) => {
  const u = c.need(); await chatPurge();
  const t = now();
  const rows = await many(`select h.id, h.a, h.ttl, x.username, x.name, x.av_ver, x.verified, x.seen_at,
      case when h.a=$1 then h.read_a else h.read_b end rd,
      case when h.a=$1 then (case when h.rcpt_b then h.read_b else 0 end) else (case when h.rcpt_a then h.read_a else 0 end) end p_read,
      case when h.a=$1 then h.deliv_b else h.deliv_a end p_deliv,
      exists(select 1 from blocks bl where bl.blocker=$1 and bl.blocked=x.id) blocked,
      (select count(*)::int from dm_msgs k where k.thread=h.id and k.sender<>$1 and k.vis_r and not k.gone and k.kind<>'react' and k.vis<=$2 and (k.expires is null or k.expires>$2)
         and k.vis > case when h.a=$1 then h.read_a else h.read_b end) unread,
      l.id l_id, l.kind l_kind, l.sender l_sender, l.created l_created, l.vis l_vis, l.gone l_gone, l.once l_once, l.lock_until l_lock, l.opened_at l_opened,
      case when l.sender=$1 then l.env_s else l.env_r end l_env
    from dm_threads h join users x on x.id = case when h.a=$1 then h.b else h.a end and x.status='active'
    left join lateral (select * from dm_msgs k where k.thread=h.id and k.kind<>'react' and (not k.pruned or k.gone) and k.vis<=$2 and (k.expires is null or k.expires>$2)
        and (case when k.sender=$1 then k.vis_s else k.vis_r end) order by k.vis desc, k.id desc limit 1) l on true
    where (h.a=$1 and not h.hid_a) or (h.b=$1 and not h.hid_b)
    order by greatest(h.last_at, coalesce(l.vis,0)) desc limit 100`, [u.id, t]);
  return { items: rows.map((r) => ({ ...mini(r), online: online(r), unread: r.unread, blocked: !!r.blocked, ttl: Number(r.ttl), peer_read: Number(r.p_read), peer_delivered: Number(r.p_deliv),
    last: r.l_id ? { id: Number(r.l_id), kind: r.l_kind, mine: Number(r.l_sender) === Number(u.id), created: Number(r.l_created), vis: Number(r.l_vis), gone: !!r.l_gone, once: !!r.l_once,
      ...(r.l_lock && Number(r.l_lock) > t && Number(r.l_sender) !== Number(u.id) ? { lock_until: Number(r.l_lock) } : {}),
      ...(!r.l_gone && r.l_env && !(r.l_once && Number(r.l_sender) !== Number(u.id)) && !(r.l_lock && Number(r.l_lock) > t && Number(r.l_sender) !== Number(u.id)) ? { env: r.l_env } : {}) } : null })) };
});

// — isi percakapan —
const dmItems = (rows, me, t) => rows.map((r) => {
  const mine = Number(r.sender) === Number(me), locked = !mine && r.lock_until && Number(r.lock_until) > t;
  const it = { id: Number(r.id), mine, kind: r.kind, created: Number(r.created), vis: Number(r.vis), gone: !!r.gone, once: !!r.once, opened: !!r.opened_at };
  if (r.gone) it.gone_at = Number(r.gone_at);
  if (locked) it.lock_until = Number(r.lock_until);
  if (r.expires) it.expires = Number(r.expires);
  if (r.media && !r.gone) it.media = r.media;
  const env = mine ? r.env_s : r.env_r;
  if (!r.gone && env && !locked && !(r.once && !mine)) it.env = env;
  return it;
});
route('GET', /^\/chats\/([a-z0-9_]+)\/messages$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  if (Number(p.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  await chatPurge();
  const t = now(), bs = await blockState(u.id, p.id);
  const head = { peer: { ...mini(p), online: online(p) }, blocked_by_me: bs.by_me, can_send: !bs.by_me && !bs.me, now: t };
  const th = await dmThread(u.id, p.id);
  if (!th) return { ...head, settings: { ttl: 0, receipts: true, peer_receipts: true }, items: [], pending: [], peer_read: 0, peer_delivered: 0, more: false };
  const me = sideOf(th, u.id), pe = me === 'a' ? 'b' : 'a';
  const vis = `(case when m.sender=$2 then m.vis_s else m.vis_r end) and (m.expires is null or m.expires>$3) and (not m.pruned or m.gone)`;
  const sel = `select m.* from dm_msgs m where m.thread=$1 and ${vis}`;
  const since = Math.max(0, Number(c.query.since) || 0), before = Math.max(0, Number(c.query.before) || 0);
  let rows, more = false;
  if (since) rows = await many(`${sel} and m.vis<=$3 and greatest(m.vis, m.upd) >= $4 order by m.vis asc, m.id asc limit 200`, [th.id, u.id, t, since]);
  else if (before) { rows = await many(`${sel} and m.vis<=$3 and (m.vis, m.id) < (select vis, id from dm_msgs where id=$4) order by m.vis desc, m.id desc limit 41`, [th.id, u.id, t, before]); more = rows.length > 40; rows = rows.slice(0, 40).reverse(); }
  else { rows = await many(`${sel} and m.vis<=$3 order by m.vis desc, m.id desc limit 41`, [th.id, u.id, t]); more = rows.length > 40; rows = rows.slice(0, 40).reverse(); }
  const pend = await many(`select m.* from dm_msgs m where m.thread=$1 and m.sender=$2 and m.vis_s and m.vis>$3 order by m.vis asc limit 50`, [th.id, u.id, t]);
  if (rows.some((r) => Number(r.sender) !== Number(u.id))) await q(`update dm_threads set deliv_${me}=greatest(deliv_${me}, $2) where id=$1`, [th.id, t]);
  return { ...head, settings: { ttl: Number(th.ttl), receipts: th[`rcpt_${me}`], peer_receipts: th[`rcpt_${pe}`] },
    items: dmItems(rows, u.id, t), pending: dmItems(pend, u.id, t).map((x) => ({ ...x, pending: true })), more,
    peer_read: th[`rcpt_${pe}`] ? Number(th[`read_${pe}`]) : 0, peer_delivered: Number(th[`deliv_${pe}`]) };
});

route('POST', /^\/chats\/([a-z0-9_]+)\/messages$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  if (Number(p.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  await hit(`dm:${u.id}`, 90, 60);
  const b = c.body, cid = String(b.cid ?? ''), kind = String(b.kind ?? '');
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(cid)) throw new ApiErr('bad_request', 400);
  if (!DM_KINDS.includes(kind)) throw new ApiErr('bad_kind', 400);
  const es = String(b.envs?.me ?? ''), er = String(b.envs?.peer ?? '');
  if (!es || !er) throw new ApiErr('empty', 400);
  if (es.length > DM_ENV_MAX || er.length > DM_ENV_MAX) throw new ApiErr('too_long', 400);
  if (!B64.test(es) || !B64.test(er)) throw new ApiErr('bad_envs', 400);
  const bs = await blockState(u.id, p.id);
  if (bs.by_me) throw new ApiErr('blocked_by_me', 403);
  if (bs.me) throw new ApiErr('cant_message', 403); // sengaja tidak memberi tahu bahwa akun ini diblokir
  const km = await one('select pub, ver from chat_keys where user_id=$1', [u.id]);
  if (!km) throw new ApiErr('no_key_me', 404);
  const kp = await one('select pub, ver from chat_keys where user_id=$1', [p.id]);
  if (!kp) throw new ApiErr('no_key', 404);
  if (Number(b.kv?.me) !== km.ver || Number(b.kv?.peer) !== kp.ver) { const e = new ApiErr('stale_keys', 409); e.extra = { me: km, peer: kp }; throw e; }
  const t = now(), react = kind === 'react';
  const at = b.at == null ? 0 : Number(b.at), lock = b.lock_until == null ? 0 : Number(b.lock_until), ttlm = b.ttl == null ? 0 : Number(b.ttl);
  const once = !!b.once;
  if (react && (once || at || lock)) throw new ApiErr('bad_request', 400);
  if (once && !['image', 'video', 'audio', 'voice'].includes(kind)) throw new ApiErr('bad_request', 400);
  if ((at && (!(at > t + 5000) || at > t + 30 * DM_DAY)) || (lock && (!(lock > t + 5000) || lock > t + 30 * DM_DAY))) throw new ApiErr('bad_time', 400);
  if (ttlm && (!(ttlm >= 10000) || ttlm > 30 * DM_DAY)) throw new ApiErr('bad_time', 400);
  let media = null;
  if (b.media) {
    media = String(b.media);
    const mr = await one('select 1 from dm_media where id=$1 and owner=$2 and peer=$3', [media, u.id, p.id]);
    if (!mr) throw new ApiErr('bad_request', 400);
  } else if (['image', 'video', 'audio', 'voice'].includes(kind)) throw new ApiErr('bad_request', 400);
  const [a, bb] = pairOf(u.id, p.id);
  const r = await tx(async (tr) => {
    const th = (await tr.query('insert into dm_threads(a, b) values ($1,$2) on conflict (a,b) do update set a=excluded.a returning *', [a, bb])).rows[0];
    const dup = (await tr.query('select id, created, vis, expires from dm_msgs where sender=$1 and cid=$2', [u.id, cid])).rows[0];
    if (dup) return { id: Number(dup.id), created: Number(dup.created), vis: Number(dup.vis), expires: dup.expires ? Number(dup.expires) : null, dup: true };
    const vis = at || t, tt = ttlm || Number(th.ttl) || 0, expires = tt ? vis + tt : null;
    const id = (await tr.query(`insert into dm_msgs(thread, sender, cid, kind, env_s, env_r, once, lock_until, media, created, vis, upd, expires, pushed)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$10,$12,$13) returning id`, [th.id, u.id, cid, kind, es, er, once, lock || null, media, t, vis, expires, react || vis > t])).rows[0].id;
    if (!react && !at) await tr.query('update dm_threads set last_at=$2, hid_a=false, hid_b=false where id=$1', [th.id, t]);
    else if (!react) await tr.query('update dm_threads set hid_a=false, hid_b=false where id=$1', [th.id]);
    return { id: Number(id), created: t, vis, expires };
  });
  if (!r.dup && !react && !at) pushLater(p.id, 'dm', u.id);
  return { ok: true, id: r.id, created: r.created, vis: r.vis, expires: r.expires };
});

route('POST', /^\/chats\/([a-z0-9_]+)\/read$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  const th = await dmThread(u.id, p.id); if (!th) return { ok: true };
  const me = sideOf(th, u.id), t = now();
  await q(`update dm_threads set read_${me}=greatest(read_${me}, coalesce((select max(vis) from dm_msgs where thread=$1 and sender<>$2 and vis<=$3 and not gone), 0)), deliv_${me}=greatest(deliv_${me}, $3) where id=$1`, [th.id, u.id, t]);
  return { ok: true };
});

// Perangkat melapor pesan mana yang sudah tersimpan lengkap (termasuk media) di perangkatnya.
route('POST', /^\/chats\/([a-z0-9_]+)\/saved$/, async (c, m) => {
  const u = c.need(); await hit(`dsv:${u.id}`, 120, 60); const p = await dmPeer(m[1]);
  const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 200);
  const th = await dmThread(u.id, p.id); if (!th || !ids.length) return { ok: true };
  await q(`update dm_msgs set saved_s = saved_s or sender=$3, saved_r = saved_r or sender<>$3 where id = any($1::bigint[]) and thread=$2 and vis<=$4`, [ids, th.id, u.id, now()]);
  await dmPrune(th.id);
  return { ok: true };
});

route('POST', /^\/chats\/messages\/(\d+)\/open$/, async (c, m) => {
  const u = c.need(); const t = now();
  const g = await one('select m.*, h.a, h.b from dm_msgs m join dm_threads h on h.id=m.thread where m.id=$1', [m[1]]);
  if (!g || !(Number(g.a) === Number(u.id) || Number(g.b) === Number(u.id))) throw new ApiErr('not_found', 404);
  if (Number(g.sender) === Number(u.id) || !g.once || g.gone || !g.vis_r) throw new ApiErr('forbidden', 403);
  if (g.lock_until && Number(g.lock_until) > t) throw new ApiErr('locked', 403);
  const r = await one(`update dm_msgs set opened_at=$2, upd=$2, env_r=null where id=$1 and opened_at is null and env_r is not null returning (select env_r from dm_msgs where id=$1) env`, [g.id, t]);
  if (!r) throw new ApiErr('consumed', 410);
  if (g.media) await q('update dm_media set exp=$2 where id=$1', [g.media, t + 300000]);
  return { env: r.env };
});

route('POST', /^\/chats\/messages\/delete$/, async (c) => {
  const u = c.need(); await hit(`dd:${u.id}`, 60, 60);
  const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 200);
  if (!ids.length) throw new ApiErr('bad_request', 400);
  const all = c.body.scope === 'all', t = now();
  let n = 0;
  if (all) {
    const r = await q(`update dm_msgs set gone=true, gone_at=$2, upd=$2, env_s=null, env_r=null, once=false, lock_until=null where id = any($1::bigint[]) and sender=$3 and not gone`, [ids, t, u.id]);
    n = r.rowCount;
    await q(`delete from dm_media where id in (select media from dm_msgs where id = any($1::bigint[]) and sender=$2 and gone and media is not null)`, [ids, u.id]);
    await q(`update dm_msgs set media=null where id = any($1::bigint[]) and sender=$2 and gone`, [ids, u.id]);
  } else {
    const r = await dropCopies((s, p) => q(s, p), u.id, `id = any($2::bigint[]) and thread in (select id from dm_threads where a=$1 or b=$1)`, [ids]);
    n = r.rowCount;
  }
  await chatPurge(true);
  return { ok: true, n };
});
route('DELETE', /^\/chats\/scheduled\/(\d+)$/, async (c, m) => {
  const u = c.need(); const t = now();
  const g = await one('select media from dm_msgs where id=$1 and sender=$2 and vis>$3', [m[1], u.id, t]);
  if (!g) throw new ApiErr('not_found', 404);
  await q('delete from dm_msgs where id=$1', [m[1]]);
  if (g.media) await q('delete from dm_media where id=$1', [g.media]);
  return { ok: true };
});

route('POST', /^\/chats\/([a-z0-9_]+)\/settings$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  const [a, b] = pairOf(u.id, p.id);
  await q('insert into dm_threads(a, b) values ($1,$2) on conflict do nothing', [a, b]);
  const th = await dmThread(u.id, p.id), me = sideOf(th, u.id), pe = me === 'a' ? 'b' : 'a';
  if (c.body.ttl !== undefined) {
    const ttl = Number(c.body.ttl);
    if (!(ttl === 0 || (ttl >= 10000 && ttl <= 365 * DM_DAY))) throw new ApiErr('bad_time', 400);
    await q('update dm_threads set ttl=$2 where id=$1', [th.id, ttl]);
  }
  if (c.body.receipts !== undefined) await q(`update dm_threads set rcpt_${me}=$2 where id=$1`, [th.id, !!c.body.receipts]);
  const n = await dmThread(u.id, p.id);
  return { settings: { ttl: Number(n.ttl), receipts: n[`rcpt_${me}`], peer_receipts: n[`rcpt_${pe}`] } };
});
route('POST', /^\/chats\/([a-z0-9_]+)\/(clear|hide)$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  const th = await dmThread(u.id, p.id); if (!th) return { ok: true };
  await dropCopies((s, pr) => q(s, pr), u.id, 'thread=$2', [th.id]);
  if (m[2] === 'hide') await q(`update dm_threads set hid_${sideOf(th, u.id)}=true where id=$1`, [th.id]);
  await chatPurge(true);
  return { ok: true };
});

// `away`: Hulhup ditutup/disembunyikan, status online langsung mati.
route('POST', /^\/chats\/ping$/, async (c) => { const u = c.need(); await q('update users set seen_at=$2 where id=$1', [u.id, c.body?.away === true ? 0 : now()]); return { ok: true }; });

route('POST', /^\/chats\/media$/, async (c) => {
  const u = c.need(); await hit(`dmu:${u.id}`, 60, 3600);
  const p = await dmPeer(c.query.to);
  if (Number(p.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  const bs = await blockState(u.id, p.id); if (bs.by_me || bs.me) throw new ApiErr('cant_message', 403);
  const raw = await readBody(c.req, DM_MEDIA_MAX + 64);
  if (raw.length < 29) throw new ApiErr('bad_request', 400);
  const id = randomBytes(18).toString('base64url');
  await q('insert into dm_media(id, owner, peer, data, created) values ($1,$2,$3,$4,$5)', [id, u.id, p.id, raw, now()]);
  return { id };
});
route('GET', /^\/chats\/media\/([A-Za-z0-9_-]+)$/, async (c, m) => {
  const u = c.need(); const t = now();
  const r = await one('select data, owner, peer, exp from dm_media where id=$1', [m[1]]);
  if (!r || ![Number(r.owner), Number(r.peer)].includes(Number(u.id)) || (r.exp && Number(r.exp) <= t)) throw new ApiErr('not_found', 404);
  return { binary: r.data, mime: 'application/octet-stream', cache: 'private, no-store' };
});

route('POST', /^\/users\/([a-z0-9_]+)\/block$/, async (c, m) => {
  const u = c.need(); await hit(`blk:${u.id}`, 30, 60);
  const p = await dmPeer(m[1]);
  if (Number(p.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  await q('insert into blocks(blocker, blocked, created) values ($1,$2,$3) on conflict do nothing', [u.id, p.id, now()]);
  return { blocked: true };
});
route('DELETE', /^\/users\/([a-z0-9_]+)\/block$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  await q('delete from blocks where blocker=$1 and blocked=$2', [u.id, p.id]);
  return { blocked: false };
});
route('GET', /^\/me\/blocks$/, async (c) => {
  const u = c.need();
  const rows = await many('select x.username, x.name, x.av_ver, x.verified from blocks b join users x on x.id=b.blocked where b.blocker=$1 order by b.created desc limit 200', [u.id]);
  return { users: rows.map(mini) };
});

// ---------- telepon suara (docs/calls.md) ----------
const CALL_RING_MS = 45000, CALL_KEEP_MS = 90 * DM_DAY, CALL_REASONS = ['ended', 'rejected', 'missed', 'busy'];
const callOut = (r, me) => ({ id: r.id, video: false, state: r.state, reason: r.reason || null, mine: Number(r.caller) === Number(me), created: Number(r.created), answered: r.answered ? Number(r.answered) : 0, ended: r.ended ? Number(r.ended) : 0, rang: r.rang ? Number(r.rang) : 0, secs: r.answered && r.ended ? Math.max(0, Math.round((Number(r.ended) - Number(r.answered)) / 1000)) : 0 });
// Tutup panggilan: baris sinyal lama dihapus nyata, lalu satu sinyal "end" untuk tiap pihak (yang dituju) supaya polling tahu.
async function callClose(call, reason, notifyBoth) {
  const t = now();
  const r = await one(`update calls set state='ended', reason=$2, ended=$3 where id=$1 and state<>'ended' returning *`, [call.id, reason, t]);
  if (!r) return null;
  await q('delete from call_sig where call=$1', [r.id]);
  for (const to of notifyBoth) await q(`insert into call_sig(call, to_user, kind, blob, created) values ($1,$2,'end','',$3)`, [r.id, to, t]);
  if (reason === 'missed') pushLater(Number(r.callee), 'missed_call', Number(r.caller));
  return r;
}
// Ringing > 45 dtk otomatis missed (dipanggil saat dibaca dan dari sweep).
async function callExpire() {
  const rows = await many(`select * from calls where state='ringing' and created<$1`, [now() - CALL_RING_MS]);
  for (const r of rows) await callClose(r, 'missed', [Number(r.caller), Number(r.callee)]);
  return rows.length;
}
async function callOf(c, id, lock) {
  const r = await one('select * from calls where id=$1', [String(id)]);
  if (!r || ![Number(r.caller), Number(r.callee)].includes(Number(c.id))) throw new ApiErr('not_found', 404);
  return r;
}
route('GET', /^\/calls\/ice$/, async (c) => {
  const u = c.need(); await hit(`ice:${u.id}`, 60, 3600);
  const id = process.env.CF_TURN_KEY_ID, tk = process.env.CF_TURN_KEY_TOKEN;
  const stun = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], turn: false };
  // TURN dari penyedia mana pun: TURN_URLS (dipisah koma), TURN_USERNAME, TURN_CREDENTIAL.
  const urls = String(process.env.TURN_URLS || '').split(',').map((x) => x.trim()).filter((x) => /^turns?:/.test(x));
  if (urls.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) return { iceServers: [...stun.iceServers, { urls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL }], turn: true };
  if (!id || !tk) return stun;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 3600 }),
    });
    const j = await r.json();
    const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
    if (!r.ok || !list.length) return stun;
    return { iceServers: list, turn: true };
  } catch { return stun; }
});
// Diagnosis TURN: benar-benar meminta relay dari server, hanya melaporkan berhasil/tidak per alamat.
route('GET', /^\/calls\/turncheck$/, async (c) => {
  await hit(`turnchk:${c.ip}`, 6, 600);
  const urls = String(process.env.TURN_URLS || '').split(',').map((x) => x.trim()).filter((x) => /^turns?:/.test(x));
  const user = process.env.TURN_USERNAME || '', pass = process.env.TURN_CREDENTIAL || '';
  if (!urls.length || !user || !pass) return { configured: false };
  return { configured: true, results: await Promise.all(urls.slice(0, 4).map((u) => checkOne(u, user, pass))) };
});
// Catatan teknis dari perangkat saat panggilan gagal/tersambung (hanya jenis kandidat, tanpa alamat).
route('POST', /^\/calls\/([A-Za-z0-9_-]+)\/diag$/, async (c, m) => {
  const u = c.need(); await hit(`cdiag:${u.id}`, 60, 600);
  const t = String(c.body.d ?? '').replace(/[^a-z0-9=,;:_ -]/gi, '').slice(0, 300);
  await q(`update calls set diag=left(diag || $3, 900) where id=$1 and (caller=$2 or callee=$2)`, [m[1], u.id, t + ' | ']);
  return { ok: true };
});
route('GET', /^\/calls\/incoming$/, async (c) => {
  const u = c.need(); await hit(`cinc:${u.id}`, 300, 60); await callExpire();
  const rows = await many(`select k.*, x.username, x.name, x.av_ver, x.verified,
      (select blob from call_sig s where s.call=k.id and s.to_user=$1 and s.kind='offer' order by s.id desc limit 1) offer
    from calls k join users x on x.id=k.caller where k.callee=$1 and k.state='ringing' order by k.created desc limit 5`, [u.id]);
  // perangkat penerima sudah mengambilnya = berdering di sana
  const fresh = rows.filter((r) => !r.rang).map((r) => r.id);
  if (fresh.length) await q(`update calls set rang=$2 where id = any($1) and rang is null`, [fresh, now()]);
  return { items: rows.map((r) => ({ ...callOut(r, u.id), from: mini(r), offer: r.offer || null })) };
});
route('GET', /^\/calls\/history$/, async (c) => {
  const u = c.need(); await hit(`chis:${u.id}`, 120, 60); await callExpire();
  const who = String(c.query.user ?? '').toLowerCase(), before = Number(c.query.before) || 9e15;
  const rows = await many(`select k.*, x.username, x.name, x.av_ver, x.verified
    from calls k join users x on x.id = case when k.caller=$1 then k.callee else k.caller end
    where ((k.caller=$1 and not k.hide_caller) or (k.callee=$1 and not k.hide_callee)) and k.state='ended' and k.created<$2 and ($3='' or x.username=$3)
    order by k.created desc limit 50`, [u.id, before, who]);
  return { items: rows.map((r) => ({ ...callOut(r, u.id), peer: mini(r) })) };
});
// Hapus riwayat: disembunyikan hanya di sisi sendiri; lawan bicara tetap punya catatannya.
route('POST', /^\/calls\/history\/delete$/, async (c) => {
  const u = c.need(); await hit(`chdel:${u.id}`, 120, 60);
  const all = c.body.all === true, who = String(c.body.user ?? '').toLowerCase();
  const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).map(String).slice(0, 200);
  if (!all && !ids.length) return { ok: true, n: 0 };
  let n = 0;
  for (const [mine, other, hide] of [['caller', 'callee', 'hide_caller'], ['callee', 'caller', 'hide_callee']]) {
    const r = await q(`update calls set ${hide}=true where ${mine}=$1 and not ${hide} and state='ended'
      and ($2::boolean or id = any($3)) and ($4='' or ${other} in (select id from users where username=$4))`, [u.id, all, ids, who]);
    n += r.rowCount;
  }
  return { ok: true, n };
});
route('POST', /^\/calls\/([A-Za-z0-9_-]+)\/ringing$/, async (c, m) => {
  const u = c.need(); await hit(`crng:${u.id}`, 120, 60);
  const k = await callOf(u, m[1]);
  if (Number(k.callee) !== Number(u.id)) throw new ApiErr('forbidden', 403);
  if (k.state === 'ringing') await q(`update calls set rang=$2 where id=$1 and rang is null`, [k.id, now()]);
  return { ok: true };
});
route('POST', /^\/calls\/([a-z0-9_]+)$/, async (c, m) => {
  const u = c.need(); const p = await dmPeer(m[1]);
  if (Number(p.id) === Number(u.id)) throw new ApiErr('forbidden', 403);
  await hit(`call:${u.id}`, 20, 600);
  const blob = String(c.body.blob ?? '');
  if (!blob) throw new ApiErr('empty', 400);
  if (blob.length > DM_ENV_MAX) throw new ApiErr('too_long', 400);
  if (!B64.test(blob)) throw new ApiErr('bad_envs', 400);
  const bs = await blockState(u.id, p.id);
  if (bs.by_me) throw new ApiErr('blocked_by_me', 403);
  if (bs.me) throw new ApiErr('cant_message', 403);
  await callExpire();
  const busy = await one(`select 1 x from calls where state<>'ended' and (caller in ($1,$2) or callee in ($1,$2)) limit 1`, [u.id, p.id]);
  if (busy) throw new ApiErr('busy', 409);
  const id = randomBytes(15).toString('base64url'), t = now(), video = false; // panggilan video sudah dihapus
  await q(`insert into calls(id, caller, callee, video, state, created) values ($1,$2,$3,$4,'ringing',$5)`, [id, u.id, p.id, video, t]);
  await q(`insert into call_sig(call, to_user, kind, blob, created) values ($1,$2,'offer',$3,$4)`, [id, p.id, blob, t]);
  pushLater(Number(p.id), 'call', Number(u.id), JSON.stringify({ id, video }));
  return { ok: true, id, video, created: t, ring_ms: CALL_RING_MS };
});
route('GET', /^\/calls\/([A-Za-z0-9_-]+)\/signals$/, async (c, m) => {
  const u = c.need(); await hit(`csig:${u.id}`, 600, 60); await callExpire();
  const k = await callOf(u, m[1]);
  const since = Math.max(0, Number(c.query.since) || 0);
  const rows = await many('select id, kind, blob, created from call_sig where call=$1 and to_user=$2 and id>$3 order by id asc limit 200', [k.id, u.id, since]);
  return { call: callOut(k, u.id), items: rows.map((r) => ({ id: Number(r.id), kind: r.kind, blob: r.blob, created: Number(r.created) })) };
});
route('POST', /^\/calls\/([A-Za-z0-9_-]+)\/signal$/, async (c, m) => {
  const u = c.need(); await hit(`csg:${u.id}`, 1200, 60);
  const kind = String(c.body.kind ?? ''), blob = String(c.body.blob ?? '');
  if (!['offer', 'answer', 'ice'].includes(kind)) throw new ApiErr('bad_kind', 400);
  if (!blob) throw new ApiErr('empty', 400);
  if (blob.length > DM_ENV_MAX) throw new ApiErr('too_long', 400);
  if (!B64.test(blob)) throw new ApiErr('bad_envs', 400);
  await callExpire();
  const k = await callOf(u, m[1]);
  if (k.state === 'ended') throw new ApiErr('call_ended', 410);
  const to = Number(k.caller) === Number(u.id) ? Number(k.callee) : Number(k.caller);
  if (kind === 'answer' && Number(k.callee) !== Number(u.id) && k.state === 'ringing') throw new ApiErr('forbidden', 403);
  const t = now();
  const r = await one(`insert into call_sig(call, to_user, kind, blob, created) values ($1,$2,$3,$4,$5) returning id`, [k.id, to, kind, blob, t]);
  if (kind === 'answer' && k.state === 'ringing') await q(`update calls set state='active', answered=$2 where id=$1 and state='ringing'`, [k.id, t]);
  return { ok: true, id: Number(r.id) };
});
route('POST', /^\/calls\/([A-Za-z0-9_-]+)\/end$/, async (c, m) => {
  const u = c.need(); await hit(`cend:${u.id}`, 120, 60);
  const reason = String(c.body.reason ?? 'ended');
  if (!CALL_REASONS.includes(reason)) throw new ApiErr('bad_request', 400);
  const k = await callOf(u, m[1]);
  if (k.state === 'ended') return { ok: true, call: callOut(k, u.id) };
  const caller = Number(k.caller) === Number(u.id);
  // penelepon membatalkan saat masih berdering = tak terjawab bagi penerima
  const rs = k.state === 'ringing' && caller && reason === 'ended' ? 'missed' : reason;
  const other = caller ? Number(k.callee) : Number(k.caller);
  const r = await callClose(k, rs, [other]);
  return { ok: true, call: callOut(r || k, u.id) };
});

// Dipanggil cron/sweep: hapus yang kedaluwarsa + dorong pesan terjadwal yang baru tayang.
export async function chatSweep() {
  await chatPurge(true);
  const rows = await many(`update dm_msgs set pushed=true where not pushed and vis<=$1 returning sender, thread`, [now()]);
  for (const r of rows) {
    const th = await one('select a, b from dm_threads where id=$1', [r.thread]); if (!th) continue;
    pushLater(Number(th.a) === Number(r.sender) ? th.b : th.a, 'dm', r.sender);
  }
  const missed = await callExpire();
  const old = await many('delete from calls where created<$1 returning 1', [now() - CALL_KEEP_MS]);
  return { pushed: rows.length, calls_missed: missed, calls_deleted: old.length };
}
