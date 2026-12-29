// Aturan offline: dari semua data tersimpan, hanya post yang DISIMPAN akun ini yang boleh ada.
const isPost = (o: any) => !!o && typeof o === 'object' && typeof o.id === 'number' && typeof o.owner === 'string' && 'in_hups' in o;

/** Buang post yang tidak disimpan dari jawaban server (di kedalaman berapa pun). */
export function strip(j: any, keep: (o: any) => boolean): any {
  if (Array.isArray(j)) return j.filter((x) => !isPost(x) || keep(x)).map((x) => strip(x, keep));
  if (!j || typeof j !== 'object') return j;
  const o: any = {};
  for (const [k, v] of Object.entries(j)) o[k] = isPost(v) && !keep(v) ? null : strip(v, keep);
  // notifikasi: cuplikan teks post yang tidak disimpan ikut dibuang
  if (typeof o.audio === 'number' && 'descr' in o && !keep({ id: o.audio })) o.descr = '';
  if (typeof o.desc === 'string' && typeof o.audio === 'number' && !keep({ id: o.audio })) o.desc = '';
  return o;
}

/** Data untuk path ini saat offline: hasil saringan cache, atau daftar simpanan. undefined = tidak tersedia. */
export function gate(path: string, cached: any, saved: any[], jeyp: Record<string, { pin: boolean }>): any {
  const ids = new Set(saved.map((p) => p.id));
  const keep = (o: any) => ids.has(o.id);
  const one = /^\/posts\/(\d+)(\/[a-z]+)?/.exec(path);
  if (one) {
    const id = Number(one[1]); if (!ids.has(id)) return undefined;
    if (cached !== undefined) return strip(cached, keep);
    const p = saved.find((x) => x.id === id);
    return one[2] === '/comments' ? { items: [] } : one[2] ? { text: p.text ?? p.desc } : { post: p, text: p.text ?? p.desc };
  }
  if (path.startsWith('/hups')) return { items: saved.filter((p) => p.in_hups), pins: [], next: 0 };
  if (path === '/me/saved') return { audios: saved };
  if (cached === undefined) return undefined;
  const j = strip(cached, keep);
  // profil: tambahkan post tersimpan milik akun itu yang belum ada di salinan
  const u = /^\/users\/([a-z0-9_]+)$/.exec(path)?.[1];
  if (u && Array.isArray(j?.audios)) { const have = new Set(j.audios.map((p: any) => p.id)); j.audios = [...j.audios, ...saved.filter((p) => p.owner === u && !have.has(p.id))].sort((a, b) => b.id - a.id); }
  // Jeyp: offline hanya yang disimpan
  if (/^\/jeyp(\?|$)/.test(path) && Array.isArray(j?.items)) j.items = j.items.filter((x: any) => jeyp[x.id]?.pin);
  return j;
}
