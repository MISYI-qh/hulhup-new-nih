# Telepon suara (spesifikasi)

> Perubahan 2026-12-27: VC (video) dihapus, telepon hanya suara. Bagian video di bawah tidak berlaku lagi.
> Tambahan: `POST /calls/:id/ringing` (hanya penerima; layar penelepon berubah "Memanggil" → "Berdering"),
> `GET /calls/history?user=&before=` (50 panggilan selesai terbaru, disimpan 90 hari), kolom `calls.rang`.

UI/UX/ikon: ikuti docs/chat-design.md (bagian panggilan). Jangan ubah desain.

## Arsitektur
- Media: WebRTC peer-to-peer (DTLS-SRTP, terenkripsi ujung ke ujung). Relay TURN Cloudflare hanya meneruskan paket terenkripsi.
- Signaling: lewat API (Vercel), POLLING, tanpa WebSocket. Penerima dibangunkan lewat push FCM prioritas tinggi (data-only, type "call").
- Isi signaling (SDP/ICE) DIENKRIPSI dengan envelope chat yang sama (docs/chat-e2e.md, kunci akun) ke penerima, supaya server tidak bisa membaca atau mengganti sidik jari DTLS. Hanya envelope "peer" (penerima) yang dibutuhkan.
- Hanya dua akun (penelepon & yang ditelepon). Tidak ada tambah orang. Diblokir => tidak bisa menelepon (kode error sama dengan chat: cant_message / blocked_by_me).

## Backend (backend/api/lib/app.js, bagian "calls" baru; tabel di schema.sql, tambahkan saja)
Tabel:
- calls(id TEXT PK, caller, callee, video BOOL, state TEXT[ringing|active|ended], reason TEXT, created BIGINT, answered BIGINT, ended BIGINT)
- call_sig(id BIGSERIAL PK, call, to_user, kind TEXT[offer|answer|ice|end], blob TEXT, created BIGINT)
Rute (semua butuh login):
- GET  /calls/ice            -> {iceServers:[...]} ; panggil Cloudflare TURN: POST https://rtc.live.cloudflare.com/v1/turn/keys/$CF_TURN_KEY_ID/credentials/generate-ice-servers, header Authorization: Bearer $CF_TURN_KEY_TOKEN, body {"ttl":3600}. Bila env kosong: kembalikan STUN publik stun:stun.cloudflare.com:3478 saja + turn:false.
- POST /calls/:user         -> mulai panggilan {video, blob(offer terenkripsi)}; buat baris calls(ringing), simpan sinyal offer untuk callee, kirim push type "call" (data-only, high priority; bawa call id, nama, video). Hanya satu panggilan aktif per akun (sedang sibuk => 409 busy). Rate limit.
- GET  /calls/incoming       -> panggilan ringing untuk saya (untuk polling cadangan) 
- GET  /calls/:id/signals?since=<id> -> sinyal untuk saya (offer/answer/ice/end)
- POST /calls/:id/signal     -> {kind, blob}; answer menandai active
- POST /calls/:id/end        -> {reason: ended|rejected|missed|busy}; sinyal end ke lawan
- Panggilan ringing > 45 detik otomatis missed (di sweep dan saat dibaca). Pesan sistem "Panggilan tak terjawab" TIDAK dibuat di server (tidak ada isi plaintext); cukup push biasa type "missed_call".
- Hapus nyata: baris call_sig dihapus saat end; calls lama (>1 hari) dihapus di chatSweep.
- Tes di backend/api/test/api.test.js (tes baru): mulai, sinyal, tolak, sibuk, blokir, auto-missed, ice tanpa env.

## Klien
Dua isi sinyal (JSON dienkripsi): {t:"offer"|"answer", sdp}, {t:"ice", c:{candidate,sdpMid,sdpMLineIndex}}.
Penelepon: ambil /calls/ice, buat RTCPeerConnection, offer, POST /calls/:user. Polling signals tiap ~700 ms selama panggilan. Penerima: terima push -> layar panggilan masuk -> jawab/tolak. Kode keamanan chat tetap berlaku (kunci akun dari /chats/keys).
Fitur UI (lihat chat-design.md): bisukan, kamera mati, balik kamera, speaker, akhiri, durasi, layar kecil bisa ditukar dan diseret, "Fokus" sembunyikan tombol.
Android tambahan: jendela melayang di luar aplikasi (bisukan/akhiri/buka), notifikasi panggilan masuk tidak bisa digeser (hanya terima/tolak) juga di layar kunci (full-screen intent, USE_FULL_SCREEN_INTENT, foreground service type phoneCall/microphone/camera, izin CAMERA, SYSTEM_ALERT_WINDOW untuk jendela melayang dengan pengantar izin). Pakai org.webrtc dari Maven (mis. io.getstream:stream-webrtc-android) — pastikan versi ada di Maven Central dan kompatibel minSdk 24; jangan menebak nama artifact, periksa lewat WebFetch repo1.maven.org. Aktifkan tombol dengan CALLS_ENABLED=true.
