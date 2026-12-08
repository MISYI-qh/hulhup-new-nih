#!/bin/sh
# Bangun ulang lib/waktu.wasm setelah mengubah berkas .go. Perlu Go 1.24+.
set -e
cd "$(dirname "$0")"
go vet ./...
go test ./...
GOOS=wasip1 GOARCH=wasm go build -trimpath -ldflags="-s -w" -buildmode=c-shared -o ../lib/waktu.wasm .
