package main

import "testing"

func TestHitung(t *testing.T) {
	if putarDihitung(true, 1) || putarDihitung(false, 0) || !putarDihitung(false, 1) {
		t.Fatal("aturan putar salah")
	}
	o := pilih(Masuk{Now: 10, MaxPick: 2, Options: []float64{3, 3, -1, 1.5, 4}})
	if o.Err != "" || len(o.IDs) != 2 {
		t.Fatal(o)
	}
	if pilih(Masuk{Now: 10, EndsAt: 5}).Err != "poll_ended" || pilih(Masuk{MaxPick: 1, Options: []float64{1, 2}}).Err != "poll_max" {
		t.Fatal("batas voting salah")
	}
}
