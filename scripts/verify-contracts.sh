#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR/contracts"

echo "==> [verify-contracts] Running Soroban unit & integration tests..."
cargo test -- --nocapture

echo "==> [verify-contracts] Building WASM artifacts (wasm32v1-none)..."
stellar contract build

for NAME in vault_mux pq_controller usdt0_token; do
  ARTIFACT="target/wasm32v1-none/release/${NAME}.wasm"
  if [ ! -f "$ARTIFACT" ]; then
    echo "FAIL: Missing WASM artifact: $ARTIFACT"
    exit 1
  fi
  SIZE=$(wc -c < "$ARTIFACT" | tr -d ' ')
  echo "PASS: $ARTIFACT (${SIZE} bytes)"
done

echo "==> [verify-contracts] All contract checks passed."
