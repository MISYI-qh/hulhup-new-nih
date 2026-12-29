// Pesan saat permintaan gagal karena jaringan: sesuai yang sedang dilakukan. Sama dengan NetErr di Android.
type M = [RegExp, string, string];
const ACT: M[] = [
  [/^FILE/, 'Media ini belum tersimpan', 'This media is not saved'],
  [/^\w+ \/(login|auth)/, 'Belum bisa masuk', 'Cannot sign in yet'],
  [/^\w+ \/register|^\w+ \/.*otp/, 'Belum bisa daftar', 'Cannot sign up yet'],
  [/\/like\b/, 'Suka belum terkirim', 'Your like was not sent'],
  [/\/save\b/, 'Belum bisa menyimpan atau batal simpan', 'Cannot save or unsave yet'],
  [/\/vote\b/, 'Pilihan voting belum terkirim', 'Your vote was not sent'],
  [/^DELETE .*\/follow|^DELETE \/me\/followers/, 'Belum bisa berhenti mengikuti', 'Cannot unfollow yet'],
  [/\/follow\b/, 'Belum bisa mengikuti', 'Cannot follow yet'],
  [/^(POST|PATCH) .*comments/, 'Komentar belum terkirim', 'Your comment was not sent'],
  [/\/block\b/, 'Blokir belum tersimpan', 'Block was not saved'],
  [/\/reports?\b/, 'Laporan belum terkirim', 'Your report was not sent'],
  [/\/(calls|call)\b/, 'Telepon butuh internet', 'Calls need internet'],
  [/^DELETE/, 'Belum terhapus', 'Not deleted yet'],
  [/^POST \/(posts|audios|jeyp)(\?|$)/, 'Postingan belum terkirim', 'Your post was not sent'],
  [/^GET \/search/, 'Pencarian butuh internet', 'Search needs internet'],
  [/^GET /, 'Halaman ini belum tersimpan di perangkat', 'This page is not saved on this device'],
  [/^(PATCH|PUT) |^POST \/me\//, 'Perubahan belum tersimpan', 'Your change was not saved'],
];
export function netMsg(op: string, offline: boolean, lang: 'id' | 'en'): string {
  const en = lang === 'en';
  const a = ACT.find(([r]) => r.test(op));
  const what = a ? a[en ? 2 : 1] : en ? 'That did not go through' : 'Belum bisa diproses';
  const why = offline ? (en ? 'you are offline' : 'kamu lagi offline') : (en ? 'the connection to Hulhup dropped, try again' : 'koneksi ke Hulhup terputus, coba lagi');
  return `${what}: ${why}.`;
}
