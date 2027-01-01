'use client';
// Panggilan suara (WebRTC). Spesifikasi: docs/calls.md. Media peer-to-peer (DTLS-SRTP); sinyal SDP/ICE
// dienkripsi dengan envelope e2e.ts ke kunci akun lawan dan dikirim lewat API dengan polling.
import { useEffect, useState } from 'react';
import { API } from './api';
import { Api, ApiErr } from './store';
import * as E from './e2e';
import { keyPriv, loadKey, pubOf } from './chatlib';

export type CallPeer = { username: string; name: string; avatar: string | null };
export type Phase = 'calling' | 'ringing' | 'connecting' | 'active' | 'ended';
export type CallSt = {
  id: string; peer: CallPeer; mine: boolean; phase: Phase; reason: string;
  /** perangkat lawan sudah berdering (panggilan keluar) */ rang: boolean;
  muted: boolean; sink: string; since: number; remote: MediaStream | null;
};
export const POLL_MS = 700, INCOMING_MS = 2500;

let st: CallSt | null = null; const subs = new Set<() => void>();
let gen = 0, pc: RTCPeerConnection | null = null, peerPub: Uint8Array | null = null, offerBlob = '', since = 0;
let pendIce: RTCIceCandidateInit[] = [], outIce: RTCIceCandidateInit[] = [], iceOpen = false, local: MediaStream | null = null, remote: MediaStream | null = null;
let timer = 0, inflight = false, fails = 0, discTimer = 0, endTimer = 0;
const done = new Set<string>(); // panggilan yang sudah selesai/ditolak di sisi ini (jangan berdering lagi)
const cu = encodeURIComponent;

const emit = () => subs.forEach((f) => f());
const set = (p: Partial<CallSt>) => { if (!st) return; st = { ...st, ...p }; emit(); };
export const getCall = () => st;
export function useCall(): CallSt | null {
  const [, f] = useState(0);
  useEffect(() => { const u = () => f((x) => x + 1); subs.add(u); return () => { subs.delete(u); }; }, []);
  return st;
}
export const callsSupported = () => typeof window !== 'undefined' && typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const canPickSpeaker = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

async function get(p: string): Promise<any> { return Api.out(await fetch(API + p, { headers: Api.headers(), cache: 'no-store' })); }

async function media(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  } catch (e) { throw new ApiErr((e as any)?.name === 'NotAllowedError' || (e as any)?.name === 'SecurityError' ? 'call_perm' : 'call_media'); }
}

async function sendSig(kind: 'answer' | 'ice', obj: unknown): Promise<void> {
  const id = st?.id; if (!id || !peerPub) return;
  const blob = await E.seal(JSON.stringify(obj), peerPub);
  await Api.req('POST', `/calls/${cu(id)}/signal`, { kind, blob });
}
function flushIce() { iceOpen = true; const q = outIce; outIce = []; for (const c of q) sendSig('ice', { t: 'ice', c }).catch(() => {}); }
async function drainIce() { const q = pendIce; pendIce = []; for (const c of q) { try { await pc?.addIceCandidate(c); } catch { /* abaikan kandidat rusak */ } } }

function stopAll() {
  clearTimeout(timer); clearTimeout(discTimer); timer = 0; inflight = false;
  try { local?.getTracks().forEach((t) => t.stop()); } catch {}
  if (pc) { pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = pc.oniceconnectionstatechange = null; try { pc.close(); } catch {} }
  pc = null; local = null; remote = null; peerPub = null; offerBlob = ''; since = 0; pendIce = []; outIce = []; iceOpen = false; fails = 0;
}
function clear() { clearTimeout(endTimer); gen++; stopAll(); st = null; emit(); }

/** Tutup di sisi ini; layar "berakhir" tampil sebentar lalu hilang. */
function finish(reason: string, hold = 1600) {
  const s = st; if (!s || s.phase === 'ended') return;
  if (s.id) done.add(s.id);
  gen++; stopAll(); st = { ...s, phase: 'ended', reason, remote: null }; emit();
  clearTimeout(endTimer); const id = s.id;
  // panggilan keluar yang tidak tersambung: layar tetap agar bisa "Telepon lagi"
  if (s.mine && RETRY.includes(reason)) return;
  endTimer = window.setTimeout(() => { if (st && st.id === id && st.phase === 'ended') { st = null; emit(); } }, hold);
}
export const RETRY = ['rejected', 'missed', 'busy', 'network'];

