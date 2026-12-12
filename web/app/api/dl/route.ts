// Berkas pembaruan aplikasi: hanya untuk aplikasi terpasang (membawa kunci). Selain itu 404, seolah tidak ada.
// __DL_KEY__ dan __DL_DIR__ diisi saat deploy (CI); di repo tetap kosong.
import { NextRequest } from 'next/server';
export const dynamic = 'force-dynamic';
const KEY = '__DL_KEY__', DIR = '__DL_DIR__', ORIGIN = ''; // ORIGIN diisi CI untuk build Cloudflare (APK > 25 MB tidak boleh jadi aset Workers, jadi disajikan dari Vercel)
export async function GET(req: NextRequest) {
  // Lewat rewrite, query tidak ikut di req.url, jadi nama berkas diambil dari path asli.
  const base = req.nextUrl.pathname.split('/').pop() || '';
  const f = req.nextUrl.searchParams.get('f') || (base === 'hulhup-32.apk' ? 'hulhup.apk' : base);
  const got = req.headers.get('x-hulhup-key') || '';
  let diff = got.length ^ KEY.length; for (let i = 0; i < KEY.length; i++) diff |= (got.charCodeAt(i) || 0) ^ KEY.charCodeAt(i);
  const ok = diff === 0 && KEY.length > 8 && !KEY.startsWith('__');
  const h = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!ok || (f !== 'hulhup.apk' && f !== 'version.json')) return new Response('Not found', { status: 404, headers: { ...h, 'Content-Type': 'text/plain; charset=utf-8' } });
  await hitung(f);
  return new Response(null, { status: 302, headers: { ...h, Location: `${ORIGIN}/_f/${DIR}/${f}` } });
}

/** Hitungan unduhan/cek versi per hari di Cloudflare D1 (hanya bila berjalan di Workers; gagal = diabaikan). */
async function hitung(f: string) {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const db = (getCloudflareContext().env as any)?.DB;
    if (!db) return;
    await db.prepare('insert into unduhan(hari, berkas, n) values (?, ?, 1) on conflict(hari, berkas) do update set n = n + 1').bind(new Date().toISOString().slice(0, 10), f).run();
  } catch {}
}
