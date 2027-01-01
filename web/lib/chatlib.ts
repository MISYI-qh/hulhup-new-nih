'use client';
// Logika Pesan (E2EE) di sisi web: sesi kunci akun, kirim, buka envelope, media. Protokol: docs/chat-e2e.md.
import * as H from './chatstore';
import { useEffect, useRef, useState } from 'react';
import { API } from './api';
import { Api, ApiErr, store } from './store';
import * as E from './e2e';

// ---------- sesi kunci akun ----------
export type KeySt = { st: 'loading' | 'none' | 'locked' | 'ready' | 'error'; pub?: string; ver?: number; wrapped?: string; priv?: CryptoKey; err?: string };
let ks: KeySt = { st: 'loading' }, ksUser = '', ksBusy: Promise<void> | null = null; const ksL = new Set<() => void>();
const setKs = (v: KeySt) => { ks = v; ksL.forEach((f) => f()); };
const pubKeys = new Map<string, { pub: Uint8Array; ver: number; at: number }>();

export function loadKey(force = false): Promise<void> {
  const me = store.me?.username; if (!me) { ksUser = ''; setKs({ st: 'loading' }); return Promise.resolve(); }
  if (ksBusy && !force) return ksBusy;
  if (!force && ksUser === me && ks.st !== 'loading' && ks.st !== 'error') return Promise.resolve();
  ksUser = me; if (ks.st !== 'ready') setKs({ st: 'loading' });
  return (ksBusy = (async () => {
    try {
      const j = await Api.req('GET', '/chat/key');
      if (!j.has) { setKs({ st: 'none' }); return; }
      const l = await E.loadLocalKey(me);
      if (l && l.pub === j.pub && l.ver === j.ver) setKs({ st: 'ready', pub: j.pub, ver: j.ver, wrapped: j.wrapped, priv: l.key });
      else setKs({ st: 'locked', pub: j.pub, ver: j.ver, wrapped: j.wrapped });
    } catch (e) { setKs({ st: 'error', err: store.err(e) }); } finally { ksBusy = null; }
  })());
}
/** Kunci pribadi sesi ini (undefined bila terkunci); dipakai sinyal panggilan. */
export const keyPriv = (): CryptoKey | undefined => ks.priv;
/** Kunci publik akun ini, tanpa perlu internet (untuk menyimpan salinan sendiri). */
export async function selfPub(): Promise<Uint8Array> { if (ks.pub) return E.unb64(ks.pub); return (await pubOf(store.me!.username)).pub; }
export function useChatKey(): KeySt {
  const [, f] = useState(0); const me = store.me?.username;
  useEffect(() => { const u = () => f((x) => x + 1); ksL.add(u); return () => { ksL.delete(u); }; }, []);
  useEffect(() => { if (me) loadKey(); }, [me]);
  return me && ksUser === me ? ks : { st: 'loading' };
}
/** Logout / sesi habis: hapus kunci lokal dan semua cache. */
export function chatWipe() { ksUser = ''; ks = { st: 'loading' }; pubKeys.clear(); decoded.clear(); for (const p of mediaCache.values()) p.then((u) => URL.revokeObjectURL(u), () => {}); mediaCache.clear(); ksL.forEach((f) => f()); return E.wipeLocalKey(); }

const bad = (c: string) => new ApiErr(c);
async function keep(pkcs8: Uint8Array, pub: Uint8Array, ver: number, wrapped: string) {
  const key = await E.importPriv(pkcs8), p = E.b64(pub);
  await E.saveLocalKey({ user: store.me!.username, pub: p, ver, key }); pubKeys.delete(store.me!.username);
  setKs({ st: 'ready', pub: p, ver, wrapped, priv: key });
}
const minPass = (p: string) => { if (p.length < E.MIN_PASS) throw bad('pw_short'); };
/** Buat kunci akun baru: PUT (pertama kali) atau reset (lupa kata sandi). */
export async function makeKey(pass: string, reset: boolean) {
  minPass(pass); const k = await E.genAccountKey(), wrapped = await E.wrapKey(k.pkcs8, pass);
  const body = { pub: E.b64(k.pub), wrapped };
  try { const j = await Api.req(reset ? 'POST' : 'PUT', reset ? '/chat/key/reset' : '/chat/key', body); await keep(k.pkcs8, k.pub, Number(j.ver) || 1, wrapped); if (reset) H.forgetAll(store.me!.username).catch(() => {}); }
  catch (e) { if (e instanceof ApiErr && e.code === 'exists') await loadKey(true); throw e; }
}
export async function unlockKey(pass: string) {
  const w = ks.wrapped; if (!w || !ks.pub) { await loadKey(true); throw bad('pw_wrong'); }
  let pk: Uint8Array;
  try { pk = await E.unwrapKey(w, pass); } catch { throw bad('pw_wrong'); }
  const pub = await E.pubOfPkcs8(pk); if (E.b64(pub) !== ks.pub) throw bad('key_mismatch');
  await keep(pk, pub, ks.ver || 1, w);
}
export async function changePass(old: string, next: string) {
  minPass(next); const j = await Api.req('GET', '/chat/key'); if (!j.has) throw bad('no_key_me');
  let pk: Uint8Array; try { pk = await E.unwrapKey(j.wrapped, old); } catch { throw bad('pw_wrong'); }
  const wrapped = await E.wrapKey(pk, next); await Api.req('POST', '/chat/key/change', { wrapped });
  if (ks.st === 'ready') setKs({ ...ks, wrapped });
}

