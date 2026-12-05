// Paket (gratis / plus / pro): kuota foto-video, token ddouq, permintaan yang ditinjau admin.
import { q, one, many, tx } from './db.js';
import { ApiErr, now } from './util.js';

export const CYCLE = 30 * 86400e3, WARN = 5 * 86400e3, REFUND_WINDOW = 10 * 86400e3, TOKEN_WINDOW = 2 * 86400e3;
export const FREE_TOKENS = 3, MAX_VIDEO_SECS = 45;
// biaya kuota per jenis unggahan
// video: 1 kuota per 1,5 detik (dibulatkan ke atas), dihitung otomatis oleh sistem; foto tetap per paket
export const VIDEO_SECS_PER_QUOTA = 1.5;
export const COSTS = { plus: { photo: 3 }, pro: { photo: 2 } };
export const costOf = (plan, kind, secs) => {
  const c = COSTS[plan]; if (!c) return 0;
  if (kind === 'image') return c.photo;
  const raw = Math.max(0, Number(secs) || 0);
  if (Math.ceil(raw) > MAX_VIDEO_SECS) throw new ApiErr('video_too_long', 400);
  return Math.max(1, Math.ceil(raw / VIDEO_SECS_PER_QUOTA - 1e-9));
};

export const kvGet = async (k, d = '') => (await one('select v from kv where k=$1', [k]))?.v ?? d;
export const kvSet = (k, v) => q('insert into kv(k, v) values ($1,$2) on conflict (k) do update set v=excluded.v', [k, String(v)]);

export async function betaList() { return (await kvGet('beta_users', 'qih,hulhup')).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean); }
/** Fitur paket terlihat oleh akun ini? Bila admin sudah "launch" ke publik: semua akun; kalau belum: hanya akun pilihan admin. */
export async function isBeta(u) {
  if (!u) return false;
  if ((await kvGet('plan_public', '0')) === '1') return true;
  return (await betaList()).includes(String(u.username).toLowerCase());
}

const catalogRow = (key) => one('select * from catalog where key=$1', [key]);
export async function catalogList(all = false) {
  return many(`select * from catalog ${all ? '' : 'where active'} order by pos, key`);
}
export const priceView = (r) => {
  const price = Number(r.price), disc = Math.min(Number(r.discount || 0), price), cur = price - disc;
  return { key: r.key, kind: r.kind, label: r.label, quota: r.quota, tokens: r.tokens, amount: r.amount, price, discount: disc, now: cur, next: r.next_price === null || r.next_price === undefined ? price : Number(r.next_price), active: r.active };
};

/** Langganan aktif (plus/pro) atau null. */
export async function activeSub(uid) {
  const s = await one('select * from subs where user_id=$1', [uid]);
  if (!s || Number(s.end_at) <= now()) return null;
  return s;
}

export async function usedQuota(uid, startAt) {
  const r = await one('select coalesce(sum(cost),0)::int n from quota_use where user_id=$1 and used_at>=$2 and not refunded', [uid, startAt]);
  return Number(r.n);
}

export async function quotaState(uid, s) {
  const cat = await catalogRow(s.plan);
  const total = (cat?.quota ?? 0) + Number(s.carry) + Number(s.extra_quota);
  const used = await usedQuota(uid, Number(s.start_at));
  return { total, used, left: Math.max(0, total - used), plan_quota: cat?.quota ?? 0, carry: Number(s.carry), extra: Number(s.extra_quota) };
}

/** Batas token ddouq efektif: { lim, win } atau null (di luar uji coba / pakai aturan lama). */
export async function tokenRule(u) {
  if (!(await isBeta(u))) return null;
  const s = await activeSub(u.id);
  if (!s) return { lim: FREE_TOKENS, win: TOKEN_WINDOW };
  const cat = await catalogRow(s.plan);
  return { lim: (cat?.tokens ?? FREE_TOKENS) + Number(s.extra_tokens), win: TOKEN_WINDOW };
}

export async function tokenState(u) {
  const rule = await tokenRule(u); if (!rule) return null;
  const a = await one('select used, win_start, exempt from ddouq_access where user_id=$1', [u.id]);
  const live = a && Number(a.win_start) > 0 && now() - Number(a.win_start) < rule.win;
  const usedInputs = live ? Math.ceil(Number(a.used) / 2) : 0;
  return { lim: rule.lim, left: Math.max(0, rule.lim - usedInputs), resets_at: live ? Number(a.win_start) + rule.win : 0, has_access: !!a };
}

