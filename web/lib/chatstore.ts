'use client';
// Riwayat chat di perangkat. Server hanya mencadangkan 5 pesan terakhir, jadi salinan di sini yang lengkap.
// Yang disimpan tetap terenkripsi (envelope + ciphertext media); tanpa kunci tidak bisa dibaca.
export type Raw = { id: number; vis: number; env?: string; gone?: boolean; expires?: number; once?: boolean; mine?: boolean; media?: string; lock_until?: number; opened?: boolean; ak?: boolean; [k: string]: any };

let dbp: Promise<IDBDatabase> | null = null;
function db() {
  return (dbp ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('hulhup_chat', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('msgs'); r.result.createObjectStore('media'); };
    r.onsuccess = () => { navigator.storage?.persist?.().catch(() => {}); ok(r.result); }; r.onerror = () => { dbp = null; no(r.error); };
  }));
}
async function run<T>(store: 'msgs' | 'media', mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const d = await db();
  return new Promise<T>((ok, no) => { const tx = d.transaction(store, mode); const q = f(tx.objectStore(store)); tx.oncomplete = () => ok((q ? (q as IDBRequest).result : undefined) as T); tx.onerror = tx.onabort = () => no(tx.error); });
}
const range = (me: string, peer: string) => IDBKeyRange.bound([me, peer, 0], [me, peer, Number.MAX_SAFE_INTEGER]);
const dead = (x: Raw) => !x.gone && !!x.expires && x.expires <= Date.now();

export async function history(me: string, peer: string): Promise<Raw[]> {
  const all = await run<Raw[]>('msgs', 'readonly', (s) => s.getAll(range(me, peer)));
  const old = all.filter(dead); if (old.length) forget(me, peer, old.map((x) => x.id)).catch(() => {});
  return all.filter((x) => !dead(x)).sort((a, b) => a.vis - b.vis || a.id - b.id);
}
/** Gabungkan pesan dari server; mengembalikan salinan yang kini tersimpan. */
export async function remember(me: string, peer: string, items: any[]): Promise<Raw[]> {
  if (!items.length) return [];
  const had = new Map((await run<Raw[]>('msgs', 'readonly', (s) => s.getAll(range(me, peer)))).map((x) => [x.id, x]));
  const out = items.map((j) => {
    const id = Number(j.id), o = had.get(id), x: Raw = { ...j, id, vis: Number(j.vis) || Number(j.created) || 0, ak: o?.ak };
    if (x.gone) { delete x.env; if (o?.media) run('media', 'readwrite', (s) => s.delete([me, `${o.media}`])).catch(() => {}); } else if (!x.env && o?.env) x.env = o.env;
    return x;
  });
  await run('msgs', 'readwrite', (s) => { for (const x of out) s.put(x, [me, peer, x.id]); });
  return out;
}
export async function markAcked(me: string, peer: string, items: Raw[]) { await run('msgs', 'readwrite', (s) => { for (const x of items) s.put({ ...x, ak: true }, [me, peer, x.id]); }); }
export async function forget(me: string, peer: string, ids: number[]) {
  const all = await run<Raw[]>('msgs', 'readonly', (s) => s.getAll(range(me, peer)));
  const media = all.filter((x) => ids.includes(x.id) && x.media).map((x) => `${x.media}`);
  await run('msgs', 'readwrite', (s) => { for (const id of ids) s.delete([me, peer, id]); });
  if (media.length) await run('media', 'readwrite', (s) => { for (const m of media) s.delete([me, m]); });
}
export async function forgetPeer(me: string, peer: string) { await forget(me, peer, (await run<Raw[]>('msgs', 'readonly', (s) => s.getAll(range(me, peer)))).map((x) => x.id)); }
export async function forgetAll(me: string) {
  await run('msgs', 'readwrite', (s) => s.delete(IDBKeyRange.bound([me], [me, []])));
  await run('media', 'readwrite', (s) => s.delete(IDBKeyRange.bound([me], [me, []])));
}
export const getMedia = (me: string, id: string) => run<ArrayBuffer | undefined>('media', 'readonly', (s) => s.get([me, id]));
export const putMedia = (me: string, id: string, data: ArrayBuffer) => run<void>('media', 'readwrite', (s) => { s.put(data, [me, id]); });

// Antrean kirim (pesan yang belum sampai ke server). Disimpan di store 'media' dengan kunci [me, 'ob_<cid>'], ikut terhapus oleh forgetAll.
const outRange = (me: string) => IDBKeyRange.bound([me, 'ob_'], [me, 'ob_\uffff']);
export const listOut = <T>(me: string) => run<T[]>('media', 'readonly', (s) => s.getAll(outRange(me)));
export const putOut = (me: string, cid: string, v: unknown) => run<void>('media', 'readwrite', (s) => { s.put(v, [me, `ob_${cid}`]); });
export const delOut = (me: string, cid: string) => run<void>('media', 'readwrite', (s) => { s.delete([me, `ob_${cid}`]); });
export const delMedia = (me: string, id: string) => run<void>('media', 'readwrite', (s) => { s.delete([me, id]); });
