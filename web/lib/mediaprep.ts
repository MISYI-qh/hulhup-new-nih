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
