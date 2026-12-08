#!/bin/sh
# Bangun ulang lib/filter.wasm setelah mengubah src/. Perlu: rustup target add wasm32-unknown-unknown
set -e
cd "$(dirname "$0")"
cargo test --release
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/hulhup_filter.wasm ../lib/filter.wasm
