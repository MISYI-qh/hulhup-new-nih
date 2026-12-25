# Hulhup Pesan — protokol E2EE dengan riwayat tersimpan di server (v2)

Satu-satunya sumber kebenaran untuk server (backend/api), web, dan Android. Server TIDAK pernah memegang kunci pribadi maupun isi pesan.

## 1. Kripto (E2EE: server menyimpan riwayat, tapi hanya ciphertext)
Model: SATU kunci identitas per AKUN (bukan per perangkat), supaya login di HP/web lain tetap melihat riwayat. Kunci pribadinya disimpan di server hanya dalam bentuk TERBUNGKUS oleh **kata sandi chat** yang dibuat user dan TIDAK PERNAH dikirim ke server (bukan kata sandi login).
- Kunci akun: ECDH **P-256**. Publik = **raw uncompressed 65 byte** (0x04||X||Y) base64 standar. Pribadi = PKCS8.
- **Pembungkus kunci pribadi**: `wrapKey = PBKDF2-HMAC-SHA256(passphrase UTF-8 (NFKC), salt 16B, iter, 32B)`; `ct = AES-256-GCM(wrapKey, iv 12B, pkcs8, aad=UTF8("hulhup-key-v1"))`. Disimpan sebagai string JSON `{"v":1,"salt":"<b64>","iter":310000,"iv":"<b64>","ct":"<b64 ct+tag>"}`. (Android minSdk 24: implementasikan PBKDF2 manual dengan HmacSHA256, jangan andalkan PBKDF2WithHmacSHA256 yang baru ada di API 26.)
- Setelah dibuka, perangkat menyimpan kunci pribadi lokal (web: CryptoKey non-extractable di IndexedDB; Android: PKCS8 dibungkus AES-GCM milik Android Keystore) agar tidak minta kata sandi tiap kali. Logout menghapus kunci lokal.
- **Envelope** (satu untuk pengirim, satu untuk penerima — dua per pesan):
  1. buat pasangan ephemeral P-256 `E`;
  2. `shared = ECDH(E.private, R.public)` (32 byte, koordinat X);
  3. `key = HKDF-SHA256(ikm=shared, salt=32 byte nol, info=UTF8("hulhup-dm-v1"), L=32)`;
  4. `nonce` 12 byte acak; `ct = AES-256-GCM(key, nonce, plaintext, aad=UTF8("hulhup-dm-v1"))`;
  5. `blob = 0x01 || E.public(65) || nonce(12) || ct`; base64 standar.
- Plaintext = JSON UTF-8:
  - `text`: `{"t":"text","text":"..","reply":{"id":123,"text":"cuplikan<=140","mine":true}|null}`
  - `image`: `{"t":"image","media":"<id>","key":"<b64 32B>","mime":"image/jpeg","w":1080,"h":720,"reply":..}`
  - `audio`: `{"t":"audio","media":"<id>","key":"..","mime":"audio/mpeg","name":"lagu.mp3","secs":187,"reply":..}`
  - `voice`: `{"t":"voice","media":"<id>","key":"..","mime":"audio/mp4","secs":7,"wave":[40 angka 0..31],"reply":..}`
  - `react`: `{"t":"react","target":123,"emoji":"❤️"}` ("" = hapus; satu reaksi per pengirim per pesan, terbaru menang)
- **Berkas media**: kunci acak 32B `K`; isi = `nonce(12) || AES-256-GCM(K, nonce, bytes, aad=UTF8("hulhup-dm-media-v1"))`, diunggah sebagai ciphertext (maks 4 MB). `K` hanya ada di plaintext envelope.
- **Kode keamanan**: SHA-256 atas gabungan urut leksikografis kedua `pub` raw (decode base64), tampilkan 30 hex pertama dikelompokkan 5. Dibandingkan manual.
- Jujur: bukan Signal double-ratchet. Server melihat metadata (siapa, kapan, ukuran, centang, pengaturan). Lupa kata sandi chat = riwayat tak terbaca (bisa reset: kunci baru, salinan lama milik sendiri dihapus; salinan lawan tetap miliknya). Siapa pun yang memegang kata sandi chat + akun bisa membaca; kata sandi lemah bisa ditebak offline dari blob pembungkus, jadi minimal 8 karakter.