/** Biaya unggah media untuk pemilik paket; null = tidak pakai kuota (gratis, pakai slot rebutan). */
export async function chargePlan(u, kind, secs) {
  if (!(await isBeta(u))) return null;
  const s = await activeSub(u.id);
  if (!s) return null;
  const cost = costOf(s.plan, kind, secs);
  const st = await quotaState(u.id, s);
  if (cost > st.left) throw new ApiErr('quota_low', 402);
  return { cost, secs_max: kind === 'video' ? Math.ceil(Number(secs) || 0) : 0, plan: s.plan };
}
export const recordUse = (t, postId, uid, ch) => t.query('insert into quota_use(post_id, user_id, cost, secs_max, used_at) values ($1,$2,$3,$4,$5) on conflict (post_id) do nothing', [postId, uid, ch.cost, ch.secs_max, now()]);

/** Hapus post: kuota kembali bila dihapus dalam 10 hari sejak dipakai dan masih di siklus berjalan. */
export async function refundOnDelete(postId) {
  const r = await one('select * from quota_use where post_id=$1', [postId]);
  if (!r || r.refunded) return false;
  const s = await one('select start_at from subs where user_id=$1', [r.user_id]);
  const ok = s && Number(r.used_at) >= Number(s.start_at) && now() - Number(r.used_at) <= REFUND_WINDOW;
  if (ok) await q('update quota_use set refunded=true where post_id=$1', [postId]);
  return !!ok;
}

export async function planStatus(u) {
  if (!(await isBeta(u))) return { beta: false };
  const s = await one('select * from subs where user_id=$1', [u.id]);
  const act = s && Number(s.end_at) > now() ? s : null;
  const reqs = await many(`select id, kind, item, status, created from sub_requests where user_id=$1 and status='pending' order by id`, [u.id]);
  const cat = (await catalogList()).map(priceView);
  const qrOn = (await kvGet('pay_qr_on', '0')) === '1' && !!(await kvGet('pay_qr_key', ''));
  const out = { beta: true, plan: act ? act.plan : 'free', pending: reqs.map((r) => ({ id: Number(r.id), kind: r.kind, item: r.item })), catalog: cat, qr: qrOn, costs: Object.fromEntries(Object.entries(COSTS).map(([k, v]) => [k, { ...v, secs_per_quota: VIDEO_SECS_PER_QUOTA }])), popup: (await kvGet('plan_popup', '1')) === '1', max_video_secs: MAX_VIDEO_SECS, tokens: await tokenState(u) };
  if (act) {
    out.start_at = Number(act.start_at); out.ends_at = Number(act.end_at);
    out.days_left = Math.max(0, Math.ceil((Number(act.end_at) - now()) / 86400e3));
    out.expiring = Number(act.end_at) - now() <= WARN;
    out.quota = await quotaState(u.id, act);
  } else if (s) out.expired_at = Number(s.end_at);
  return out;
}

