'use client';
// Terjemahan setia core.dart (Api, Remote, A, U, Store) ke TypeScript untuk web. Mode lokal (Local) tidak dipakai di web.
import { useSyncExternalStore } from 'react';
import S from '@/content/i18n.json';
import { API } from './api';
import { getClip, setClip, type Range } from './clip';
import { gate, strip } from './offlinegate';
import { enc } from './code';
import { netMsg } from './neterr';

const T = S as unknown as Record<string, [string, string]>;
export class ApiErr extends Error { constructor(public code: string) { super(code); } }

const ls = {
  get: (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k: string) => { try { localStorage.removeItem(k); } catch {} },
  json: <X,>(k: string, d: X): X => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
};
export { ls };
/** Ubah nilai apa pun dari API menjadi larik aman: data kosong/null tidak boleh menjatuhkan halaman. */
export const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);

// ---------- model ----------
export class U {
  username: string; name: string; bio: string; birth: string; email: string; pvis: string; rvis: string; dvis: string;
  avatar: string | null; cover: string | null; age: number; audios: number; streak: number; days: number; taps: number; rels: number;
  followers: number; following: number; isFollowing: boolean; isMe: boolean; verified: boolean; avatarAi: boolean; avatarAiKind: string;
  labels: Record<number, string>; banned: { reason: string; appeal: string } | null;
  constructor(j: any) {
    this.banned = j.banned ?? null;
    this.username = j.username; this.name = j.name; this.bio = j.bio ?? ''; this.birth = j.birth ?? ''; this.email = j.email ?? ''; this.avatar = j.avatar ?? null; this.cover = j.cover ?? null;
    this.pvis = j.pvis ?? 'public'; this.rvis = j.rvis ?? 'public'; this.dvis = j.dvis ?? 'public'; this.streak = j.streak ?? 0; this.days = j.days ?? 0; this.taps = j.taps ?? 0;
    this.age = j.age ?? 0; this.rels = j.rels ?? 0; this.audios = j.audios ?? 0; this.followers = j.followers ?? 0; this.following = j.following ?? 0;
    this.isFollowing = j.is_following === true; this.isMe = j.is_me === true; this.verified = j.verified === true; this.avatarAi = j.avatar_ai === true;
    this.avatarAiKind = `${j.avatar_ai_kind ?? (j.avatar_ai === true ? 'made' : '')}`;
    this.labels = {}; for (const e of arr(j.labels)) if (e) this.labels[Number(e.id)] = `${e.name}`;
  }
}
export type File = { url: string; secs: number; kind: 'audio' | 'image' | 'video'; bgm: boolean };
export type PollOpt = { id: number; label: string; votes: number | null };
export type Poll = { allow_change?: boolean; ended?: boolean; ends_at?: number; title: string; max: number; show_first: boolean; voted: boolean; mine: number[]; reveal: boolean; total: number | null; options: PollOpt[] };
export class A {
  id: number; secs: number; created: number; edited: number; comments: number; desc: string; url: string; vis: string; rand: string; owner: string; ownerName: string; to: string[];
  ownerAvatar: string | null; popup: boolean; pprof: boolean; gone: boolean; ownerVerified: boolean; long: boolean; inRand: boolean; inHups: boolean; bgm: boolean; ai: boolean; ownerAvatarAi: boolean;
  inJeyp = false; jeypAt = 0; topic = ''; bgmBy = ''; bgmTitle = ''; bgmSrc = 0; blur = '';
  aiKind: string; ownerAvatarAiKind: string; bgmIdx: number; bgmGone: boolean; text: string | null; files: File[]; likes: number; plays: number; views: number; liked: boolean; saved: boolean; media: string[]; ptag: boolean; kind: string; poll: Poll | null; expiresAt: number; pinned: boolean; pinUntil: number; unlockAt: number; hidden: string[]; lock: string[];
  takedown: { at: number; reason: string; appeal: string } | null;
  constructor(j: any) {
    this.id = j.id; this.secs = j.secs ?? 0; this.created = j.created ?? 0; this.edited = j.edited ?? 0; this.desc = j.desc ?? ''; this.url = j.url ?? ''; this.vis = j.vis ?? 'public'; this.rand = j.rand ?? 'public';
    this.owner = j.owner; this.ownerName = j.owner_name; this.ownerAvatar = j.owner_avatar ?? null; this.ownerVerified = j.owner_verified === true; this.popup = j.popup === true; this.pprof = j.pprof !== false;
    this.likes = j.likes ?? 0; this.plays = Number(j.plays ?? 0); this.views = Number(j.views ?? 0); this.liked = j.liked === true; this.long = j.long === true; this.inRand = j.in_rand !== false; this.inHups = j.in_hups === true;
    this.comments = j.comments ?? 0; this.saved = j.saved === true; this.bgm = j.bgm === true; this.ai = j.ai === true; this.ownerAvatarAi = j.owner_avatar_ai === true;
    this.aiKind = `${j.ai_kind ?? (j.ai === true ? 'made' : '')}`; this.ownerAvatarAiKind = `${j.owner_avatar_ai_kind ?? (j.owner_avatar_ai === true ? 'made' : '')}`;
    this.inJeyp = j.in_jeyp === true; this.jeypAt = Number(j.jeyp_at ?? 0); this.topic = `${j.topic ?? ''}`; this.bgmBy = `${j.bgm_by ?? ''}`; this.bgmTitle = `${j.bgm_title ?? ''}`; this.bgmSrc = Number(j.bgm_src ?? 0); this.blur = `${j.blur ?? ''}`;
    this.bgmIdx = Number(j.bgm_idx ?? 0); this.bgmGone = j.bgm_gone === true; this.text = j.text ?? null; this.to = arr(j.to).map((e) => `${e?.username}`);
    this.media = Array.isArray(j.media) ? j.media.map((x: any) => `${x}`) : []; this.ptag = j.ptag === true; this.kind = `${j.kind ?? 'audio'}`; this.gone = j.gone === true; this.poll = j.poll ?? null; this.expiresAt = Number(j.expires_at ?? 0); this.pinned = j.pinned === true; this.pinUntil = Number(j.pin_until ?? 0);
    this.takedown = j.takedown ?? null;
    this.unlockAt = Number(j.unlock_at ?? 0); this.hidden = Array.isArray(j.hidden) ? j.hidden.map(String) : []; this.lock = Array.isArray(j.lock) ? j.lock.map(String) : [];
    // tiap berkas membawa jenis & penanda backsound; data lama (tanpa kind/bgm) dilengkapi dari kind & bgm_idx post
    this.files = (Array.isArray(j.files) ? j.files : (j.url ?? '') === '' ? [] : [{ url: j.url, secs: j.secs ?? 0 }]).map((f: any, i: number) => ({ ...f, kind: f.kind ?? (this.kind === 'image' || this.kind === 'video' ? this.kind : 'audio'), bgm: f.bgm ?? (this.bgm && i === this.bgmIdx) }));
    for (const f of this.files as any[]) setClip(f.url, f.from, f.to);
    if (this.id > 0) {
      const t: Track = { title: `${this.text ?? this.desc ?? ''}`.trim().split('\n')[0].slice(0, 60) || `Audio @${this.owner}`, artist: `@${this.owner}`, cover: (this.files as any[]).find((f) => f.kind === 'image')?.url || this.ownerAvatar || null };
      for (const u of [j.url, ...(this.files as any[]).filter((f) => f.kind !== 'image').map((f) => f.url)]) if (u) tracks.set(u, t);
    }
    if (this.kind === 'mixed') this.url = this.files.find((f) => f.kind !== 'image')?.url ?? ''; // pemutar (Acak, daftar) hanya untuk audio, bukan foto
  }
  toJson() {
    return { media: this.media, id: this.id, secs: this.secs, created: this.created, edited: this.edited, desc: this.desc, url: this.url, vis: this.vis, rand: this.rand, owner: this.owner, owner_name: this.ownerName, owner_avatar: this.ownerAvatar, owner_verified: this.ownerVerified, popup: this.popup, pprof: this.pprof, likes: this.likes, plays: this.plays, views: this.views, liked: this.liked, long: this.long, in_rand: this.inRand, in_hups: this.inHups, comments: this.comments, saved: this.saved, files: this.files, bgm: this.bgm, ai: this.ai, ai_kind: this.aiKind, owner_avatar_ai: this.ownerAvatarAi, owner_avatar_ai_kind: this.ownerAvatarAiKind, bgm_idx: this.bgmIdx, text: this.text, poll: this.poll, expires_at: this.expiresAt, pinned: this.pinned, pin_until: this.pinUntil, unlock_at: this.unlockAt, takedown: this.takedown, hidden: this.hidden, lock: this.lock, kind: this.kind, to: this.to.map((u) => ({ username: u })) };
  }
}
/** Keterangan audio untuk notifikasi media peramban: judul, pembuat, sampul. */
export type Track = { title: string; artist: string; cover: string | null };
export const tracks = new Map<string, Track>();

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ---------- API ----------
const d2 = (v: number) => String(v).padStart(2, '0');
function pw(p: string, b: any) {
  if (!b || !(p === '/register' || p === '/login' || p === '/me/password')) return b;
  const o = { ...b };
  for (const k of ['password', 'old', 'new']) if (typeof o[k] === 'string') o[k] = o[k].trim();
  const fresh = p === '/register' ? o.password : p === '/me/password' ? o.new : null;
  if (typeof fresh === 'string' && /\s/.test(fresh)) throw new ApiErr('bad_password');
  return o;
}
export const Api = {
  token: null as string | null,
  get hasSession() { return !!this.token; },
  setSession(v: string | null) { this.token = v; v ? ls.set('hulhup_token', v) : (ls.del('hulhup_token'), Cache.clear()); },
  headers(type?: string): Record<string, string> {
    const n = new Date();
    return { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), 'X-Today': `${n.getFullYear()}-${d2(n.getMonth() + 1)}-${d2(n.getDate())}`, ...(type ? { 'Content-Type': type } : {}) };
  },
  async out(r: Response) {
    let j: any; try { const t = await r.text(); j = t ? JSON.parse(t) : {}; } catch { j = null; }
    if (r.status >= 200 && r.status < 300) return j ?? {};
    throw new ApiErr(j && typeof j.error === 'string' ? j.error : r.status === 401 ? 'unauthorized' : 'server');
  },
  async req(m: string, p: string, body?: any, ms = 25000): Promise<any> {
    body = pw(p, body);
    if (p === '/me/reminders' && body?.test !== true) {
      const n = new Date(); const slot = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 19);
      if (n < slot) slot.setDate(slot.getDate() - 1);
      body = { ...(body || {}), slot: `${slot.getFullYear()}-${d2(slot.getMonth() + 1)}-${d2(slot.getDate())}`, slot_ms: slot.getTime() };
    }
    if (p === '/register') body = { ...(body || {}), slot: '' };
    const ck = m === 'GET' ? Cache.key(p, this.token) : null;
    const local = async () => { if (!ck) return undefined; const c = gate(p, await Cache.get(ck), store.saved(), JeypOff.map()); if (c !== undefined) Cache.hit(); return c; };
    const off = () => Object.assign(new Error('network'), { op: `${m} ${p}` });
    if (ck && typeof navigator !== 'undefined' && navigator.onLine === false) { const c = await local(); if (c !== undefined) return c; }
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), ms);
    try {
      // Gangguan sesaat (koneksi lama ditutup, pindah jaringan) dicoba ulang dulu sebelum dianggap gagal. Hanya GET.
      let r: Response; const t0 = Date.now();
      for (let coba = 0; ; coba++) {
        try { r = await fetch(API + p, { method: m, headers: this.headers(body == null ? undefined : 'application/json'), body: body == null ? undefined : JSON.stringify(body), signal: ctl.signal }); break; }
        catch (e) { if (m !== 'GET' || coba >= 2 || Date.now() - t0 > 8000 || ctl.signal.aborted || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw e; await new Promise((ok) => setTimeout(ok, 500 * (coba + 1))); }
      }
      const j = await this.out(r).catch((e) => { if (ck && e instanceof ApiErr && e.code === 'not_found') Cache.del(ck); throw e; });
      if (ck) { const ids = new Set(store.offline.map((o) => o.id)); const pm = /^\/posts\/(\d+)/.exec(p); if (!pm || ids.has(Number(pm[1])) || j?.post?.saved === true) Cache.put(ck, strip(j, (o) => ids.has(o.id) || o.saved === true)); }
      if ((p === '/login' || p === '/register' || p === '/auth/google') && typeof j?.token === 'string') this.setSession(j.token);
      if ((p === '/logout' && m === 'POST') || (p === '/me' && m === 'DELETE')) this.setSession(null);
      return j;
    } catch (e) {
      if (e instanceof ApiErr) throw e;
      const c = await local(); if (c !== undefined) return c;
      throw off();
    } finally { clearTimeout(to); }
  },
  async send(p: string, b: Blob | ArrayBuffer, type = 'application/octet-stream'): Promise<any> {
    const r = await fetch(API + p, { method: 'POST', headers: this.headers(type), body: b as any });
    return this.out(r);
  },
  media: new Map<string, Blob>(),
  /** Ambil berkas audio (perlu login) dari server; disimpan sebentar di memori. */
  async bytes(url: string): Promise<Blob | null> {
    if (url.startsWith('file:') || url.startsWith('mem:')) return Offline.get(url.slice(url.indexOf(':') + 1));
    if (!url.startsWith('/')) return null;
    const c = this.media.get(url); if (c) return c;
    const pf = /^\/audios\/(\d+)\/file(?:\?i=(\d+))?$/.exec(url);
    if (pf && store.isOffline(Number(pf[1]))) { const o = await Offline.get(store.offKey(Number(pf[1]), Number(pf[2] ?? 0))); if (o) return o; }
    const jm = /^\/jeyp\/(\d+)\/file$/.exec(url);
    if (jm) { const o = await Offline.get(`jeyp${jm[1]}`); if (o) { JeypOff.touch(Number(jm[1])); return o; } }
    const r = await fetch(API + url, { headers: this.headers() }).catch(() => { throw Object.assign(new Error('network'), { op: 'FILE' }); });
    if (r.status !== 200) throw new ApiErr('network');
    const b = await r.blob();
    if (this.media.size >= 6) this.media.delete(this.media.keys().next().value!);
    this.media.set(url, b); return b;
  },
};