## 2. API (semua perlu `Authorization: Bearer`)
### Kunci akun
- `GET /chat/key` → `{has:false}` atau `{has:true,pub,wrapped,ver}` (milik sendiri; `wrapped` hanya untuk pemilik).
- `PUT /chat/key` `{pub,wrapped}` buat pertama kali → `{ok:true,ver:1}`; 409 `exists` bila sudah ada.
- `POST /chat/key/change` `{wrapped}` ganti kata sandi chat (pub tetap) → `{ok:true}`.
- `POST /chat/key/reset` `{pub,wrapped}` kunci baru, `ver`+1; semua salinan pesan milik sendiri dihapus permanen dari server → `{ok:true,ver}`.
- `GET /chat/keys/:username` → `{pub,ver}`; 404 `no_key` bila akun itu belum mengaktifkan Pesan (boleh username sendiri).

### Pesan
- `POST /chats/:user/messages` `{cid, kind, envs:{me:<b64>,peer:<b64>}, kv:{me:<ver>,peer:<ver>}, media?:<id>, once?:bool, lock_until?:ms, at?:ms, ttl?:ms}`
  - `cid` 8–40 karakter unik per pengirim (idempoten).
  - `kind` ∈ text,image,audio,voice,react. `react`: tidak dihitung belum dibaca, tidak untuk once/lock/at.
  - `once` hanya image/audio/voice. `lock_until` & `at` harus masa depan ≤30 hari; `ttl` 10 dtk–30 hari (dihitung dari saat tayang).
  - → `{ok:true,id,created,vis,expires}`.
  - Error: `empty`,`too_long`(env>16KB),`bad_envs`,`stale_keys`(409, berisi `{me:{pub,ver},peer:{pub,ver}}`),`no_key`(penerima belum mengaktifkan Pesan; pengirim sendiri belum punya kunci → `no_key_me`),`blocked_by_me`,`cant_message`(generik),`rate_limited`,`bad_time`,`bad_kind`.
- `GET /chats/:user/messages?since=<ms>|before=<id>` →
  `{peer:{username,name,avatar,verified,online}, blocked_by_me, can_send, settings:{ttl,receipts,peer_receipts}, items:[...], pending:[...], peer_read, peer_delivered, more}`
  - urut (vis,id) lama→baru. Tanpa parameter: 40 terbaru. `before=<id>` memuat 40 yang lebih lama (`more`). `since=<ms>`: semua pesan yang tayang ATAU berubah (dihapus/dibuka) pada waktu ≥ since (klien menggabung per `id`, mengganti yang lama; simpan `now` dari respons sebagai since berikutnya, kurangi 2000 ms sebagai pengaman). Respons memuat `now`.
  - item: `{id,mine,kind,created,vis,env?,gone,gone_at?,once,opened,lock_until?,expires?,media?}`. `env` = salinan MILIKKU; tidak ada bila `gone`, masih `lock_until`, atau `once` lawan yang belum dibuka/sudah habis.
  - `pending` (pengirim): pesan terjadwal belum tayang, dengan `env` salinan pengirim.
  - Memanggil ini menandai pesan lawan **sampai**. `peer_read` dan `peer_delivered` adalah WAKTU (ms) yang dibandingkan dengan `vis` pesan milikku: `vis<=peer_delivered` → sampai (✓✓ abu), `vis<=peer_read` → dibaca (✓✓ hitam). `peer_read` hanya terisi bila lawan menyalakan laporan dibaca (mati = 0, centang tidak pernah hitam).
