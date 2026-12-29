'use client';
// Antrean kirim: pesan disimpan di perangkat (terenkripsi) lalu dikirim begitu ada internet, walau halaman chat sudah ditutup.
import * as E from './e2e';
import * as H from './chatstore';
import { ApiErr, store } from './store';
import { keyPriv, loadKey, rememberOwn, selfPub, sendBody, uploadRaw, type Body, type Msg, type Opts } from './chatlib';

type Rec = { cid: string; peer: string; kind: string; env: string; o: Opts; created: number; media: string; up?: string; failed?: boolean };
type Item = Rec & { body: Body; k: number };
export type Sent = (peer: string, m: Msg, scheduled: boolean) => void;

let user = '', items: Item[] = [], seq = 0, loading: Promise<void> | null = null, busy = false, again = false, started = false;
const subs = new Set<() => void>(), sents = new Set<Sent>();
let onError: (e: unknown) => void = () => {};
const emit = () => subs.forEach((f) => f());
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const onSent = (f: Sent) => { sents.add(f); return () => { sents.delete(f); }; };
export const setErrorHandler = (f: (e: unknown) => void) => { onError = f; };
/** Gagal karena jaringan / server sibuk: tetap antre (ikon jam), dicoba lagi sendiri. */
const retryable = (e: unknown) => !(e instanceof ApiErr) || ['network', 'server', 'rate_limited', 'unauthorized'].includes(e.code);

const toMsg = (x: Item): Msg => ({ id: 0, k: x.k, mine: true, kind: x.kind, created: x.created, vis: x.o.at ?? x.created, gone: false, goneAt: 0, once: !!x.o.once, opened: false,
  lockUntil: x.o.lock_until ?? 0, expires: 0, media: x.media, body: x.body, hasEnv: true, st: x.failed ? 'failed' : 'sending' });
export const pending = (peer: string): Msg[] => (user === store.me?.username ? items.filter((x) => x.peer === peer).map(toMsg) : []);

async function ready(): Promise<boolean> {
  const me = store.me?.username; if (!me) return false;
  if (!keyPriv()) await loadKey().catch(() => {});
  const priv = keyPriv(); if (!priv) return false;
  if (user !== me) { user = me; items = []; loading = null; }
  await (loading ??= (async () => {
    const recs = await H.listOut<Rec>(me).catch(() => []);
    for (const r of recs.sort((a, b) => a.created - b.created)) {
      if (items.some((x) => x.cid === r.cid)) continue;
      try { items.push({ ...r, body: JSON.parse(await E.open(r.env, priv)), k: ++seq }); } catch { H.delOut(me, r.cid).catch(() => {}); } // kunci sudah diganti
    }
    items.sort((a, b) => a.created - b.created); emit();
  })());
  return true;
}
const save = (x: Item) => { const { body: _b, k: _k, ...r } = x; return H.putOut(user, x.cid, r).catch(() => {}); };
const seal = async (b: Body) => E.seal(JSON.stringify(b), await selfPub());

export async function add(peer: string, kind: string, body: Body, o: Opts, bytes?: Uint8Array): Promise<void> {
  if (!(await ready())) throw new ApiErr('no_key_me');
  const cid = E.newCid(); let media = '';
  if (bytes) { // dienkripsi sekarang juga, jadi bisa dibuka/diputar walau masih offline
    const x = await E.encryptMedia(bytes); if (x.data.length > 4 * 1024 * 1024) throw new ApiErr('too_big');
    media = `local:${cid}`; body = { ...body, media, key: x.key } as Body;
    await H.putMedia(user, media, new Uint8Array(x.data).buffer as ArrayBuffer);
  }
  const it: Item = { cid, peer, kind, env: await seal(body), o, created: Date.now(), media, body, k: ++seq };
  items.push(it); emit(); await save(it); flush();
}
export function retry(k: number) { const x = items.find((i) => i.k === k); if (x) { x.failed = false; emit(); save(x); flush(); } }
export function drop(k: number) {
  const x = items.find((i) => i.k === k); if (!x) return;
  items = items.filter((i) => i !== x); H.delOut(user, x.cid).catch(() => {}); if (x.media) H.delMedia(user, x.media).catch(() => {}); emit();
}

async function deliver(x: Item) {
  const me = user; let body = x.body, mediaId = '';
  if (x.media) {
    if (!x.up) {
      const buf = await H.getMedia(me, x.media); if (!buf) throw new ApiErr('not_found');
      x.up = await uploadRaw(x.peer, buf); await save(x);
    }
    mediaId = x.up; body = { ...body, media: mediaId } as Body;
  }
  const o: Opts = { ...x.o }, now = Date.now(); // waktu yang sudah lewat selama offline tidak dikirim lagi
  if (o.at && o.at <= now + 3000) delete o.at;
  if (o.lock_until && o.lock_until <= now + 3000) delete o.lock_until;
  const j = await sendBody(x.peer, x.kind, body, x.cid, o, mediaId || undefined);
  const id = Number(j.id); rememberOwn(id, body);
  if (x.media) { const buf = await H.getMedia(me, x.media).catch(() => undefined); if (buf) await H.putMedia(me, mediaId, buf).catch(() => {}); H.delMedia(me, x.media).catch(() => {}); }
  const m: Msg = { ...toMsg(x), id, k: undefined, st: undefined, created: Number(j.created) || now, vis: Number(j.vis) || o.at || now, expires: Number(j.expires) || 0, media: mediaId, body, lockUntil: o.lock_until ?? 0 };
  if (!o.at && x.kind !== 'react') H.remember(me, x.peer, [{ id, mine: true, kind: x.kind, created: m.created, vis: m.vis, once: m.once, expires: m.expires, lock_until: m.lockUntil, media: mediaId, env: await seal(body) }]).catch(() => {});
  items = items.filter((i) => i !== x); await H.delOut(me, x.cid).catch(() => {});
  sents.forEach((f) => f(x.peer, m, !!o.at)); emit();
}
export async function flush(): Promise<void> {
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      if (navigator.onLine === false || !(await ready())) break;
      for (const x of [...items]) {
        if (x.failed || !items.includes(x) || user !== store.me?.username) continue;
        try { await deliver(x); }
        catch (e) {
          if (retryable(e)) break; // urutan dijaga: yang berikutnya menunggu
          x.failed = true; await save(x); emit(); onError(e);
        }
      }
    } while (again);
  } finally { busy = false; }
}
/** Dipasang sekali di kerangka aplikasi. */
export function start() {
  if (started || typeof window === 'undefined') return; started = true;
  addEventListener('online', () => { flush(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  setInterval(() => { if (items.length || user !== store.me?.username) flush(); }, 6000);
  setTimeout(flush, 1500);
}
