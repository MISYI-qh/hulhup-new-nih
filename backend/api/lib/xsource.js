// Tautan X (Twitter) dan Threads. Tautan post tampil sebagai kutipan berlabel; tautan media X (…/photo/1, …/video/1) hanya medianya.
// Data X diambil dari layanan sematan publik yang juga dipakai widget resminya (tanpa kunci API).
const X_HOST = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i;

export function xRef(url) {
  let u; try { u = new URL(url); } catch { return null; }
  if (!X_HOST.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/(?:i\/(?:web\/)?|\w{1,20}\/)status\/(\d{5,25})(?:\/(photo|video)\/([1-4]))?\/?$/);
  return m ? { id: m[1], media: m[2] ? { type: m[2], n: Number(m[3]) } : null } : null;
}
export const xApi = (id) => `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=id&token=${((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')}`;

const https = (v) => (typeof v === 'string' && v.startsWith('https://') ? v : '');
const mp4 = (m) => https((m?.video_info?.variants || []).filter((v) => v.content_type === 'video/mp4').sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0]?.url);

export function xData(j, ref, url) {
  const user = String(j?.user?.screen_name || '').replace(/\W/g, '');
  if (!user) return null;
  const all = j.mediaDetails || [];
  const photos = all.filter((m) => m.type === 'photo').map((m) => https(m.media_url_https)).filter(Boolean);
  const vid = all.find((m) => m.type === 'video' || m.type === 'animated_gif');
  const video = mp4(vid);
  if (ref.media) {
    // /photo/N menunjuk media ke-N di post itu
    const m = ref.media.type === 'video' && vid ? vid : all[ref.media.n - 1] || all[0];
    const v = m && m.type !== 'photo' ? mp4(m) : '';
    if (v) return { kind: 'video', url: v, host: 'x.com' };
    const p = https(m?.media_url_https);
    if (p) return { kind: 'image', url: p, host: 'x.com' };
  }
  const name = String(j.user.name || user).slice(0, 80);
  const text = String(j.text || '').replace(/(\s*https:\/\/t\.co\/\w+)+\s*$/, '').slice(0, 1000);
  return {
    kind: 'page', url, site: 'X', host: 'x.com', icon: '', title: `${name} (@${user})`, desc: text.slice(0, 300),
    image: photos[0] || https(vid?.media_url_https), ...(video ? { video } : {}),
    quote: { source: 'x', name, user, avatar: https(j.user.profile_image_url_https), text, photos },
  };
}

/** Halaman post Threads (dari meta OG) diberi data kutipan; halaman lain dibiarkan. */
export function threadsQuote(meta, url) {
  let u; try { u = new URL(url); } catch { return meta; }
  const m = /(^|\.)threads\.(net|com)$/i.test(u.hostname) && u.pathname.match(/^\/@([\w.]{1,40})\/post\/[\w-]+/);
  if (!m || !meta || !(meta.desc || meta.image)) return meta;
  const name = String(meta.title || '').replace(/\s*\(@[\w.]+\).*$/, '').trim() || m[1];
  return { ...meta, site: 'Threads', quote: { source: 'threads', name: name.slice(0, 80), user: m[1], avatar: '', text: meta.desc || '', photos: meta.image ? [meta.image] : [] } };
}
