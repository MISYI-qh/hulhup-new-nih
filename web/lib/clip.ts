/** Potongan yang diputar (ms) per URL berkas. Berkas aslinya utuh; pemutar hanya memutar rentang ini. */
export type Range = [number, number];
const m = new Map<string, Range>();
export function setClip(url: string, from: unknown, to: unknown) {
  if (typeof from === 'number' && typeof to === 'number' && to > from) m.set(url, [from, to]); else m.delete(url);
}
export const getClip = (url: string): Range | undefined => m.get(url);