// Hitungan jenis kandidat koneksi (host/srflx/relay) untuk mendiagnosis panggilan yang gagal.
let mine: Record<string, number> = {}, theirs: Record<string, number> = {}, nTurn = 0;
const count = (m: Record<string, number>, sdp: string) => { const t = / typ (\w+)/.exec(sdp || '')?.[1]; if (t) m[t] = (m[t] || 0) + 1; };
function report(what: string) {
  const s = st; if (!s?.id) return;
  const f = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k}=${v}`).join(',');
  Api.req('POST', `/calls/${cu(s.id)}/diag`, { d: `web ${s.mine ? 'penelepon' : 'penerima'} ${what} turn=${nTurn}; lokal:${f(mine)}; lawan:${f(theirs)}; ice:${pc?.iceConnectionState}` }).catch(() => {});
}

function makePc(servers: RTCIceServer[], stream: MediaStream) {
  mine = {}; theirs = {}; nTurn = servers.filter((x) => String(x.urls).includes('turn:')).length;
  local = stream; remote = new MediaStream();
  const p = new RTCPeerConnection({ iceServers: servers }); pc = p;
  stream.getTracks().forEach((t) => p.addTrack(t, stream));
  p.onicecandidate = (e) => { if (!e.candidate) return; const c = e.candidate.toJSON(); count(mine, c.candidate || ''); if (iceOpen) sendSig('ice', { t: 'ice', c }).catch(() => {}); else outIce.push(c); };
  p.ontrack = (e) => { const r = remote!; if (!r.getTracks().includes(e.track)) r.addTrack(e.track); set({ remote: new MediaStream(r.getTracks()) }); };
  const chk = () => {
    if (pc !== p) return; const c = p.connectionState, i = p.iceConnectionState;
    if (c === 'connected' || i === 'connected' || i === 'completed') { clearTimeout(discTimer); if (st && st.phase !== 'active' && st.phase !== 'ended') set({ phase: 'active', since: Date.now() }); report('tersambung'); }
    else if (c === 'failed' || i === 'failed') lost();
    else if (c === 'disconnected' || i === 'disconnected') { clearTimeout(discTimer); discTimer = window.setTimeout(() => { if (pc === p && (p.connectionState === 'disconnected' || p.iceConnectionState === 'disconnected')) lost(); }, 8000); }
  };
  p.onconnectionstatechange = chk; p.oniceconnectionstatechange = chk;
}

// ---------- polling sinyal ----------
async function handle(it: { id: number; kind: string; blob: string }, g: number) {
  if (it.kind === 'end' || it.kind === 'offer') return; // end diputuskan dari status panggilan; offer sudah dipegang
  if (!keyPriv()) await loadKey().catch(() => {}); // kunci belum termuat: jangan buang kandidat koneksi
  const priv = keyPriv(); if (!priv) return;
  let o: any; try { o = JSON.parse(await E.open(it.blob, priv)); } catch { return; }
  if (g !== gen || !st) return;
  if (it.kind === 'answer' && o.t === 'answer' && pc && st.mine && !pc.remoteDescription) {
    await pc.setRemoteDescription({ type: 'answer', sdp: `${o.sdp}` }); set({ phase: st.phase === 'calling' ? 'connecting' : st.phase }); await drainIce();
  } else if (it.kind === 'ice' && o.t === 'ice' && o.c) {
    count(theirs, `${o.c.candidate}`);
    if (pc?.remoteDescription) { try { await pc.addIceCandidate(o.c); } catch {} } else pendIce.push(o.c);
  }
}
async function pollOnce() {
  const g = gen, s = st; if (!s || !s.id || s.phase === 'ended' || inflight) return;
  inflight = true;
  try {
    const j = await get(`/calls/${cu(s.id)}/signals?since=${since}`); fails = 0;
    if (g !== gen) return;
    for (const it of j.items ?? []) { since = Math.max(since, it.id); await handle(it, g); if (g !== gen) return; }
    if (j.call?.rang && !st?.rang) set({ rang: true });
    if (j.call?.state === 'ended') finish(`${j.call.reason || 'ended'}`);
  } catch (e) {
    if (g !== gen) return;
    if (e instanceof ApiErr && (e.code === 'not_found' || e.code === 'unauthorized')) finish('ended');
    else if (++fails >= 20) finish('network');
  } finally { inflight = false; }
}
function startPoll() { clearTimeout(timer); const g = gen; const tick = async () => { if (g !== gen) return; await pollOnce(); if (g === gen) timer = window.setTimeout(tick, POLL_MS); }; timer = window.setTimeout(tick, POLL_MS); }

// ---------- aksi ----------
/** Mulai panggilan keluar. Melempar ApiErr (kode dipetakan ke chat_e_* / call_e_*) bila gagal sebelum berdering. */
export async function startCall(peer: CallPeer): Promise<void> {
  if (st && st.phase !== 'ended') throw new ApiErr('busy');
  if (!callsSupported()) throw new ApiErr('call_unsupported');
  await loadKey(); if (!keyPriv()) throw new ApiErr('call_nokey');
  clearTimeout(endTimer);
  const g = ++gen;
  st = { id: '', peer, mine: true, phase: 'calling', reason: '', rang: false, muted: false, sink: '', since: 0, remote: null }; emit();
  let id = '';
  try {
    const [ice, pk] = await Promise.all([Api.req('GET', '/calls/ice'), pubOf(peer.username)]); peerPub = pk.pub;
    const stream = await media(); if (g !== gen) { stream.getTracks().forEach((t) => t.stop()); return; }
    makePc(Array.isArray(ice.iceServers) ? ice.iceServers : [], stream);
    const offer = await pc!.createOffer(); await pc!.setLocalDescription(offer);
    const blob = await E.seal(JSON.stringify({ t: 'offer', sdp: offer.sdp }), peerPub);
    const j = await Api.req('POST', `/calls/${cu(peer.username)}`, { blob }); id = `${j.id}`;
    if (g !== gen) { Api.req('POST', `/calls/${cu(id)}/end`, { reason: 'ended' }).catch(() => {}); return; }
    set({ id }); flushIce(); startPoll();
  } catch (e) {
    if (g !== gen) return;
    // lawan sedang dalam panggilan lain: tampilkan di layar panggilan, bukan sekadar toast
    if (e instanceof ApiErr && e.code === 'busy') { stopAll(); if (st) { st = { ...st, phase: 'ended', reason: 'busy' }; emit(); } return; }
    clear(); throw e;
  }
}

/** Dipanggil lapisan UI saat /calls/incoming melaporkan panggilan berdering untuk saya. */
export function ringIncoming(it: any) {
  if ((st && st.phase !== 'ended') || !it?.id || done.has(it.id) || !it.offer) return;
  const f = it.from ?? {}; gen++;
  offerBlob = `${it.offer}`; since = 0;
  st = { id: `${it.id}`, peer: { username: `${f.username ?? ''}`, name: `${f.name ?? f.username ?? ''}`, avatar: f.avatar ?? null }, mine: false, phase: 'ringing', reason: '', rang: true, muted: false, sink: '', since: 0, remote: null }; emit();
  startPoll();
}

export async function answerCall(): Promise<void> {
  const s = st; if (!s || s.mine || s.phase !== 'ringing') return;
  if (!callsSupported()) { hangup('rejected'); throw new ApiErr('call_unsupported'); }
  const g = gen; set({ phase: 'connecting' });
  try {
    await loadKey(); const priv = keyPriv(); if (!priv) throw new ApiErr('call_nokey');
    const [ice, pk] = await Promise.all([Api.req('GET', '/calls/ice'), pubOf(s.peer.username)]); peerPub = pk.pub;
    const o = JSON.parse(await E.open(offerBlob, priv)); if (o.t !== 'offer' || typeof o.sdp !== 'string') throw new ApiErr('call_media');
    const stream = await media(); if (g !== gen) { stream.getTracks().forEach((t) => t.stop()); return; }
    makePc(Array.isArray(ice.iceServers) ? ice.iceServers : [], stream);
    await pc!.setRemoteDescription({ type: 'offer', sdp: o.sdp }); await drainIce();
    const ans = await pc!.createAnswer(); await pc!.setLocalDescription(ans);
    await sendSig('answer', { t: 'answer', sdp: ans.sdp }); if (g !== gen) return; flushIce();
  } catch (e) { if (g === gen) hangup('rejected'); throw e; }
}

export function rejectCall() { if (st && !st.mine && st.phase === 'ringing') hangup('rejected'); }

/** Akhiri/tolak/batalkan. Selalu memberi tahu server (kegagalan jaringan diabaikan). */
export function hangup(reason: 'ended' | 'rejected' = 'ended') {
  const s = st; if (!s || s.phase === 'ended') return;
  report('gagal');
  if (s.id) Api.req('POST', `/calls/${cu(s.id)}/end`, { reason }).catch(() => {});
  if (!s.id) { clear(); return; }
  finish(reason === 'rejected' ? 'self_rejected' : 'self_ended', s.phase === 'active' ? 1200 : 400);
}

/** Sambungan suara gagal/putus: akhiri, tetapi tampilkan sebagai masalah koneksi (bukan seolah dimatikan). */
function lost() {
  const s = st; if (!s || s.phase === 'ended') return;
  if (s.id) Api.req('POST', `/calls/${cu(s.id)}/end`, { reason: 'ended' }).catch(() => {});
  finish('network', 3500);
}

export function toggleMute() { const s = st; if (!s || !local) return; const m = !s.muted; local.getAudioTracks().forEach((t) => { t.enabled = !m; }); set({ muted: m }); }
export const setSpeaker = (sink: string) => set({ sink });
export async function outputs(): Promise<MediaDeviceInfo[]> { try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch { return []; } }
export const closeEnded = () => { if (st?.phase === 'ended') clear(); };
export function redial() { const p = st?.peer; if (!p || st?.phase !== 'ended') return Promise.resolve(); clear(); return startCall(p); }

/** Ambil panggilan masuk yang berdering (polling cadangan, docs/calls.md). */
export async function fetchIncoming(): Promise<any[]> { const j = await get('/calls/incoming'); return Array.isArray(j.items) ? j.items : []; }
