// Package main: aturan sorot, jadwal tayang, gembok waktu, jadwal hapus, dan sematan HULHUP.
// Dipakai API sebagai WebAssembly (lib/waktu.wasm). Query database tetap dijalankan di Node.
package main

import (
	"math"
	"slices"
	"strings"
)

const (
	menit    = 60000.0
	maksTgl  = 8.64e15
	maksSela = 8.6e15
)

var bagian = []string{"text", "audio", "media", "poll"}

// Masuk adalah satu permintaan dari Node. Angka nil berarti tidak diisi; -1 berarti isinya bukan angka.
type Masuk struct {
	Op        string          `json:"op"`
	Now       float64         `json:"now"`
	ExpiresAt *float64        `json:"expires_at"`
	ExpiresIn *float64        `json:"expires_in"`
	UnlockAt  *float64        `json:"unlock_at"`
	PublishIn *float64        `json:"publish_in"`
	SetExp    bool            `json:"set_exp"`
	SetUnlock bool            `json:"set_unlock"`
	OldExp    *float64        `json:"old_exp"`
	OldUnlock float64         `json:"old_unlock"`
	OldDone   bool            `json:"old_done"`
	OldParts  string          `json:"old_parts"`
	Want      *[]string       `json:"want"`
	Has       map[string]bool `json:"has"`
	SchedAt   float64         `json:"sched_at"`
	Minutes   *float64        `json:"minutes"`
	Liked     bool            `json:"liked"`
	Bgm       bool            `json:"bgm"`
	NAudio    float64         `json:"n_audio"`
	EndsAt    float64         `json:"ends_at"`
	MaxPick   float64         `json:"max_pick"`
	Options   []float64       `json:"options"`
}

// Keluar adalah jawabannya. Err berisi kode galat API.
type Keluar struct {
	Err      string            `json:"err,omitempty"`
	ExpAt    *float64          `json:"exp_at"`
	UnlockAt float64           `json:"unlock_at"`
	Parts    []string          `json:"parts"`
	Done     bool              `json:"done"`
	Wait     float64           `json:"wait"`
	Delta    float64           `json:"delta"`
	Until    float64           `json:"until"`
	Liked    bool              `json:"liked"`
	CekAkses bool              `json:"cek_akses"`
	SQL      map[string]string `json:"sql,omitempty"`
	IDs      []float64         `json:"ids"`
	Dihitung bool              `json:"dihitung"`
}

func galat(kode string) Keluar { return Keluar{Err: kode} }

// lama: masa dari sekarang, minimal 1 menit. nil = tanpa batas.
func lama(v *float64, now float64) (*float64, bool) {
	if v == nil {
		return nil, true
	}
	if *v <= 0 {
		return nil, false
	}
	t := now + math.Min(math.Max(*v, menit), maksSela-now)
	return &t, true
}

func saring(parts []string, has map[string]bool) []string {
	out := []string{}
	for _, k := range bagian {
		if slices.Contains(parts, k) && (has == nil || has[k]) {
			out = append(out, k)
		}
	}
	return out
}

func pisah(s string) []string {
	return slices.DeleteFunc(strings.Split(s, ","), func(x string) bool { return x == "" })
}

// terkunci: bagian post yang masih digembok.
func terkunci(unlockAt float64, parts string, now float64) []string {
	if unlockAt == 0 || unlockAt <= now {
		return []string{}
	}
	out := []string{}
	for _, p := range pisah(parts) {
		if slices.Contains(bagian, p) {
			out = append(out, p)
		}
	}
	return out
}

func mau(w *[]string) []string {
	if w == nil {
		return bagian
	}
	return *w
}

// buat: jadwal gembok & hapus untuk post baru.
func buat(m Masuk) Keluar {
	o := Keluar{Parts: []string{}}
	if m.UnlockAt != nil {
		o.UnlockAt = *m.UnlockAt
		if o.UnlockAt < m.Now+30000 || o.UnlockAt > maksTgl {
			return galat("bad_unlock")
		}
	} else if m.PublishIn != nil { // klien lama: jadwal tayang = semua digembok
		if *m.PublishIn < menit || *m.PublishIn > 31536000000 {
			return galat("bad_request")
		}
		o.UnlockAt = m.Now + *m.PublishIn
	}
	if o.UnlockAt != 0 {
		o.Wait = o.UnlockAt - m.Now
		o.Parts = saring(mau(m.Want), m.Has)
		if len(o.Parts) == 0 {
			return galat("need_lock_part")
		}
	}
	if m.ExpiresAt != nil {
		if *m.ExpiresAt < m.Now+menit || *m.ExpiresAt > maksTgl {
			return galat("bad_expiry")
		}
		o.ExpAt = m.ExpiresAt
	} else {
		e, ok := lama(m.ExpiresIn, m.Now)
		if !ok {
			return galat("bad_request")
		}
		if e != nil {
			t := *e + o.Wait
			o.ExpAt = &t
		}
	}
	if o.ExpAt != nil && o.UnlockAt != 0 && *o.ExpAt < o.UnlockAt+menit {
		return galat("expiry_before_unlock")
	}
	return o
}