// ---------- blob offline (IndexedDB) ----------
const idb = (): Promise<IDBDatabase> => new Promise((res, rej) => { const o = indexedDB.open('hulhup', 2); o.onupgradeneeded = () => { if (!o.result.objectStoreNames.contains('blobs')) o.result.createObjectStore('blobs'); if (!o.result.objectStoreNames.contains('cache')) o.result.createObjectStore('cache'); }; o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
export const Offline = {
  async put(k: string, b: Blob): Promise<boolean> { try { const d = await idb(); return await new Promise((r) => { const t = d.transaction('blobs', 'readwrite'); t.objectStore('blobs').put(b, k); t.oncomplete = () => r(true); t.onerror = () => r(false); }); } catch { return false; } },
  async get(k: string): Promise<Blob | null> { try { const d = await idb(); return await new Promise((r) => { const q = d.transaction('blobs').objectStore('blobs').get(k); q.onsuccess = () => r((q.result as Blob) || null); q.onerror = () => r(null); }); } catch { return null; } },
  async del(k: string) { try { const d = await idb(); await new Promise<void>((r) => { const t = d.transaction('blobs', 'readwrite'); t.objectStore('blobs').delete(k); t.oncomplete = () => r(); t.onerror = () => r(); }); } catch {} },
};

// ---------- cache GET generik (JSON terakhir yang sukses, per akun) ----------
const CACHE_MAX = 200, CACHE_BYTES = 400_000;
const NOCACHE = /^\/(random|logout|login|register|me\/password|me\/reminders|me\/checkin|stats|taps)\b|otp|auth|password|token|\/play\b|^\/chats\/[^/]+\/messages/;
let cacheN = 0;
export const Cache = {
  key(p: string, token: string | null): string | null {
    if (NOCACHE.test(p)) return null;
    let h = 0; const t = token || ''; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    return `${t ? 'u' + (h >>> 0).toString(36) : 'g'}|${p}`;
  },
  async get(k: string): Promise<any | undefined> { try { const d = await idb(); return await new Promise((r) => { const q = d.transaction('cache').objectStore('cache').get(k); q.onsuccess = () => r(q.result ? q.result.j : undefined); q.onerror = () => r(undefined); }); } catch { return undefined; } },
  async put(k: string, j: any) {
    try {
      const str = JSON.stringify(j); if (!str || str.length > CACHE_BYTES) return;
      const d = await idb(); const st = d.transaction('cache', 'readwrite').objectStore('cache'); st.put({ j, t: Date.now() }, k);
      if (++cacheN % 25 === 0) this.prune();
    } catch {}
  },
  async prune() {
    try {
      const d = await idb(); const t = d.transaction('cache', 'readwrite'); const st = t.objectStore('cache'); const all: { k: IDBValidKey; t: number }[] = [];
      const q = st.openCursor(); q.onsuccess = () => { const c = q.result; if (c) { all.push({ k: c.key, t: c.value?.t ?? 0 }); c.continue(); } else if (all.length > CACHE_MAX) { all.sort((a, b) => a.t - b.t).slice(0, all.length - CACHE_MAX).forEach((e) => st.delete(e.k)); } };
    } catch {}
  },
  async clear() { try { const d = await idb(); d.transaction('cache', 'readwrite').objectStore('cache').clear(); } catch {} },
  async del(k: string) { try { const d = await idb(); d.transaction('cache', 'readwrite').objectStore('cache').delete(k); } catch {} },
  /** Buang dari semua salinan post yang sudah tidak disimpan. */
  async scrub(ids: Set<number>) {
    try {
      const d = await idb(); const q = d.transaction('cache', 'readwrite').objectStore('cache').openCursor();
      q.onsuccess = () => {
        const c = q.result; if (!c) return;
        const pm = /\|\/posts\/(\d+)/.exec(String(c.key));
        if (pm && !ids.has(Number(pm[1]))) c.delete(); else c.update({ ...c.value, j: strip(c.value.j, (o) => ids.has(o.id)) });
        c.continue();
      };
    } catch {}
  },
  hit() { try { dispatchEvent(new Event('hh:cache')); } catch {} },
};
// ---------- audio Jeyp offline (diputar / disimpan) ----------
const JMAX = 30;
export const JeypOff = {
  map(): Record<string, { t: number; pin: boolean }> { return ls.json('jeyp_off', {}); },
  save(m: Record<string, { t: number; pin: boolean }>) { ls.set('jeyp_off', JSON.stringify(m)); },
  touch(id: number) { const m = this.map(); if (m[id]) { m[id].t = Date.now(); this.save(m); } },
  async keep(id: number, b: Blob, pin = false) {
    if (!(await Offline.put(`jeyp${id}`, b))) return;
    const m = this.map(); m[id] = { t: Date.now(), pin: pin || !!m[id]?.pin };
    const free = Object.keys(m).filter((k) => !m[k].pin).sort((a, b2) => m[a].t - m[b2].t);
    while (Object.keys(m).length > JMAX && free.length) { const k = free.shift()!; delete m[k]; await Offline.del(`jeyp${k}`); }
    this.save(m);
  },
  async pin(id: number, on: boolean) {
    if (on) { try { const b = await Api.bytes(`/jeyp/${id}/file`); if (b) await this.keep(id, b, true); } catch {} return; }
    const m = this.map(); if (m[id]) { m[id].pin = false; this.save(m); }
  },
};

// ---------- Store ----------
type Fn = () => void;
export class Store {
  me: U | null = null; unread = 0; unreadSocial = 0; unreadChat = 0; tapf: Record<string, number> = {};
  lang: 'id' | 'en' = 'id'; mode: 0 | 1 | 2 = 0; remind = true; fromOffline = false; filter = 'public'; hupsFilter = 'public';
  offline: A[] = []; online = true; playing: number | null = null; dur = 0; pos = 0; rate = 1;
  bgmKey: number | null = null; bgmMuted = false; homeMode = 0; searches: string[] = [];
  banner: ((m: string) => void) | null = null;
  ready = false; v = 0;
  private L = new Set<Fn>(); private pend = new Set<string>(); private counted = new Set<string>(); private lastOff: number | null = null;
  private p?: HTMLAudioElement; private bg?: HTMLAudioElement; private scope: unknown = null; private bgScope: unknown = null; private bgTok = 0; private objUrl = ''; private bgUrl = ''; private starting = false;
  private pushed = 0;

  subscribe = (f: Fn) => { this.L.add(f); return () => this.L.delete(f); };
  getV = () => this.v;
  notify() { this.v++; this.L.forEach((f) => f()); }
  poke() { this.notify(); }

  get taps() { return this.tapf[this.filter] ?? 0; }
  t = (k: string): string => { return (T[k] ?? [k, k])[this.lang === 'id' ? 0 : 1]; };
  err(e: unknown): string {
    if (e instanceof ApiErr && e.code !== 'network') return T[`e_${e.code}`] ? this.t(`e_${e.code}`) : this.t('e_server');
    return netMsg((e as any)?.op ?? '', typeof navigator !== 'undefined' && navigator.onLine === false, this.lang);
  }
  fmt(n: number) { const s = `${n}`, sep = this.lang === 'id' ? '.' : ','; let o = ''; for (let i = 0; i < s.length; i++) { if (i > 0 && (s.length - i) % 3 === 0) o += sep; o += s[i]; } return o; }
  ago(ms: number) { const m = Math.floor((Date.now() - ms) / 60000); if (m < 1) return this.t('ago_now'); if (m < 60) return `${m} ${this.t('ago_m')}`; const h = Math.floor(m / 60); return h < 24 ? `${h} ${this.t('ago_h')}` : `${Math.floor(h / 24)} ${this.t('ago_d')}`; }
  when(ms: number) {
    if (ms <= 0) return ''; const d = new Date(ms);
    if ((Date.now() - ms) / 86400000 < 7) return this.ago(ms);
    const m = { id: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'], en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] };
    return `${d.getDate()} ${m[this.lang][d.getMonth()]} ${d.getFullYear()}`;
  }

  init() {
    if (this.ready || typeof window === 'undefined') return; this.ready = true;
    Api.token = ls.get('hulhup_token');
    // profil terakhir langsung dipakai, supaya halaman sendiri & simpanan terbuka juga saat offline
    if (Api.token) { try { const c = ls.get('me_cache'); if (c) this.me = new U(JSON.parse(c)); } catch {} }
    this.lang = (ls.get('lang') as any) === 'en' ? 'en' : 'id';
    this.mode = Math.min(2, Math.max(0, Number(ls.get('mode') ?? 0))) as any;
    this.remind = ls.get('remind') !== '0';
    this.rate = Math.min(2, Math.max(.5, Number(ls.get('rate') ?? 1) || 1));
    this.bgmMuted = ls.get('bgm_muted') === '1';
    this.loadFilters();
    this.searches = ls.json<string[]>('search_hist', []);
    this.pend = new Set(ls.json<string[]>('pend_count', []));
    this.online = navigator.onLine;
    addEventListener('online', () => { this.online = true; this.notify(); this.refresh(); this.flushCounts(); });
    addEventListener('offline', () => { this.online = false; this.notify(); });
    document.documentElement.dataset.theme = ['', 'light', 'dark'][this.mode];
    fetch(`${API}/health?warm=1`).catch(() => {});
    setInterval(() => this.poll(), 30000);
    this.refresh().then(() => this.start());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.start(); });
    this.notify();
  }

  async refresh() {
    try {
      if (Api.hasSession) {
        const j = await Api.req('GET', '/me');
        this.me = new U(j.user); this.loadFilters(); this.cleanFilter(); this.flushCounts();
        ls.set('me_cache', JSON.stringify(j.user));
        this.unread = j.unread ?? 0; this.unreadSocial = j.unread_social ?? 0; this.unreadChat = j.unread_chat ?? 0;
      }
      const st = await Api.req('GET', '/stats');
      if (st.tapf && typeof st.tapf === 'object') { this.tapf = Object.fromEntries(Object.entries(st.tapf).map(([k, v]) => [k, Number(v)])); ls.set('tapf_cache', JSON.stringify(this.tapf)); }
    } catch (e) {
      if (e instanceof ApiErr && e.code === 'unauthorized') this.clear();
      else { // tanpa internet: pakai data terakhir
        if (!this.me && Api.hasSession) { const c = ls.get('me_cache'); if (c) try { this.me = new U(JSON.parse(c)); this.loadFilters(); } catch {} }
        if (!Object.keys(this.tapf).length) this.tapf = ls.json('tapf_cache', {});
      }
    }
    this.notify();
  }

  async start(): Promise<number | null> {
    if (this.starting) return null; this.starting = true; let fresh: number | null = null;
    try {
      await this.refresh();
      if (this.me) {
        const j = await Api.req('POST', '/me/checkin');
        if (j.new === true) fresh = j.streak ?? null;
        await Api.req('POST', '/me/reminders', { on: this.remind });
        await this.refresh();
        if (this.unreadSocial > this.pushed) this.banner?.(this.t('push_unread').replace('{n}', `${this.unreadSocial}`));
        this.pushed = this.unreadSocial;
        import('./webpush').then((m) => m.syncPush(this.lang, this.remind)).catch(() => {});
        setTimeout(() => import('./offlinesync').then((m) => m.syncOffline()).catch(() => {}), 4000);
      }
    } catch {} finally { this.starting = false; }
    if (fresh) setTimeout(() => this.banner?.(this.t('n_streak').replace('{n}', `${fresh}`)), 900);
    return fresh;
  }
  private async poll() {
    if (!this.me || this.starting) return;
    try { await this.refresh(); if (this.unreadSocial > this.pushed) this.banner?.(this.t('push_unread').replace('{n}', `${this.unreadSocial}`)); this.pushed = this.unreadSocial; } catch {}
  }
  private clear() { Api.setSession(null); this.me = null; this.offline = []; this.offUser = ''; this.loadFilters(); this.unread = 0; this.unreadSocial = 0; this.unreadChat = 0; this.pushed = 0; import('./chatlib').then((m) => m.chatWipe()).catch(() => {}); }
  async auth(path: string, body: any) { const j = await Api.req('POST', path, body); this.me = new U(j.user); this.loadFilters(); this.notify(); this.start(); return j; }
  async authG(body: any) { const j = await Api.req('POST', '/auth/google', body); if (j?.user) { this.me = new U(j.user); this.loadFilters(); this.notify(); this.start(); } return j; }
  async logout() { await import('./webpush').then((m) => m.stopPush()).catch(() => {}); try { await Api.req('POST', '/logout'); } catch {} this.clear(); await this.refresh(); }
  async deleteAccount() {
    await Api.req('DELETE', '/me');
    for (const a of [...this.offline]) await this.toggleOffline(a).catch(() => {});
    ls.del(`offline:${this.offUser}`); ls.del('me_cache'); this.clear(); await this.refresh();
  }
  setLang(l: 'id' | 'en') { this.lang = l; ls.set('lang', l); document.documentElement.lang = l; this.notify(); }
  setMode(m: 0 | 1 | 2) { this.mode = m; ls.set('mode', `${m}`); document.documentElement.dataset.theme = ['', 'light', 'dark'][m]; this.notify(); }
  setRemind(v: boolean) { this.remind = v; ls.set('remind', v ? '1' : '0'); this.notify(); if (v) import('./webpush').then((m) => m.enablePush(this.lang, v)).catch(() => {}); else import('./webpush').then((m) => m.syncPush(this.lang, v)).catch(() => {}); }

  relName(x: string) { return ['friend', 'best', 'partner', 'family', 'custom'].includes(x) ? this.t(`a_${x}`).toLowerCase() : x; }
  labelName(id: number) { return this.me?.labels[id] ?? this.t('a_custom'); }
  notifText(type: string, extra: string) {
    switch (type) {
      case 'like': return this.t('n_like'); case 'comment': return this.t('n_comment'); case 'reply': return this.t('n_reply'); case 'mention': return this.t('n_mention'); case 'sent': return this.t('n_sent');
      case 'rel_req': return this.t('n_rel_req').replace('{r}', this.relName(extra)); case 'rel_ok': return this.t('n_rel_ok').replace('{r}', this.relName(extra));
      case 'admin': { try { const j = JSON.parse(extra); return String(j.text || this.t('n_admin')); } catch { return this.t('n_admin'); } }
      case 'ddouq_code': return this.t('n_ddouq_code').replace('{c}', extra);
      case 'ddouq_granted': return this.t('n_ddouq_granted'); case 'ddouq_revoked': return this.t('n_ddouq_revoked');
      case 'takedown_lifted': return this.t('n_td_lifted'); case 'appeal_rejected': return this.t('appeal_rejected');
      case 'banned': return this.t('n_banned').replace('{r}', extra); case 'unbanned': return this.t('n_unbanned');
      case 'takedown_post': return this.t('n_td_post').replace('{r}', extra); case 'takedown_comment': return this.t('n_td_comment').replace('{r}', extra);
      case 'expiring': return this.t('n_expiring').replace('{r}', extra ? `: ${extra}` : ''); case 'expired': return this.t('n_expired').replace('{r}', extra ? `: ${extra}` : ''); case 'posted': return this.t('n_posted').replace('{r}', extra ? `: ${extra}` : '');
      default: return this.t('n_follow');
    }
  }
  private cleaned(f: string) {
    const ok = f.split(',').filter((e) => e && (!/^L\d+$/.test(e) || this.me?.labels[Number(e.slice(1))] !== undefined));
    return ok.length ? ok.join(',') : 'public';
  }
  // Pilihan filter disimpan per akun, supaya ganti akun tidak membawa filter akun lain.
  private fkey(k: string) { return `${k}:${this.me?.username ?? ''}`; }
  private loadFilters() { this.loadOffline();
    const F = ['public', 'followers', 'following', 'both', 'friend', 'best', 'partner', 'family', 'relations', 'me'];
    const read = (k: string) => { const v = (this.me && ls.get(this.fkey(k))) || 'public'; return v.split(',').every((e) => F.includes(e) || /^L\d+$/.test(e)) ? v : 'public'; };
    this.filter = read('filter'); this.hupsFilter = read('hups_filter');
  }
  private cleanFilter() {
    const a = this.cleaned(this.filter);
    if (a !== this.filter) { this.filter = a; ls.set(this.fkey('filter'), a); }
    const h = this.cleaned(this.hupsFilter);
    if (h !== this.hupsFilter) { this.hupsFilter = h; ls.set(this.fkey('hups_filter'), h); }
  }
  setHupsFilter(v: string) { this.hupsFilter = v; ls.set(this.fkey('hups_filter'), v); this.notify(); }
  setFilter(v: string) { this.filter = v; ls.set(this.fkey('filter'), v); this.notify(); }
  async setRvis(v: string) { const j = await Api.req('PATCH', '/me/settings', { rvis: v }); this.me = new U(j.user); this.notify(); }
  async setDvis(v: string) { const j = await Api.req('PATCH', '/me/settings', { dvis: v }); this.me = new U(j.user); this.notify(); }
  async setPvis(v: string) { const j = await Api.req('PATCH', '/me/settings', { pvis: v }); this.me = new U(j.user); this.notify(); }

  private pickOffline(): A | null {
    let c = [...this.offline]; if (!c.length) return null;
    if (c.length > 1 && this.lastOff != null) c = c.filter((a) => a.id !== this.lastOff);
    const a = c[Math.floor(Math.random() * c.length)]; this.lastOff = a.id; return a;
  }
  /** Tanpa internet, acak diambil dari post yang sudah dijadikan offline. */
  private seenRand: number[] = [];
  private nextRand: { f: string; me: string; p: Promise<A | null> } | null = null;
  /** Ambil Acak berikutnya di latar (tanpa menghitung ketukan) dan unduh audionya, supaya ketukan berikutnya langsung berbunyi. */
  private warm(f: string, last: number) {
    if (!navigator.onLine) return;
    const p = Api.req('GET', `/random?f=${f}&peek=1${last ? `&last=${last}` : ''}&seen=${this.seenRand.join(',')}`).then(async (j) => {
      if (j.audio == null) return null; const a = new A(j.audio);
      if (a.url) await Api.bytes(a.url).catch(() => null);
      return a;
    }).catch(() => null);
    this.nextRand = { f, me: this.me?.username ?? '', p };
  }
  /** Siapkan Acak pertama begitu beranda terbuka. */
  prime() { if (!this.nextRand) this.warm(this.me == null ? 'public' : this.filter, 0); }
  /** Tanpa internet, acak diambil dari post yang sudah dijadikan offline. */
  async random(): Promise<A | null> {
    this.fromOffline = false;
    if (!navigator.onLine) { this.fromOffline = true; return this.pickOffline(); }
    try {
      const f = this.me == null ? 'public' : this.filter;
      let a: A | null = null; const w = this.nextRand; this.nextRand = null;
      if (w && w.f === f && w.me === (this.me?.username ?? '')) {
        a = await w.p;
        if (a) { if (this.me) { const t = await Api.req('POST', '/taps', { f }); if (t.taps != null) this.tapf[f] = Number(t.taps); } }
      }
      if (!a) {
        const j = await Api.req('GET', `/random?f=${f}&seen=${this.seenRand.join(',')}`);
        if (this.me && j.taps != null) this.tapf[f] = Number(j.taps);
        a = j.audio == null ? null : new A(j.audio);
      }
      this.notify();
      if (a) { this.seenRand = [a.id, ...this.seenRand.filter((x) => x !== a!.id)].slice(0, 60); this.warm(f, a.id); }
      return a;
    } catch (e) { if (e instanceof ApiErr) throw e; this.fromOffline = true; return this.pickOffline(); }
  }

  // hitungan putar/lihat: server menghitung 1 per akun per post; bila gagal disimpan dan dikirim lagi saat tersambung
  private savePend() { ls.set('pend_count', JSON.stringify([...this.pend])); }
  private count(a: A, kind: string) { if (!this.me || a.id <= 0 || this.counted.has(`${kind}${a.id}`)) return; this.counted.add(`${kind}${a.id}`); this.send(a, kind, a.id); }
  private send(a: A | null, kind: string, id: number) {
    const k = `${kind}${id}`;
    Api.req('POST', `/audios/${id}/${kind}`).then((j) => {
      if (this.pend.delete(k)) this.savePend();
      if (a) { a.plays = Number(j.plays ?? a.plays); a.views = Number(j.views ?? a.views); }
      this.notify();
    }).catch((e) => {
      if (e instanceof ApiErr && !e.code.includes('rate') && !e.code.includes('many')) { if (this.pend.delete(k)) this.savePend(); return; }
      if (!this.pend.has(k)) { this.pend.add(k); this.savePend(); }
    });
  }
  flushCounts() {
    if (!this.me) return;
    this.flushPlays();
    for (const k of ls.json<string[]>('pend_count', [])) this.pend.add(k);
    for (const k of [...this.pend]) { const m = /^(play|view)(\d+)$/.exec(k); if (!m) { this.pend.delete(k); continue; } this.send(null, m[1], Number(m[2])); }
  }
  pendingJeyp: { id: number; title: string; secs: number; created: number; owner: string; name: string; mine: boolean; album: boolean; cover: boolean; saved: boolean } | null = null;
  countPlay(a: A) {
    if (!this.me || a.id <= 0 || !a.files.some((f) => f.kind === 'audio' && !f.bgm)) return;
    const q = ls.json<Record<string, number>>('post_plays', {}); q[a.id] = (q[a.id] || 0) + 1; ls.set('post_plays', JSON.stringify(q));
    a.plays++; this.notify(); this.flushPlays(a);
  }
  private playsBusy = false;
  /** Setiap putaran dihitung; yang belum terkirim (offline) diantre dan dikirim sekaligus. */
  private async flushPlays(a?: A) {
    if (!this.me || this.playsBusy) return; this.playsBusy = true;
    try {
      for (let guard = 0; guard < 100; guard++) {
        const [id, c] = Object.entries(ls.json<Record<string, number>>('post_plays', {}))[0] ?? []; if (!id) break;
        const n = Math.min(50, c!);
        try { const j = await Api.req('POST', `/audios/${id}/play`, { n }); if (a && `${a.id}` === id) { a.plays = Number(j.plays ?? a.plays); this.notify(); } }
        catch (e) { if (!(e instanceof ApiErr) || e.code.includes('rate') || e.code.includes('many')) return; } // jaringan: coba lagi nanti
        const q = ls.json<Record<string, number>>('post_plays', {}), left = (q[id] || 0) - n; if (left > 0) q[id] = left; else delete q[id]; ls.set('post_plays', JSON.stringify(q));
      }
    } finally { this.playsBusy = false; }
  }
  countView(a: A) { this.count(a, 'view'); }
  needNet() { if (this.online) return true; this.banner?.(this.t('need_net')); return false; }
  isOffline(id: number) { return this.offline.some((o) => o.id === id); }
  private offUser = '';
  offKey(id: number, i: number) { return `off${this.offUser}.${id}_${i}`; }
  saved(): any[] { return this.offline.map((o) => o.toJson()); }
  private loadOffline() {
    let u = this.me?.username ?? '';
    if (!u && Api.token) { try { u = JSON.parse(ls.get('me_cache') ?? '{}').username ?? ''; } catch {} }
    this.offUser = u; if (!u) { this.offline = []; return; }
    const old = ls.get('offline'); if (old != null) { if (ls.get(`offline:${u}`) == null) ls.set(`offline:${u}`, old); ls.del('offline'); }
    try { this.offline = ls.json<any[]>(`offline:${u}`, []).map((j) => new A(j)); } catch { this.offline = []; }
  }
  private saveOffline() { ls.set(`offline:${this.offUser}`, JSON.stringify(this.offline.map((o) => o.toJson()))); this.notify(); }

  /** Salinan offline mengikuti "Simpan": semua berkas post ikut disimpan, batal simpan menghapus semuanya. */
  async toggleOffline(a: A) {
    if (!this.offUser) return;
    const i = this.offline.findIndex((o) => o.id === a.id);
    if (i >= 0) {
      this.offline.splice(i, 1); this.saveOffline();
      await Offline.del(`off${a.id}`); for (let n = 0; n < 16; n++) await Offline.del(this.offKey(a.id, n));
      await Cache.scrub(new Set(this.offline.map((o) => o.id)));
      try { await (await caches.open('hh-pages-v2')).delete(`/p/${enc(a.id)}`, { ignoreVary: true }); } catch {}
      return;
    }
    const j: any = a.toJson(); j.saved = true;
    for (let n = 0; n < a.files.length; n++) {
      const b = await Api.bytes(a.files[n].url); if (!b) continue;
      if (!(await Offline.put(this.offKey(a.id, n), b))) throw new ApiErr('storage_full');
    }
    if (a.long && !j.text) { const d = await Api.req('GET', `/posts/${a.id}`).catch(() => null); if (d?.text) j.text = d.text; }
    this.offline.unshift(new A(j)); this.saveOffline();
    Api.req('GET', `/posts/${a.id}`).then(() => Api.req('GET', `/posts/${a.id}/comments`)).catch(() => {});
    fetch(`/p/${enc(a.id)}`, { headers: { 'x-hh-warm': '1' } }).catch(() => {});
  }

  // ---------- pemutar ----------
  /** Waktu putar saat ini (ms), dibaca langsung dari elemen audio agar animasi tidak bergantung pada render React. */
  private clip?: Range; private bgClip?: Range; private clipT: any = 0; private bgT: any = 0;
  private rel(sec: number) { const c = this.clip; return c ? Math.max(0, Math.min(c[1] - c[0], sec * 1000 - c[0])) : sec * 1000; }
  get nowMs(): number { return this.p ? this.rel(this.p.currentTime) : 0; }
  private sm = { ct: -1, ts: 0 };
  /** Waktu putar yang dihaluskan: currentTime di browser naik berundak (20–250 ms), jadi disisipkan per frame supaya gerak progres tidak patah. */
  get nowSmooth(): number {
    const p = this.p; if (!p) return 0;
    const ct = p.currentTime * 1000, now = performance.now();
    if (p.paused || p.ended) { this.sm.ct = ct; this.sm.ts = now; return this.rel(ct / 1000); }
    if (ct !== this.sm.ct) { this.sm.ct = ct; this.sm.ts = now; return this.rel(ct / 1000); }
    return this.rel((ct + Math.min(250, (now - this.sm.ts) * (p.playbackRate || 1))) / 1000);
  }
  private audio(): HTMLAudioElement {
    if (!this.p) {
      const p = this.p = new Audio();
      p.addEventListener('timeupdate', () => { this.pos = Math.floor(this.rel(p.currentTime)); });
      p.addEventListener('loadedmetadata', () => { const c = this.clip; if (c) p.currentTime = c[0] / 1000; this.dur = c ? c[1] - c[0] : Math.floor((p.duration || 0) * 1000); });
      p.addEventListener('ended', () => this.ended());
    }
    return this.p;
  }
  private ended() { clearInterval(this.clipT); this.playing = null; this.scope = null; if (this.dur > 0) this.pos = this.dur; this.notify(); }
  /** Menjaga pemutar tetap di dalam potongan: lewat batas akhir kembali ke awal (atau selesai bila tidak berulang). */
  private keep(p: HTMLAudioElement, c: Range, done: () => void) {
    if (p.paused || p.readyState < 1 || p.seeking) return;
    const ms = p.currentTime * 1000;
    if (ms >= c[1]) { if (p.loop) p.currentTime = c[0] / 1000; else { p.pause(); done(); } } else if (ms < c[0] - 300) p.currentTime = c[0] / 1000;
  }
  private async src(url: string): Promise<string> {
    const b = await Api.bytes(url);
    return b ? URL.createObjectURL(b) : (url.startsWith('/') ? API + url : url);
  }
  setRate(r: number) { this.rate = r; if (this.p) this.p.playbackRate = r; ls.set('rate', `${r}`); this.notify(); }
  cycleRate() { const r = [.5, .75, 1, 1.25, 1.5, 2]; const i = r.findIndex((e) => e >= this.rate - .001); this.setRate(r[(i + 1) % r.length]); }
  async play(a: A, o: { force?: boolean; loop?: boolean; scope?: unknown } = {}) { if (o.force || this.playing !== a.id) this.countPlay(a); return this.playUrl(a.id, a.url, o); }
  async playUrl(key: number, url: string, o: { force?: boolean; loop?: boolean; scope?: unknown } = {}) {
    if (!url) return;
    if (!o.force && this.playing === key) { if (this.p?.paused && this.p.src) { await this.p.play(); return; } this.stop(); return; }
    this.dropVideo();
    this.playing = key; this.scope = o.scope ?? null; this.pos = 0; this.dur = 0; this.notify();
    const p = this.audio(); p.pause();
    p.loop = o.loop ?? true;
    const u = await this.src(url);
    if (this.playing !== key) return;
    if (this.objUrl) URL.revokeObjectURL(this.objUrl); this.objUrl = u.startsWith('blob:') ? u : '';
    clearInterval(this.clipT); const c = this.clip = getClip(url);
    if (c) this.clipT = setInterval(() => this.keep(p, c, () => this.ended()), 40);
    p.src = u; p.playbackRate = this.rate;
    try { await p.play(); } catch (e) { this.playing = null; this.notify(); throw e; }
    this.showMedia(url);
  }
  stop() { this.p?.pause(); this.hideMedia(); this.playing = null; this.scope = null; this.pos = 0; this.notify(); }
  private mediaTok = 0; private mediaArt = '';
  private async showMedia(url: string) {
    if (!('mediaSession' in navigator)) return;
    const t = tracks.get(url), tok = ++this.mediaTok, ms = navigator.mediaSession;
    if (!t) { this.hideMedia(); return; }
    const set = (src: string | null) => { ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: 'Hulhup', artwork: src ? [{ src, sizes: '512x512' }] : [] }); };
    set(null);
    const seek = (d: number) => { const p = this.p; if (p) p.currentTime = Math.max(0, Math.min((p.duration || 0), p.currentTime + d)); };
    const on: [MediaSessionAction, () => void][] = [['play', () => { this.p?.play().catch(() => {}); }], ['pause', () => this.p?.pause()], ['seekbackward', () => seek(-10)], ['seekforward', () => seek(10)], ['stop', () => this.stop()]];
    for (const [a, f] of on) try { ms.setActionHandler(a, f); } catch {}
    if (!t.cover) return;
    // sampul diambil lewat server (foto post perlu masuk), lalu dipasang sebagai blob
    const b = await Api.bytes(t.cover).catch(() => null);
    if (tok !== this.mediaTok) return;
    if (this.mediaArt) URL.revokeObjectURL(this.mediaArt);
    this.mediaArt = b ? URL.createObjectURL(b) : '';
    set(this.mediaArt || (t.cover.startsWith('/') ? API + t.cover : t.cover));
  }
  private hideMedia() { this.mediaTok++; if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) navigator.mediaSession.metadata = null; }
  leave(scope: unknown) { if (this.scope === scope && this.playing != null) queueMicrotask(() => this.stop()); }

  // Hanya satu video aktif; audio biasa menghentikan video dan sebaliknya. Backsound tidak ikut terhenti.
  private vidPause: (() => void) | null = null;
  claimVideo(pause: () => void) { const o = this.vidPause; this.vidPause = pause; try { o?.(); } catch {} }
  dropVideo() { const o = this.vidPause; this.vidPause = null; try { o?.(); } catch {} }

  // backsound: pemutar kedua, jalan bersamaan, bisa dimatikan
  async playBgm(key: number, url: string, scope?: unknown) {
    if (!this.bg) { this.bg = new Audio(); this.bg.loop = true; }
    if (this.bgmKey === key) { this.bg.volume = this.bgmMuted ? 0 : 1; return; }
    const tok = ++this.bgTok; this.bgmKey = key; this.bgScope = scope ?? null; this.notify();
    try {
      this.bg.pause(); const u = await this.src(url); if (tok !== this.bgTok) return;
      if (this.bgUrl) URL.revokeObjectURL(this.bgUrl); this.bgUrl = u.startsWith('blob:') ? u : '';
      clearInterval(this.bgT); const c = this.bgClip = getClip(url), b = this.bg;
      if (c) { b.onloadedmetadata = () => { b.currentTime = c[0] / 1000; }; this.bgT = setInterval(() => this.keep(b, c, () => {}), 40); } else b.onloadedmetadata = null;
      this.bg.src = u; this.bg.volume = this.bgmMuted ? 0 : 1; await this.bg.play();
    } catch { if (tok === this.bgTok) { this.bgmKey = null; this.bgScope = null; this.notify(); } } // peramban memblokir putar otomatis: dicoba lagi nanti
  }
  stopBgm() { this.bgTok++; this.bgmKey = null; this.bgScope = null; this.bg?.pause(); this.notify(); }
  leaveBgm(scope: unknown) { if (this.bgScope === scope && this.bgmKey != null) queueMicrotask(() => this.stopBgm()); }
  setBgmMuted(v: boolean) { this.bgmMuted = v; if (this.bg) this.bg.volume = v ? 0 : 1; ls.set('bgm_muted', v ? '1' : '0'); this.notify(); }

  // riwayat pencarian (hanya di perangkat ini)
  addSearch(q: string) { q = q.trim(); if (!q) return; this.searches = [q, ...this.searches.filter((e) => e.toLowerCase() !== q.toLowerCase())].slice(0, 20); ls.set('search_hist', JSON.stringify(this.searches)); }
  delSearch(q: string) { this.searches = this.searches.filter((e) => e !== q); ls.set('search_hist', JSON.stringify(this.searches)); this.notify(); }
  clearSearches() { this.searches = []; ls.del('search_hist'); this.notify(); }

  async like(a: A) { const j = await Api.req('POST', `/audios/${a.id}/like`); a.liked = j.liked; a.likes = j.likes; this.notify(); }
}
export const store = new Store();
export function useStore(): Store {
  useSyncExternalStore(store.subscribe, store.getV, store.getV);
  return store;
}
