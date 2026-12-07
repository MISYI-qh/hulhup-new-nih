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

## Uji
- API: `cd backend/api && PGLITE=1 node --test test/api.test.js`
- Rust: `cd backend/auth-rs && cargo test --lib`
- Web: `cd web && npx tsc --noEmit`

## Rilis
Berjalan lewat GitHub Actions di repo deploy (`deploy-web`, `deploy-auth`, `smoke-auth`). APK dibangun hanya di CI.
