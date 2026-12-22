# Desain final Pesan (dari pemilik) — web & Android HARUS identik

Jangan ubah UI/UX/ikon; ini desain final. Protokol & API: docs/chat-e2e.md.

## Navigasi
- Tab ke-4 "Pesan" DI ANTARA Hups dan Jeyp pada pil navigasi bawah beranda. Urutan tampil: Acak, Hups, Pesan, Jeyp. Id mode Pesan = 4 (id lama tidak berubah). URL/route `/chat`, `/chat/<user>`, `/chat/<user>/settings` (Android), `/settings/blocked`.
- Empat tab: tab AKTIF melebar (bobot ≈2.3 vs 1, ikon + nama, latar ink teks bg), tab lain ikon saja (aria-label), transisi halus.
- Ikon Pesan = gelembung percakapan dengan tiga titik di dalam (garis bersih), BERBEDA dari ikon kirim/pesawat kertas milik "Terkirim". "Terkirim" (menu samping, anonim, hanya pengirim) JANGAN diubah.
- Tamu → /login. Perlu internet. Lencana angka belum dibaca (`unread_chat` dari GET /me) pada ikon Pesan.

## Aktivasi (E2EE)
- Pertama kali membuka Pesan (GET /chat/key → has:false): layar "Aktifkan Pesan": penjelasan singkat (pesan terenkripsi end-to-end, server hanya menyimpan data terenkripsi, bisa dibuka di HP/web lain), kolom "Kata sandi chat" + konfirmasi (min 8 karakter, beda dari kata sandi login), peringatan "Kalau lupa, riwayat tidak bisa dipulihkan". Buat kunci, bungkus, PUT /chat/key.
- Perangkat baru (has:true tapi tidak ada kunci lokal): layar "Buka kunci Pesan": kolom kata sandi chat, tombol Buka; "Lupa kata sandi?" → konfirmasi tegas → POST /chat/key/reset (salinan lama milik sendiri dihapus).
- Pengaturan akun: baris "Ganti kata sandi chat" (buka dengan yang lama, bungkus ulang, POST /chat/key/change).
- Lawan belum mengaktifkan Pesan (404 no_key): bar abu "{nama} belum mengaktifkan Pesan".

## Daftar chat
Kolom "Cari pesan..." (cari nama + pratinjau yang sudah didekripsi, lokal). Baris: avatar bulat ~52 + titik hijau online, nama tebal, pratinjau satu baris dengan centang di depan bila pesan terakhir milikku (✓ abu = terkirim/belum sampai, ✓✓ abu = sampai belum dibaca atau lawan mematikan laporan dibaca, ✓✓ hitam = dibaca; tanpa centang untuk pesan lawan), waktu kanan atas, lencana angka ungu bulat (warna merek) bila belum dibaca; baris belum dibaca bertinta tebal + latar ungu muda. Pratinjau menurut jenis: teks; "📷 Foto"; "🎵 Audio"; "🎤 Pesan suara 0:07"; "Pesan ini telah dihapus"; "Pesan ini digembok"; "Pesan sekali liat"; chat yang baru dibersihkan: "Belum ada pesan". Chat yang di-hide tidak muncul. Tekan lama satu baris → lingkaran pilih di kiri semua baris, boleh banyak; bar atas "N dipilih" + batal + hapus (merah) → konfirmasi → POST /chats/:u/hide tiap yang dipilih. FAB "pesan baru" → pemilih akun (cari pengguna dengan endpoint pencarian halaman Search). Poll 12 dtk saat tab terlihat.

