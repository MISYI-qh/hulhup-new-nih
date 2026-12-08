// Jembatan ke aturan sorot, jadwal, gembok, jadwal hapus, dan sematan yang ditulis di Go (waktu-go/). Logikanya jangan ditulis di sini.
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';
import { ApiErr, now } from './util.js';

const wasi = new WASI({ version: 'preview1' });
const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(new URL('./waktu.wasm', import.meta.url))), wasi.getImportObject());
wasi.initialize(instance);
const go = instance.exports;
const enc = new TextEncoder(), dec = new TextDecoder();

function run(op, data = {}) {
  const b = enc.encode(JSON.stringify({ op, now: now(), ...data }));
  const p = go.alloc(b.length) >>> 0;
  new Uint8Array(go.memory.buffer, p, b.length).set(b);
  const r = go.call(b.length);
  const out = JSON.parse(dec.decode(new Uint8Array(go.memory.buffer, Number(r >> 32n), Number(r & 0xffffffffn))));
  if (out.err) throw new ApiErr(out.err);
  return out;
}

// Kosong = null; bukan angka = -1 (ditolak oleh aturan di Go).
const num = (v) => (v === undefined || v === null || v === '' || v === 0 ? null : Number.isFinite(Number(v)) ? Number(v) : -1);
const list = (v) => (Array.isArray(v) ? v.map(String) : null);

export const jadwalBaru = (b, has) => run('buat', { unlock_at: num(b.unlock_at), publish_in: num(b.publish_in), expires_at: num(b.expires_at), expires_in: num(b.expires_in), want: list(b.lock), has });
export const jadwalUbah = (a, b, has) => run('ubah', {
  set_exp: 'expires_at' in b, expires_at: num(b.expires_at), set_unlock: 'unlock_at' in b, unlock_at: num(b.unlock_at), want: list(b.lock), has,
  old_exp: a.expires_at === null || a.expires_at === undefined ? null : Number(a.expires_at), old_unlock: Number(a.unlock_at || 0), old_done: !!a.unlock_done, old_parts: String(a.lock_parts || ''),
});
export const lockedOf = (a) => (a.unlock_at ? run('terkunci', { old_unlock: Number(a.unlock_at), old_parts: String(a.lock_parts || '') }).parts : []);
export const masaAktif = (v) => run('lama', { expires_in: num(v) }).exp_at;
export const tayangSekarang = (schedAt) => run('tayang_sekarang', { sched_at: Number(schedAt) });
export const sematanSampai = (minutes) => run('sematan', { minutes: num(minutes) }).until;
export const aturanSorot = (sudah) => run('sorot', { liked: !!sudah });
export const SAPU = run('sapu').sql;
export const HITUNG = run('hitung').sql;
export const putarDihitung = (bgm, nAudio) => run('putar', { bgm: !!bgm, n_audio: Number(nAudio) || 0 }).dihitung;
export const aturanPilih = (pl, options) => run('pilih', { ends_at: Number(pl.ends_at || 0), max_pick: Number(pl.max_pick), options: (Array.isArray(options) ? options : []).map(Number).filter(Number.isFinite) }).ids;