// ---------- model ----------
export type Q = { id: number; text: string; mine: boolean };
type R = { reply?: Q | null };
export type Body = ({ t: 'text'; text: string } & R) | ({ t: 'image'; media: string; key: string; mime: string; w: number; h: number } & R) | ({ t: 'video'; media: string; key: string; mime: string; secs: number; w: number; h: number } & R)
  | ({ t: 'audio'; media: string; key: string; mime: string; name: string; secs: number } & R) | ({ t: 'voice'; media: string; key: string; mime: string; secs: number; wave: number[] } & R)
  | { t: 'react'; target: number; emoji: string };
export type Msg = { id: number; mine: boolean; kind: string; created: number; vis: number; gone: boolean; goneAt: number; once: boolean; opened: boolean; lockUntil: number; expires: number; media: string; body: Body | null; hasEnv: boolean; st?: 'sending' | 'failed'; k?: number; send?: () => void };
export type Peer = { username: string; name: string; avatar: string | null; verified: boolean; online: boolean };
export const mkPeer = (j: any): Peer => ({ username: `${j?.username ?? ''}`, name: `${j?.name ?? j?.username ?? ''}`, avatar: j?.avatar ?? null, verified: j?.verified === true, online: j?.online === true });

const decoded = new Map<number, { env: string; body: Body | null }>(); const knownOwn = new Map<number, Body>();
export const rememberOwn = (id: number, b: Body) => { knownOwn.set(id, b); };
const parse = (s: string): Body | null => { try { const b = JSON.parse(s); return b && typeof b.t === 'string' ? b : null; } catch { return null; } };
export async function decode(env: string | undefined, id: number): Promise<Body | null> {
  if (!env || !ks.priv) return null; const c = decoded.get(id); if (c && c.env === env) return c.body;
  let body: Body | null = null; try { body = parse(await E.open(env, ks.priv)); } catch {}
  decoded.set(id, { env, body }); return body;
}
export async function mkMsg(j: any): Promise<Msg> {
  const id = Number(j.id), env = typeof j.env === 'string' ? j.env : '';
  const m: Msg = { id, mine: j.mine === true, kind: `${j.kind ?? 'text'}`, created: Number(j.created) || 0, vis: Number(j.vis) || Number(j.created) || 0, gone: j.gone === true, goneAt: Number(j.gone_at) || 0, once: j.once === true, opened: j.opened === true,
    lockUntil: Number(j.lock_until) || 0, expires: Number(j.expires) || 0, media: j.media ? `${j.media}` : '', body: null, hasEnv: !!env };
  if (!m.gone) m.body = (await decode(env, id)) ?? (m.mine ? knownOwn.get(id) ?? null : null);
  return m;
}
export const isGone = (m: Msg, now: number) => m.gone || (m.expires > 0 && m.expires <= now);
/** Teks ringkas untuk kutipan/pratinjau. */
export function snippet(b: Body | null, s: { t: (k: string) => string }): string {
  if (!b) return ''; switch (b.t) { case 'text': return b.text; case 'image': return s.t('chat_p_photo'); case 'video': return s.t('chat_p_video'); case 'audio': return s.t('chat_p_audio'); case 'voice': return s.t('chat_p_voice').replace('{d}', mmss(b.secs)); default: return b.emoji; }
}
export const mmss = (n: number) => `${Math.floor(n / 60)}:${String(Math.max(0, Math.round(n % 60))).padStart(2, '0')}`;
export const cerr = (s: { t: (k: string) => string; err: (e: unknown) => string }, e: unknown) => { const c = e instanceof ApiErr ? e.code : ''; const k = `chat_e_${c}`; return c && s.t(k) !== k ? s.t(k) : s.err(e); };