## Layar chat
Header: kembali, avatar, nama tebal, "Online" hijau bila online; kanan: tombol Telepon & VC (ikon + label kecil) hanya bila `CALLS_ENABLED` (konstanta false sampai tahap 2), lalu titik tiga → popup: 1. Pengaturan 2. Hapus (masuk mode pilih pesan).
Pemisah tanggal di tengah ("Hari ini 21.47"). Gelembung: milikku kanan hitam (ink/bg), membulat besar, sudut ekor kecil; lawan kiri abu muda; waktu kecil di bawah (milikku + centang). Dihapus untuk semua: gelembung abu + ikon tempat sampah + "Pesan ini telah dihapus" miring + "Terhapus jam 21.48". Digembok (lawan): gelembung abu + ikon gembok bulat + "Pesan ini digembok" + chip jam "Digembok sampai 23.00". Ber-ttl: chip "Akan terhapus dalam 2 jam 14 menit" (mundur hidup). Emoji-saja besar tanpa gelembung. Foto membulat tanpa gelembung (ketuk → penuh). Audio/voice: pil hitam, tombol putar, gelombang batang, durasi "0:07". Reaksi: bulatan putih kecil berisi emoji di pojok bawah gelembung. Balasan: kutipan kecil dalam gelembung. TIDAK ADA edit pesan.
Kolom ketik: tombol "+" bulat abu kiri, input membulat "Apa yang mau kamu bagikan", mikrofon saat kosong (ketuk = rekam voice note, UI timer + batal/kirim), tombol kirim bulat ungu saat ada teks. Menu "+": Foto Kamera Langsung, Foto dari Galeri, Audio dari Perangkat, Hapus Pesan Otomatis, Gembok Pesan Otomatis, Jadwalkan Pesan, Pesan Sekali Liat (ikon garis kiri). Tiga yang "Otomatis/Jadwalkan" meminta WAKTU CUSTOM (tanggal + jam, pintasan 1 jam/8 jam/24 jam); hasilnya chip di atas kolom ketik dengan tombol batal, berlaku untuk pesan berikutnya. "Sekali Liat" = chip sakelar untuk foto/audio/voice berikutnya.
Sekali liat: pengirim melihat "Foto · sekali liat" + status terbuka; penerima kartu "Pesan sekali liat — ketuk untuk membuka". Android: buka layar penuh dengan FLAG_SECURE (blok screenshot) lalu media hilang setelah ditutup. Web: tidak bisa blok screenshot → kartu menampilkan "Buka di aplikasi Hulhup", TIDAK memanggil /open.
Terjadwal milik sendiri: bagian "Terjadwal" di atas daftar pesan (dari `pending`) + jam tayang + tombol batal.
Pilih pesan untuk dihapus: tekan lama gelembung (atau Hapus di titik tiga) → lingkaran pilih di samping SEMUA pesan, banyak sekaligus; bar "N dipilih" + batal + hapus; dialog "Hapus untuk saya" dan (bila semua milikku) "Hapus untuk semua". Ketuk gelembung: Balas, Reaksi (❤️😂👍😮😢🙏), Salin.
Bar bawah khusus: `can_send` false & bukan blocked_by_me → abu "Kamu tidak bisa mengirim pesan ke akun ini" (jangan bilang diblokir); blocked_by_me → "Kamu memblokir akun ini" + Buka blokir.

## Pengaturan chat
Header avatar + "Pengaturan Chat" + nama. "Hapus Otomatis Chat": baris "Custom — Pilih tanggal dan jam sendiri" (durasi custom → settings {ttl}) dan "Mati" (radio ungu). "Laporan Dibaca": sakelar "Tampilkan tanda sudah dibaca pada pesan" (settings {receipts}). Baris merah "Blokir {nama}" + panah (konfirmasi; bila sudah → "Buka blokir"). "Hapus Chat Ini" (merah, /hide lalu kembali ke daftar). "Bersihkan Chat Ini" (/clear). Plus "Kode keamanan" (dialog, spec §1).

## Lain
Tombol "Pesan" di profil orang lain (dekat Ikuti; tidak di profil sendiri; tamu → login). Halaman "Akun yang diblokir" (GET /me/blocks, Buka blokir) + barisnya di Pengaturan. Pesan yang tak bisa didekripsi: abu "Pesan ini tidak bisa dibuka di perangkat ini". Pesan ber-expires disembunyikan klien saat lewat waktu. `react` bukan gelembung. Polling: ?after= tiap 3 dtk saat layar aktif; ping 30 dtk; POST /read saat pesan lawan terlihat; kirim optimistis (mengirim / gagal+coba lagi).