// ubah: jadwal gembok & hapus saat post diedit.
func ubah(m Masuk) Keluar {
	o := Keluar{ExpAt: m.OldExp, UnlockAt: m.OldUnlock, Done: m.OldDone, Parts: pisah(m.OldParts)}
	if m.SetExp {
		o.ExpAt = m.ExpiresAt
		if o.ExpAt != nil && (*o.ExpAt < m.Now+menit || *o.ExpAt > maksTgl) {
			return galat("bad_expiry")
		}
	}
	dulu := m.OldUnlock != 0 && !m.OldDone && m.OldParts != ""
	if m.SetUnlock {
		if m.UnlockAt == nil {
			o.UnlockAt, o.Parts, o.Done = 0, []string{}, false
		} else {
			o.UnlockAt = *m.UnlockAt
			if o.UnlockAt < m.Now+30000 || o.UnlockAt > maksTgl {
				return galat("bad_unlock")
			}
			o.Parts, o.Done = saring(mau(m.Want), m.Has), false
			if len(o.Parts) == 0 {
				return galat("need_lock_part")
			}
		}
	} else if dulu && m.Want != nil {
		o.Parts = saring(*m.Want, nil)
		if len(o.Parts) == 0 {
			return galat("need_lock_part")
		}
	}
	if o.ExpAt != nil && *o.ExpAt != 0 && o.UnlockAt != 0 && !o.Done && *o.ExpAt < o.UnlockAt+menit {
		return galat("expiry_before_unlock")
	}
	return o
}

// sapuSQL: syarat post yang perlu diperingatkan, tayang, dibuka, dan dihapus. $1 = waktu sekarang.
func sapuSQL() map[string]string {
	return map[string]string{
		"peringatan": "expires_at is not null and not exp_warned and expires_at > $1 and expires_at - $1 <= least(3600000, greatest(30000, (expires_at - created) / 5))",
		"tayang":     "a.pending and a.sched_at is not null and a.sched_at <= $1 and (a.n_audio=0 or (case when a.store is not null then 1 else 0 end) + (select count(*) from post_audios x where x.post_id=a.id) >= a.n_audio)",
		"buka":       "not unlock_done and not pending and unlock_at is not null and unlock_at <= $1",
		"mati":       "expires_at is not null and expires_at <= $1",
		"terjadwal":  "a.owner=$1 and ((a.pending and a.sched_at is not null) or a.unlock_at > $2)",
	}
}

func jalankan(m Masuk) Keluar {
	switch m.Op {
	case "buat":
		return buat(m)
	case "ubah":
		return ubah(m)
	case "terkunci":
		return Keluar{Parts: terkunci(m.OldUnlock, m.OldParts, m.Now)}
	case "lama":
		e, ok := lama(m.ExpiresIn, m.Now)
		if !ok {
			return galat("bad_request")
		}
		return Keluar{ExpAt: e}
	case "tayang_sekarang":
		return Keluar{Delta: math.Max(0, m.SchedAt-m.Now), Until: m.Now - 1}
	case "sapu":
		return Keluar{SQL: sapuSQL()}
	case "sematan":
		if m.Minutes == nil || *m.Minutes <= 0 {
			return galat("bad_request")
		}
		return Keluar{Until: m.Now + math.Min(*m.Minutes, 525600*5)*menit}
	case "hitung":
		return Keluar{SQL: hitungSQL()}
	case "putar":
		return Keluar{Dihitung: putarDihitung(m.Bgm, m.NAudio)}
	case "pilih":
		return pilih(m)
	case "sorot": // mencabut selalu boleh; menyorot baru harus bisa membuka post
		return Keluar{Liked: !m.Liked, CekAkses: !m.Liked}
	}
	return galat("bad_request")
}

func main() {}