// ---------- kunci publik & kirim ----------
export async function pubOf(user: string, force = false): Promise<{ pub: Uint8Array; ver: number }> {
  const c = pubKeys.get(user); if (c && !force && Date.now() - c.at < 60000) return c;
  const j = await Api.req('GET', `/chat/keys/${encodeURIComponent(user)}`); const v = { pub: E.unb64(j.pub), ver: Number(j.ver) || 1, at: Date.now() }; pubKeys.set(user, v); return v;
}
export type Opts = { once?: boolean; lock_until?: number; at?: number; ttl?: number };
export async function sendBody(user: string, kind: string, body: Body, cid: string, o: Opts = {}, media?: string): Promise<any> {
  const me = store.me!.username, plain = JSON.stringify(body);
  for (let i = 0; ; i++) {
    const [a, b] = await Promise.all([pubOf(me, i > 0), pubOf(user, i > 0)]);
    const envs = { me: await E.seal(plain, a.pub), peer: await E.seal(plain, b.pub) };
    try { return await Api.req('POST', `/chats/${encodeURIComponent(user)}/messages`, { cid, kind, envs, kv: { me: a.ver, peer: b.ver }, ...(media ? { media } : {}), ...o }); }
    catch (e) { if (!(e instanceof ApiErr && e.code === 'stale_keys' && i === 0)) throw e; }
  }
}
export const reactBody = (target: number, emoji: string): Body => ({ t: 'react', target, emoji });

// ---------- media (terenkripsi) ----------
const mediaCache = new Map<string, Promise<string>>();
/** Unggah media yang sudah terenkripsi. */
export async function uploadRaw(to: string, data: ArrayBuffer): Promise<string> {
  const j = await Api.send(`/chats/media?to=${encodeURIComponent(to)}`, data); return `${j.id}`;
}
export async function uploadMedia(to: string, bytes: Uint8Array): Promise<{ id: string; key: string }> {
  const { key, data } = await E.encryptMedia(bytes); if (data.length > 4 * 1024 * 1024) throw bad('too_big');
  const j = await Api.send(`/chats/media?to=${encodeURIComponent(to)}`, data as any); H.putMedia(store.me!.username, `${j.id}`, new Uint8Array(data).buffer as ArrayBuffer).catch(() => {}); return { id: `${j.id}`, key };
}
export async function download(id: string): Promise<ArrayBuffer> {
  const r = await fetch(API + `/chats/media/${encodeURIComponent(id)}`, { headers: Api.headers() }); if (!r.ok) throw bad('not_found');
  return r.arrayBuffer();
}
/** Simpan halaman dari server ke perangkat (termasuk media), lalu lapor supaya server boleh membuang cadangan lama. */
export async function archive(user: string, items: any[]) {
  const me = store.me?.username; if (!me) return;
  const done: H.Raw[] = [];
  for (const x of await H.remember(me, user, items)) {
    if (x.ak || !(x.env || x.gone || (x.once && x.opened))) continue;
    if (x.media && !x.gone && !x.once) {
      try { if (!(await H.getMedia(me, `${x.media}`))) await H.putMedia(me, `${x.media}`, await download(`${x.media}`)); } catch { continue; } // belum tersimpan: jangan dilapor
    }
    done.push(x);
  }
  for (let i = 0; i < done.length; i += 200) {
    const part = done.slice(i, i + 200);
    await Api.req('POST', `/chats/${encodeURIComponent(user)}/saved`, { ids: part.map((x) => x.id) }); await H.markAcked(me, user, part);
  }
}
export function mediaUrl(id: string, key: string, mime: string): Promise<string> {
  let p = mediaCache.get(id);
  if (!p) {
    p = (async () => {
      const me = store.me!.username; let buf = await H.getMedia(me, id).catch(() => undefined);
      if (!buf) buf = await download(id);
      return URL.createObjectURL(new Blob([(await E.decryptMedia(new Uint8Array(buf), key)) as any], { type: mime }));
    })();
    mediaCache.set(id, p); p.catch(() => mediaCache.delete(id));
  }
  return p;
}
export const safety = async (peerPub: string, mine: string) => E.safetyCode(peerPub, mine);

// ---------- ticker & polling ----------
export function useNow(ms: number) { const [n, set] = useState(() => Date.now()); useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms]); return n; }
/** Jalankan fn tiap `ms` selama halaman terlihat, dan segera saat tab kembali fokus. */
export function usePoll(fn: () => void, ms: number) {
  const f = useRef(fn); f.current = fn;
  useEffect(() => {
    const run = () => { if (document.visibilityState === 'visible') f.current(); };
    const t = setInterval(run, ms); document.addEventListener('visibilitychange', run); addEventListener('focus', run);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', run); removeEventListener('focus', run); };
  }, [ms]);
}
/** Status centang per pesan milikku (docs §2): vis <= peer_delivered → sampai, vis <= peer_read → dibaca. */
export const tickOf = (m: { vis: number }, delivered: number, read: number): 1 | 2 | 3 => (read > 0 && m.vis <= read ? 3 : delivered > 0 && m.vis <= delivered ? 2 : 1);
/** Status terakhir tiap percakapan, diisi layar chat, dipakai pratinjau di daftar (daftar tidak memuat peer_read). */
export const seen = new Map<string, { delivered: number; read: number }>();
