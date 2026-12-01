// Perayap tautan Hulhup: memeriksa tiap tautan di post (maks 1x per 3 minggu per tautan) lalu menyimpan ringkasannya, agar ddouq bisa menjawab tanpa membuka ulang.
import { one, many, q } from './db.js';
import { openUrl } from './phtools.js';

export const RECHECK = 21 * 86400e3;
const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
const SKIP = /(^|\.)hulhup\.my\.id$/i;

export const linksIn = (media, text) => {
  const set = new Set();
  for (const m of Array.isArray(media) ? media : []) if (typeof m === 'string' && /^https?:\/\//i.test(m)) set.add(m.slice(0, 2048));
  for (const m of String(text || '').match(URL_RE) ?? []) set.add(m.replace(/[.,;!?]+$/, '').slice(0, 2048));
  return [...set].filter((u) => { try { return !SKIP.test(new URL(u).hostname); } catch { return false; } });
};

/** Periksa satu tautan dan simpan hasilnya. */
export async function checkLink(url) {
  const r = await openUrl(url);
  const ok = !r.error;
  await q(`insert into link_index(url, ok, title, descr, body, note, checked, fails) values ($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict (url) do update set ok=$2, title=$3, descr=$4, body=$5, note=$6, checked=$7, fails=case when $2 then 0 else link_index.fails + 1 end`,
    [url, ok, String(r.judul || '').slice(0, 200), String(r.deskripsi || '').slice(0, 400), String(r.isi || '').slice(0, 1800), String(r.error || r.catatan || (r.jenis ? 'media ' + r.jenis : '')).slice(0, 120), Date.now(), ok ? 0 : 1]);
  return ok;
}

/** Satu putaran perayap (dipanggil cron harian): hanya tautan yang belum pernah atau sudah >3 minggu diperiksa, dalam batas waktu. */
export async function crawlLinks({ budgetMs = 45000, max = 40 } = {}) {
  const t0 = Date.now(), cut = Date.now() - RECHECK;
  const rows = await many(`select media, descr from audios where not hidden and not pending and (jsonb_array_length(coalesce(media,'[]'::jsonb)) > 0 or descr ~* 'https?://') order by id desc limit 600`);
  const all = new Set(); for (const r of rows) for (const u of linksIn(r.media, r.descr)) all.add(u);
  const have = new Map((await many('select url, checked from link_index where url = any($1::text[])', [[...all]])).map((x) => [x.url, Number(x.checked)]));
  const due = [...all].filter((u) => !have.has(u) || have.get(u) < cut).slice(0, max);
  let done = 0, bad = 0;
  for (let i = 0; i < due.length && Date.now() - t0 < budgetMs; i += 3) {
    const rs = await Promise.all(due.slice(i, i + 3).map((u) => checkLink(u).catch(() => false)));
    for (const ok of rs) { done++; if (!ok) bad++; }
  }
  return { found: all.size, due: due.length, checked: done, failed: bad };
}

/** Ringkasan tautan sebuah post untuk ddouq (dari indeks; tidak membuka jaringan). */
export async function linkNotes(media, text) {
  const us = linksIn(media, text).slice(0, 4); if (!us.length) return '';
  const rows = await many('select url, ok, title, descr, note, checked from link_index where url = any($1::text[])', [us]);
  const by = new Map(rows.map((r) => [r.url, r]));
  return us.map((u) => {
    const r = by.get(u); const d = r ? new Date(Number(r.checked)).toISOString().slice(0, 10) : '';
    if (!r) return `[tautan ${u}: belum diperiksa perayap, pakai open_url bila perlu]`;
    return r.ok ? `[tautan ${u}: "${r.title || '-'}" — ${r.descr || 'tanpa deskripsi'} (diperiksa ${d})]` : `[tautan ${u}: tidak bisa dibuka saat diperiksa ${d} (${r.note})]`;
  }).join(' ');
}
