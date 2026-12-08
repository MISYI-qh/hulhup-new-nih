package main

import "testing"

func p(v float64) *float64 { return &v }

func TestBuat(t *testing.T) {
	has := map[string]bool{"text": true}
	if o := buat(Masuk{Now: 1000, UnlockAt: p(2000), Has: has}); o.Err != "bad_unlock" {
		t.Fatal(o)
	}
	o := buat(Masuk{Now: 1000, UnlockAt: p(100000), ExpiresIn: p(120000), Has: has})
	if o.Err != "" || *o.ExpAt != 1000+120000+99000 || len(o.Parts) != 1 {
		t.Fatal(o)
	}
	if o := buat(Masuk{Now: 1000, UnlockAt: p(100000), ExpiresAt: p(120000), Has: has}); o.Err != "expiry_before_unlock" {
		t.Fatal(o)
	}
}

func TestUbahDanGembok(t *testing.T) {
	o := ubah(Masuk{Now: 1000, SetUnlock: true, OldUnlock: 99, OldParts: "text"})
	if o.UnlockAt != 0 || len(o.Parts) != 0 {
		t.Fatal(o)
	}
	if len(terkunci(10, "text", 20)) != 0 || len(terkunci(30, "text,x", 20)) != 1 {
		t.Fatal("gembok salah")
	}
}

func TestSorot(t *testing.T) {
	if o := jalankan(Masuk{Op: "sorot", Liked: true}); o.CekAkses || o.Liked {
		t.Fatal(o)
	}
}
