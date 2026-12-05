/** Impor dinamis dengan satu kali coba ulang diam-diam (mis. chunk gagal diunduh sesaat). Gagal lagi: lempar error agar ErrorBoundary menampilkan tombol di tempat. */
export async function retryImport<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) { await new Promise((r) => setTimeout(r, 500)); try { return await f(); } catch (e2) { console.error('[Hulhup] impor modul gagal dua kali:', e2); throw e2; } }
}