/** Pasang efek paket ke akun (dipakai persetujuan admin dan hibah langsung). */
export async function applyPlan(uid, plan, { renew = false } = {}) {
  const cat = await catalogRow(plan);
  if (!cat || cat.kind !== 'plan') throw new ApiErr('bad_item');
  const t = now();
  const cur = await one('select * from subs where user_id=$1', [uid]);
  if (cur && Number(cur.end_at) > t) {
    // diperpanjang sebelum habis: sisa kuota bulan ini terbawa ke siklus berikutnya
    const st = await quotaState(uid, cur);
    const start = Number(cur.end_at);
    const keep = renew && cur.plan === plan;
    await q('update subs set plan=$2, start_at=$3, end_at=$4, carry=$5, extra_quota=0, extra_tokens=0, warned=false where user_id=$1', [uid, plan, start, start + CYCLE, keep ? st.left : st.left]);
  } else {
    await q(`insert into subs(user_id, plan, start_at, end_at) values ($1,$2,$3,$4) on conflict (user_id) do update set plan=excluded.plan, start_at=excluded.start_at, end_at=excluded.end_at, carry=0, extra_quota=0, extra_tokens=0, warned=false`, [uid, plan, t, t + CYCLE]);
  }
  await syncTokens(uid);
  if (plan === 'pro') await giveBadge(uid); else await dropBadge(uid);
}
async function syncTokens(uid) {
  const s = await one('select * from subs where user_id=$1', [uid]); if (!s) return;
  const cat = await catalogRow(s.plan);
  await q(`insert into ddouq_access(user_id, granted) values ($1,$2) on conflict (user_id) do nothing`, [uid, now()]).catch(() => {});
  void cat;
}
async function giveBadge(uid) {
  const u = await one('select badge from users where id=$1', [uid]);
  if (u && !u.badge) { await q(`update users set badge='purple', verified=true where id=$1`, [uid]); await q('update subs set badge_given=true where user_id=$1', [uid]); }
}
async function dropBadge(uid) {
  const s = await one('select badge_given from subs where user_id=$1', [uid]);
  if (s?.badge_given) { await q(`update users set badge=null, verified=false where id=$1 and badge='purple'`, [uid]); await q('update subs set badge_given=false where user_id=$1', [uid]); }
}

export async function addExtra(uid, kind, amount) {
  const s = await activeSub(uid);
  if (!s) throw new ApiErr('no_plan', 409);
  if (kind === 'quota') await q('update subs set extra_quota=extra_quota+$2 where user_id=$1', [uid, amount]);
  else await q('update subs set extra_tokens=extra_tokens+$2 where user_id=$1', [uid, amount]);
}

export async function createRequest(u, kind, item) {
  if (!(await isBeta(u))) throw new ApiErr('not_beta', 403);
  if (!['plan', 'renew', 'quota', 'token'].includes(kind)) throw new ApiErr('bad_item');
  let cat;
  if (kind === 'renew') {
    const s = await activeSub(u.id); if (!s) throw new ApiErr('no_plan', 409);
    if (Number(s.end_at) - now() > 15 * 86400e3) throw new ApiErr('too_early', 409); // perpanjang dibuka 15 hari sebelum habis
    item = s.plan; cat = await catalogRow(item);
  } else {
    cat = await catalogRow(String(item));
    if (!cat || !cat.active || cat.kind !== (kind === 'plan' ? 'plan' : kind)) throw new ApiErr('bad_item');
    if (kind !== 'plan' && !(await activeSub(u.id))) throw new ApiErr('no_plan', 409); // top up hanya untuk pemilik paket
  }
  const dup = await one(`select id from sub_requests where user_id=$1 and kind=$2 and item=$3 and status='pending'`, [u.id, kind, item]);
  if (dup) throw new ApiErr('already_pending', 409);
  const p = priceView(cat);
  const r = await one(`insert into sub_requests(user_id, kind, item, created, price) values ($1,$2,$3,$4,$5) returning id`, [u.id, kind, item, now(), p.now]);
  return { ok: true, id: Number(r.id) };
}

export async function decide(id, approve) {
  const r = await one(`select * from sub_requests where id=$1 and status='pending'`, [id]);
  if (!r) throw new ApiErr('not_found', 404);
  if (approve) {
    const cat = await catalogRow(r.item);
    if (r.kind === 'plan') await applyPlan(r.user_id, r.item);
    else if (r.kind === 'renew') await applyPlan(r.user_id, r.item, { renew: true });
    else await addExtra(r.user_id, r.kind, cat?.amount ?? 0);
  }
  await q('update sub_requests set status=$2, decided=$3 where id=$1', [id, approve ? 'approved' : 'rejected', now()]);
  return { ok: true };
}

/** Disapu pelan-pelan: peringatan 5 hari sebelum habis, lalu cabut centang saat habis. */
export async function sweep(notify) {
  const t = now();
  const warn = await many('select user_id from subs where not warned and end_at > $1 and end_at - $1 <= $2 limit 50', [t, WARN]);
  for (const w of warn) {
    await q('update subs set warned=true where user_id=$1', [w.user_id]);
    try { await notify(w.user_id); } catch {}
  }
  const gone = await many('select user_id from subs where end_at <= $1 and badge_given limit 50', [t]);
  for (const g of gone) await dropBadge(g.user_id);
}
