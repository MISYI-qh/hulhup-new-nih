# Hulhup (hulhup.my.id)
Aplikasi sosial audio singkat dan teks.

## Struktur
- `web/` — situs Next.js (PWA) di hulhup.my.id.
- `android-native/` — aplikasi Android (Kotlin, Jetpack Compose).
- `backend/api/` — API Node (Vercel, `hulhup-api`) dengan Postgres Neon.
- `backend/auth-rs/` — layanan autentikasi Rust (Vercel, `hulhup-auth`): masuk, daftar (kode email), lupa/reset sandi, ganti sandi. Hanya bisa dipanggil API Node lewat header rahasia bersama.

## Autentikasi
Kata sandi di-hash scrypt dan semua pekerjaan beratnya ada di Rust. Pembatasan laju disimpan di tabel `rate_hits`. Pengiriman email lewat Resend dari API Node.
Masih di Node: validasi sesi tiap permintaan, daftar perangkat/keluar, dan masuk Google.

## Filter
Semua aturan filter (Acak, Hups, profil, cari, sematan, audiens, akses ddouq) ditulis di Rust: `backend/api/filter-rs/src/lib.rs` (streak di `src/streak.rs`), dipakai API sebagai WebAssembly (`lib/filter.wasm`). Setelah mengubahnya jalankan `backend/api/filter-rs/build.sh` dan commit `filter.wasm` yang baru.

Database utama Postgres (Neon). Redis (Upstash) opsional sebagai database cepat untuk batas laju: isi `KV_REST_API_URL` dan `KV_REST_API_TOKEN`; tanpa itu tetap memakai Postgres.

Aturan sorot, jadwal tayang, gembok waktu, jadwal hapus, batas voting, dan lama sematan, serta hitungan dilihat/diputar/sorot/komentar/voting ditulis di Go: `backend/api/waktu-go/`, dipakai API sebagai WebAssembly (`lib/waktu.wasm`). Setelah mengubahnya jalankan `backend/api/waktu-go/build.sh` dan commit `waktu.wasm` yang baru.

## Enkripsi berkas
Bila env `HULHUP_KUNCI` (96 byte acak, base64) diisi di `hulhup-api`, berkas baru milik post tertutup (audiens bukan publik, pilih akun, atau digembok, termasuk komentarnya) disimpan terenkripsi; post publik disimpan biasa (X25519 + ML-KEM-768 + XChaCha20-Poly1305, `filter-rs/src/kunci.rs`). Berkas lama tetap terbaca. **Cadangkan kunci ini; jika hilang atau diganti, berkas terenkripsi tidak bisa dibuka.** Teks pendek di database belum dienkripsi.

## Uji
- API: `cd backend/api && PGLITE=1 node --test test/api.test.js`
- Rust: `cd backend/auth-rs && cargo test --lib`
- Web: `cd web && npx tsc --noEmit`

## Rilis
Berjalan lewat GitHub Actions di repo deploy (`deploy-web`, `deploy-auth`, `smoke-auth`). APK dibangun hanya di CI.
