/** Kompres audio cepat: Opus 32k mono lewat WebCodecs, dibungkus Ogg. Tidak perlu menunggu selama durasi audio. */
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; } return t; })();
function page(flags: number, granule: number, serial: number, seq: number, packets: Uint8Array[]): Uint8Array {
  const lace: number[] = [];
  for (const p of packets) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); }
  const body = packets.reduce((s, p) => s + p.length, 0), out = new Uint8Array(27 + lace.length + body), v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  v.setUint32(6, granule % 0x100000000, true); v.setUint32(10, Math.floor(granule / 0x100000000), true);
  v.setUint32(14, serial, true); v.setUint32(18, seq, true); out[26] = lace.length; out.set(lace, 27);
  let at = 27 + lace.length; for (const p of packets) { out.set(p, at); at += p.length; }
  let c = 0; for (let i = 0; i < out.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ out[i]) & 255]) >>> 0;
  v.setUint32(22, c, true); return out;
}
const SR = 48000, CFG = { codec: 'opus', sampleRate: SR, numberOfChannels: 1, bitrate: 32000 };
export async function bisaCepat(): Promise<boolean> {
  try { const w = window as any; return !!w.AudioEncoder && !!w.OfflineAudioContext && (await w.AudioEncoder.isConfigSupported(CFG)).supported === true; } catch { return false; }
}
/** null bila peramban tidak mendukung atau berkas tidak terbaca. */
export async function opusOgg(f: Blob, start = 0, cut = 0): Promise<Blob | null> {
  if (!(await bisaCepat())) return null;
  const w = window as any; let enc: any = null;
  try {
    const buf: AudioBuffer = await new w.OfflineAudioContext(1, 1, SR).decodeAudioData(await f.arrayBuffer());
    const from = Math.min(Math.round(start * SR), Math.max(0, buf.length - SR)), n = Math.min(buf.length - from, cut > 0 ? Math.round(cut * SR) : buf.length);
    if (n <= 0) return null;
    const packets: Uint8Array[] = []; let head: Uint8Array | null = null, bad: unknown = null;
    enc = new w.AudioEncoder({
      output: (c: any, meta: any) => {
        const d = meta?.decoderConfig?.description; if (d && !head) head = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
        const p = new Uint8Array(c.byteLength); c.copyTo(p); packets.push(p);
      }, error: (e: unknown) => { bad = e; },
    });
    enc.configure(CFG);
    const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), total = n + 960 * 2; // ekor hening supaya akhir audio tidak terpotong
    for (let at = 0; at < total; at += SR) {
      const len = Math.min(SR, total - at), mono = new Float32Array(len);
      for (let i = 0; i < len && at + i < n; i++) { let s = 0; for (const c of ch) s += c[from + at + i]; mono[i] = s / ch.length; }
      const d = new w.AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: len, numberOfChannels: 1, timestamp: Math.round(at * 1e6 / SR), data: mono });
      enc.encode(d); d.close();
    }
    await enc.flush();
    if (bad || !packets.length) return null;
    if (!head || String.fromCharCode(...(head as Uint8Array).slice(0, 8)) !== 'OpusHead') { head = new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0]); }
    const skip = (head as Uint8Array)[10] | ((head as Uint8Array)[11] << 8);
    const vendor = new TextEncoder().encode('Hulhup'), tags = new Uint8Array(16 + vendor.length);
    tags.set(new TextEncoder().encode('OpusTags')); new DataView(tags.buffer).setUint32(8, vendor.length, true); tags.set(vendor, 12);
    const serial = (Math.random() * 0xffffffff) >>> 0, out: Uint8Array[] = [page(2, 0, serial, 0, [head as Uint8Array]), page(0, 0, serial, 1, [tags])];
    for (let i = 0, seq = 2; i < packets.length; i += 50, seq++) {
      const last = i + 50 >= packets.length, end = Math.min(skip + n, (i + 50) * 960);
      out.push(page(last ? 4 : 0, last ? skip + n : end, serial, seq, packets.slice(i, i + 50)));
    }
    return new Blob(out as BlobPart[], { type: 'audio/ogg' });
  } catch { return null; } finally { try { enc?.close(); } catch {} }
}
