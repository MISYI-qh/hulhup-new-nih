//go:build wasip1

package main

import (
	"encoding/json"
	"unsafe"
)

// Penyangga disimpan di variabel global supaya tidak diambil pengumpul sampah.
var masuk, keluar []byte

//go:wasmexport alloc
func alloc(n int32) int32 {
	masuk = make([]byte, n+1)
	return int32(uintptr(unsafe.Pointer(&masuk[0])))
}

//go:wasmexport call
func call(n int32) int64 {
	var m Masuk
	o := galat("bad_request")
	if json.Unmarshal(masuk[:n], &m) == nil {
		o = jalankan(m)
	}
	keluar, _ = json.Marshal(o)
	return int64(uintptr(unsafe.Pointer(&keluar[0])))<<32 | int64(len(keluar))
}
