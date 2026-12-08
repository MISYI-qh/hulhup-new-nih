// Jembatan ke filter audiens yang ditulis di Rust (filter-rs/src/lib.rs). Logikanya jangan ditulis di sini.
import { readFileSync } from 'node:fs';

const wasm = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('./filter.wasm', import.meta.url)))).exports;
const enc = new TextEncoder(), dec = new TextDecoder();
const SEP = '\u0001';
const clean = (s) => String(s).replaceAll(SEP, '?');

function run(op, text) {
  const b = enc.encode(text);
  const p = wasm.alloc(b.length) >>> 0;
  new Uint8Array(wasm.memory.buffer, p, b.length).set(b);
  const r = wasm.call(op, p, b.length);
  return dec.decode(new Uint8Array(wasm.memory.buffer, Number(r >> 32n), Number(r & 0xffffffffn)));
}

export const FILTERS = run(0, '').split(',');

export function parseAud(x, allowMe = false, allowAccounts = false, collapse = true) {
  const raw = Array.isArray(x) ? x : String(x ?? '').split(',');
  const flags = [allowMe, allowAccounts, collapse].map((v) => (v ? '1' : '0')).join('');
  return run(1, [flags, ...raw.map(clean)].join(SEP)) || null;
}

export const audCond = (f) => run(2, String(f || ''));

export function audPlan(mode) {
  const p = Number(run(3, clean(mode || '')));
  return { open: !!(p & 1), rel: !!(p & 2), follow: !!(p & 4) };
}
export const relAllows = (mode, type, ownerLabel) => run(4, [mode || '', type || '', ownerLabel || ''].map(clean).join(SEP)) === '1';
export const followAllows = (mode, fol, ing) => run(5, [clean(mode || ''), fol ? '1' : '0', ing ? '1' : '0'].join(SEP)) === '1';

const bits = (...v) => v.map((x) => (x ? '1' : '0')).join('');
/** Syarat WHERE untuk Acak, Hups, profil, cari, sematan, daftar, dan ddouq. */
export const place = (name, arg = '') => run(6, [name, arg].map(clean).join(SEP));
export const hasToken = (rand, token) => run(7, [rand || '', token].map(clean).join(SEP)) === '1';
export const isPub = (rand) => hasToken(rand, 'public');
/** 'deny' | 'allow' | 'check' */
export const openGate = (expired, owner, hidden, pending, active) => ['deny', 'allow', 'check'][Number(run(8, bits(expired, owner, hidden, pending, active)))];
export const aiCanRead = (r, tagged) => !!r && run(9, [bits(r.hidden, r.pending, r.status === 'active', r.ai_view, tagged), r.rand || '', r.pvis || ''].map(clean).join(SEP)) === '1';
export const hupsScore = (now, seed) => run(10, [now, seed].map(clean).join(SEP));
export const aiProfileOpen = (pvis) => run(11, clean(pvis || '')) === '1';
