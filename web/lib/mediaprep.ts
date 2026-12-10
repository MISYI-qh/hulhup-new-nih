/** Kompres foto/video di perangkat sebelum diunggah (server maks 4 MB). */
export async function prepImage(f: File): Promise<{ blob: Blob; secs: number; blur?: string }> {
  const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' } as any);
  const k = Math.min(1, 1080 / bmp.width); // lebar maks 1080px, sama dengan aplikasi
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  // WebP bila didukung (lebih kecil di kualitas sama), jika tidak JPEG. Hasil dijaga jauh di bawah batas 1 MB.
  const test = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.8)); const mime = test && test.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  let q = 0.8, b: Blob | null = null;
  for (let i = 0; i < 6; i++) { b = await new Promise<Blob | null>((r) => c.toBlob(r, mime, q)); if (b && b.size <= 400 * 1024) break; q -= 0.1; }
  if (b && b.size > 1024 * 1024) throw new Error('too_big');
  if (!b) throw new Error('bad_file');
  // gambar buram mungil (lebar 20px, ±500 byte) yang ikut tersimpan di data post: tampil seketika sebelum foto tajam datang
  let blur = '';
  try { const tc = document.createElement('canvas'); tc.width = 20; tc.height = Math.max(1, Math.round(20 * c.height / c.width)); tc.getContext('2d')!.drawImage(c, 0, 0, tc.width, tc.height); blur = tc.toDataURL('image/jpeg', 0.5).split(',')[1] || ''; } catch {}
  return { blob: b, secs: 1, blur };
}

/** Video: ambil maks 20 detik, skala ke tinggi ~640, rekam ulang ~700 kbps. */
export async function prepVideo(f: File, onProgress?: (p: number) => void, maxSecs = 20, start = 0): Promise<{ blob: Blob; secs: number; srcSecs?: number }> {
  if (f.size > 60 * 1024 * 1024) throw new Error('video_big_input');
  const url = URL.createObjectURL(f);
  try {
    const v = document.createElement('video'); v.src = url; v.playsInline = true; v.muted = false; v.preload = 'auto';
    await new Promise<void>((ok, bad) => { v.onloadedmetadata = () => ok(); v.onerror = () => bad(new Error('bad_file')); });
    const srcLen = Math.ceil(v.duration || maxSecs); const st = Math.max(0, Math.min(start, Math.max(0, (v.duration || 0) - 1)));
    const secs = Math.min(maxSecs, Math.max(1, Math.ceil((v.duration || maxSecs) - st)));
    const k = Math.min(1, 640 / Math.max(1, Math.min(v.videoWidth, v.videoHeight)));
    const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k / 2) * 2; c.height = Math.round(v.videoHeight * k / 2) * 2;
    const g = c.getContext('2d')!;
    const out = c.captureStream(30);
    const cap = (v as any).captureStream?.() as MediaStream | undefined;
    cap?.getAudioTracks().forEach((t) => out.addTrack(t));
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m));
    if (!mime) throw new Error('bad_file');
    const rec = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: Math.max(250_000, Math.min(700_000, Math.floor((3.5e6 * 8) / secs) - 64_000)), audioBitsPerSecond: 64_000 });
    const chunks: Blob[] = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((r) => { rec.onstop = () => r(); });
    let raf = 0;
    const draw = () => { g.drawImage(v, 0, 0, c.width, c.height); onProgress?.(Math.min(1, (v.currentTime - st) / secs)); if (v.currentTime >= st + secs || v.ended) { v.pause(); rec.stop(); } else raf = requestAnimationFrame(draw); };
    if (st > 0) { await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = st; }); }
    rec.start(500); await v.play(); raf = requestAnimationFrame(draw);
    await done; cancelAnimationFrame(raf);
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    if (blob.size > 4 * 1024 * 1024) throw new Error('too_big');
    return { blob, secs, srcSecs: srcLen };
  } finally { URL.revokeObjectURL(url); }
}

/** Ambil kotak MP4/MOV tingkat atas selain mdat (metadata asli: moov, udta, xmp, c2pa) agar server (Deks) bisa memeriksanya;
 *  video dikompres ulang di perangkat sehingga metadata aslinya hilang di berkas yang diunggah. */
export async function mp4Meta(f: Blob): Promise<Uint8Array> {
  const out: Uint8Array[] = []; let total = 0, off = 0;
  try {
    while (off + 8 <= f.size && total < 900_000) {
      const h = new DataView(await f.slice(off, off + 16).arrayBuffer());
      let size = h.getUint32(0); const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
      if (size === 1 && h.byteLength >= 16) size = Number(h.getBigUint64(8)); else if (size === 0) size = f.size - off;
      if (size < 8 || off + size > f.size) break;
      if (type !== 'mdat' && size <= 600_000) { const b = new Uint8Array(await f.slice(off, off + size).arrayBuffer()); out.push(b); total += b.length; }
      off += size;
    }
  } catch { /* berkas bukan MP4 */ }
  const r = new Uint8Array(total); let p = 0; for (const b of out) { r.set(b, p); p += b.length; }
  return r;
}
/** Paket untuk server: 'DKS1' + 1 (sidecar) + panjang(4, BE) + metadata + berkas yang disimpan. */
export function packMeta(meta: Uint8Array, stored: Uint8Array): Uint8Array {
  const h = new Uint8Array(9); h.set([0x44, 0x4b, 0x53, 0x31, 1]); new DataView(h.buffer).setUint32(5, meta.length, false);
  const r = new Uint8Array(9 + meta.length + stored.length); r.set(h); r.set(meta, 9); r.set(stored, 9 + meta.length); return r;
}

/** Audio dari berkas: rekam ulang jadi mono 32 kbps (Opus bila browser bisa). Berjalan selama durasi audio (maks 15 dtk).
 *  Mengembalikan null bila gagal atau hasilnya tidak lebih kecil, supaya berkas asli yang dipakai. */
export async function prepAudio(f: Blob, start = 0, cut = 0): Promise<{ blob: Blob; ext: string } | null> {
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