- `POST /chats/:user/read` `{}`.
- `POST /chats/messages/:id/open` `{}` → `{env}` sekali saja; berikutnya 410 `consumed`; media bisa diunduh sampai 5 menit sesudahnya.
- `POST /chats/messages/delete` `{ids,scope:"me"|"all"}` → `{ok,n}`. **Penghapusan nyata**: `me` = salinanku (envelope) dihapus dari server; baris + media ikut dihapus bila salinan kedua sisi sudah tiada. `all` (hanya pesan milik sendiri) = isi, envelope DUA sisi, dan media dihapus total; tersisa jejak tanpa data (`gone`,`gone_at`) yang tampil "Pesan ini telah dihapus" sampai tiap sisi menghapusnya.
- `DELETE /chats/scheduled/:id` batalkan terjadwal milik sendiri (hapus total).
- `POST /chats/:user/settings` `{ttl?:ms|0, receipts?:bool}` → `{settings}`; `ttl` bersama (dua sisi boleh ubah), berlaku pesan BARU; `receipts` milik pemanggil.
- `POST /chats/:user/clear` salinanku semua pesan dihapus permanen (orangnya tetap di daftar). `POST /chats/:user/hide` sama + hilang dari daftar sampai ada pesan baru.
- Pesan yang kedaluwarsa (ttl) dihapus total dari server (baris + media), juga oleh cron.

### Cadangan 5 pesan terakhir
- Riwayat lengkap disimpan di perangkat (ciphertext: web IndexedDB, Android berkas aplikasi). Server hanya cadangan.
- `POST /chats/:user/saved` `{ids}` (≤200) → `{ok}`: perangkat melapor pesan yang sudah tersimpan beserta medianya.
- Pesan yang lebih lama dari 5 terakhir DAN sudah dilaporkan kedua sisi dibuang envelope + medianya. Yang masih tergembok / sekali liat belum dibuka tidak dibuang. Baris kosongnya tetap, agar "hapus untuk semua" sampai.

### Daftar & status
- `GET /chats` → `{items:[{username,name,avatar,verified,online,unread,blocked,ttl,peer_read,peer_delivered,last:{id,kind,mine,created,vis,gone,once,lock_until?,env?}|null}]}`; `last=null` bila baru dibersihkan; chat yang di-hide tidak ada.
- `POST /chats/ping` `{}` tiap 30 dtk saat layar Pesan terlihat; `online` = terlihat ≤75 dtk lalu.
- `GET /me` & hitungan notifikasi memuat `unread_chat`.
- Media: `POST /chats/media` (badan mentah octet-stream ≤4MB) → `{id}`; `GET /chats/media/:id` → byte (dua peserta saja; hilang bersama pesannya).
- Blokir: `POST|DELETE /users/:u/block`, `GET /me/blocks`.

## 3. Aturan tampilan (final dari desain pemilik)
Lihat desain: daftar chat (cari, lencana belum dibaca, centang di pratinjau), layar chat (Telepon/VC di kanan atas disiapkan untuk tahap 2, menu titik tiga: Pengaturan / Hapus), menu "+" (Foto Kamera Langsung, Foto dari Galeri, Audio dari Perangkat, Hapus Pesan Otomatis, Gembok Pesan Otomatis, Jadwalkan Pesan, Pesan Sekali Liat), mikrofon = voice note, tombol kirim bulat ungu. Pengaturan chat: Hapus Otomatis Chat (Custom / Mati), Laporan Dibaca (sakelar), Blokir X, Hapus Chat Ini, Bersihkan Chat Ini.
Centang: ✓ abu = terkirim ke server, belum sampai ke perangkat lawan; ✓✓ abu = sampai, belum dibaca (atau lawan mematikan laporan dibaca); ✓✓ hitam = dibaca. Menahan lama pesan/obrolan → lingkaran pilih, boleh banyak, lalu hapus. Tidak ada edit pesan.
