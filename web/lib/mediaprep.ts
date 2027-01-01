import { bisaCepat, opusOgg } from './opusfast';
/** Kompres foto/video di perangkat sebelum diunggah (server maks 4 MB). */
export async function prepImage(f: File): Promise<{ blob: Blob; secs: number; blur?: string }> {
  const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' } as any);
  const k = Math.min(1, 1080 / bmp.width); // lebar maks 1080px, sama dengan aplikasi
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  // WebP bila didukung (lebih kecil di kualitas sama), jika tidak JPEG. Hasil diusahakan sekecil mungkin tanpa terlihat jelek.
  const test = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.8)); const mime = test && test.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  let q = 0.8, b: Blob | null = null;
  for (let i = 0; i < 6; i++) { b = await new Promise<Blob | null>((r) => c.toBlob(r, mime, q)); if (b && b.size <= 400 * 1024) break; q -= 0.1; }
  if (b && b.size > 4 * 1024 * 1024) throw new Error('too_big');
  if (!b) throw new Error('bad_file');
  // gambar buram mungil (lebar 20px, ±500 byte) yang ikut tersimpan di data post: tampil seketika sebelum foto tajam datang
  let blur = '';
  try { const tc = document.createElement('canvas'); tc.width = 20; tc.height = Math.max(1, Math.round(20 * c.height / c.width)); tc.getContext('2d')!.drawImage(c, 0, 0, tc.width, tc.height); blur = tc.toDataURL('image/jpeg', 0.5).split(',')[1] || ''; } catch {}
  return { blob: b, secs: 1, blur };
}

/** Perlu dikompres? Dengan encoder cepat: selalu. Tanpa itu (peramban lama) kompres berjalan selama durasi audio, jadi hanya untuk yang pendek atau kebesaran. */
export const perluKompres = async (secs: number, size: number, maks: number) => secs <= 180 || size > maks || bisaCepat();

/** Paket untuk server: 'DKS1' + 1 (sidecar) + panjang(4, BE) + metadata + berkas yang disimpan. */
export function packMeta(meta: Uint8Array, stored: Uint8Array): Uint8Array {
  if (9 + meta.length + stored.length > 4_300_000) return stored; // berkas asli hanya ikut bila muat dalam satu kiriman
  const h = new Uint8Array(9); h.set([0x44, 0x4b, 0x53, 0x31, 1]); new DataView(h.buffer).setUint32(5, meta.length, false);
  const r = new Uint8Array(9 + meta.length + stored.length); r.set(h); r.set(meta, 9); r.set(stored, 9 + meta.length); return r;
}

/** Audio dari berkas: rekam ulang jadi mono 32 kbps (Opus bila browser bisa). Berjalan selama durasi audio.
 *  Mengembalikan null bila gagal atau hasilnya tidak lebih kecil, supaya berkas asli yang dipakai. */
export async function prepAudio(f: Blob, start = 0, cut = 0): Promise<{ blob: Blob; ext: string } | null> {
  const cepat = await opusOgg(f, start, cut);
  if (cepat) return cut > 0 || cepat.size < f.size ? { blob: cepat, ext: 'ogg' } : null; // sudah kecil: berkas asli yang dipakai
  const mt = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => (window as any).MediaRecorder?.isTypeSupported?.(t));
  if (!mt) return null;
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext({ sampleRate: 48000 });
    const buf = await ctx.decodeAudioData(await f.arrayBuffer());
    await Promise.race([ctx.resume(), new Promise((_, bad) => setTimeout(() => bad(new Error('suspended')), 1500))]);
    const dest = ctx.createMediaStreamDestination(); dest.channelCount = 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(dest);
    const rec = new MediaRecorder(dest.stream, { mimeType: mt, audioBitsPerSecond: 32000 });
    const chunks: Blob[] = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((r) => { rec.onstop = () => r(); });
    src.onended = () => setTimeout(() => rec.state === 'recording' && rec.stop(), 150);
    rec.start(); if (cut > 0) src.start(ctx.currentTime + 0.15, Math.min(start, Math.max(0, buf.duration - 1)), cut); else src.start(ctx.currentTime + 0.15); // jeda kecil supaya awal audio tidak terpotong
    await Promise.race([done, new Promise((_, bad) => setTimeout(() => bad(new Error('timeout')), (cut > 0 ? Math.min(cut, buf.duration) : buf.duration) * 1000 + 5000))]);
    const blob = new Blob(chunks, { type: mt.split(';')[0] });
    return blob.size > 0 && (cut > 0 || blob.size < f.size) ? { blob, ext: mt.includes('ogg') ? 'ogg' : mt.includes('mp4') ? 'm4a' : 'webm' } : null;
  } catch { return null; } finally { ctx?.close().catch(() => {}); }
}

const VMAKS = 4 * 1024 * 1024 - 128, VDETIK = 45;
/** Video untuk chat: dikirim apa adanya bila sudah kecil; selain itu dikompres di peramban (maks 45 detik, tinggi 480). */
export async function prepVideo(f: File): Promise<{ blob: Blob; secs: number; w: number; h: number }> {
  const url = URL.createObjectURL(f); const v = document.createElement('video'); v.preload = 'auto'; v.playsInline = true; v.src = url;
  try {
    await new Promise<void>((ok, no) => { v.onloadedmetadata = () => ok(); v.onerror = () => no(new Error('bad_file')); });
    const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : VDETIK, vw = v.videoWidth, vh = v.videoHeight;
    if (f.size <= VMAKS && /mp4|webm/.test(f.type)) return { blob: f, secs: Math.max(1, Math.round(dur)), w: vw, h: vh };
    const MR = (window as any).MediaRecorder; const c = document.createElement('canvas') as any;
    if (!MR || !c.captureStream || !vw) throw new Error('too_big');
    const k = Math.min(1, 480 / Math.max(vw, vh)); c.width = Math.round((vw * k) / 2) * 2; c.height = Math.round((vh * k) / 2) * 2;
    const x = c.getContext('2d')!; const out: MediaStream = c.captureStream(24);
    let ac: AudioContext | null = null;
    try { ac = new ((window as any).AudioContext || (window as any).webkitAudioContext)(); const dst = ac!.createMediaStreamDestination(); ac!.createMediaElementSource(v).connect(dst); dst.stream.getAudioTracks().forEach((t) => out.addTrack(t)); await ac!.resume(); } catch { v.muted = true; }
    const take = Math.min(dur, VDETIK);
    const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MR.isTypeSupported?.(m)) || '';
    const mr = new MR(out, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: Math.max(200000, Math.min(900000, Math.floor((3.4 * 8e6) / take) - 64000)), audioBitsPerSecond: 64000 });
    const parts: Blob[] = []; mr.ondataavailable = (e: any) => e.data.size && parts.push(e.data);
    const done = new Promise<void>((ok) => { mr.onstop = () => ok(); });
    await v.play(); mr.start(500);
    const draw = () => { if (mr.state === 'inactive') return; x.drawImage(v, 0, 0, c.width, c.height); if (v.ended || v.currentTime >= take) { mr.stop(); v.pause(); return; } requestAnimationFrame(draw); };
    draw(); await done; ac?.close().catch(() => {});
    const blob = new Blob(parts, { type: (mr.mimeType || mime || 'video/webm').split(';')[0] });
    if (!blob.size || blob.size > VMAKS) throw new Error('too_big');
    return { blob, secs: Math.max(1, Math.round(take)), w: c.width, h: c.height };
  } finally { v.pause(); v.removeAttribute('src'); URL.revokeObjectURL(url); }
}
