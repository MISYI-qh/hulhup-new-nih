package main

import (
	"math"
	"slices"
)

// hitungSQL: semua angka yang sering berubah (dilihat, diputar, sorot, komentar, voting).
// Tiap akun hanya dihitung sekali (on conflict do nothing) dan angka tidak pernah di bawah nol.
func hitungSQL() map[string]string {
	return map[string]string{
		"catat_view":     "insert into post_views(post_id, user_id) values ($1,$2) on conflict do nothing",
		"tambah_view":    "update audios set views=views+1 where id=$1",
		"catat_play":     "insert into post_plays(post_id, user_id) values ($1,$2) on conflict do nothing",
		"tambah_play":    "update audios set plays=plays+1 where id=$1",
		"tambah_sorot":   "update audios set likes=likes+1 where id=$1",
		"kurang_sorot":   "update audios set likes=greatest(0, likes-1) where id=$1",
		"tambah_sorot_k": "update comments set likes=likes+1 where id=$1",
		"kurang_sorot_k": "update comments set likes=greatest(0, likes-1) where id=$1",
		"komentar":       "update audios set comments=(select count(*) from comments where post_id=$1 and not pending and ph_state='') where id=$1",
		"tambah_suara":   "update poll_opts set votes=votes+1 where id=$1",
		"kurang_suara":   "update poll_opts set votes=greatest(0, votes-1) where id=$1",
	}
}

// putarDihitung: teks saja dan backsound tidak punya hitungan putar.
func putarDihitung(bgm bool, nAudio float64) bool { return !bgm && nAudio > 0 }

// pilih: aturan memilih di voting. Pilihan dibersihkan (bilangan bulat positif, tanpa ganda).
func pilih(m Masuk) Keluar {
	if m.EndsAt > 0 && m.EndsAt <= m.Now {
		return galat("poll_ended")
	}
	ids := []float64{}
	for _, v := range m.Options {
		if v > 0 && v == math.Trunc(v) && !slices.Contains(ids, v) {
			ids = append(ids, v)
		}
	}
	if float64(len(ids)) > m.MaxPick {
		return galat("poll_max")
	}
	return Keluar{IDs: ids}
}
