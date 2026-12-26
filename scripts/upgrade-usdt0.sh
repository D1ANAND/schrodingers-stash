#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  case "$line" in
    ''|'#'*) continue ;;
  esac
  export "${line%%=*}"="${line#*=}"
done < "$ROOT_DIR/.env"

echo "==> [upgrade-usdt0] Deploying SEP-41 USDT0 (with Transfer event)..."
USDT0_ID=$(stellar contract deploy \
  --wasm contracts/target/wasm32v1-none/release/usdt0_token.wasm \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" | tr -d '\r\n')
echo "    USDT0_CONTRACT_ID=$USDT0_ID"

echo "==> [upgrade-usdt0] Initializing USDT0 (7 decimals)..."
stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- initialize \
  --admin "$DEPLOYER_PUBLIC_KEY" \
  --decimals 7 \
  --name "Tether USD0" \
  --symbol "USDT0" >/dev/null

echo "==> [upgrade-usdt0] Minting 10,000 USDT0 to client & facilitator..."
stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- mint \
  --to "$CLIENT_PUBLIC_KEY" \
  --amount 100000000000 >/dev/null
stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- mint \
  --to "$FACILITATOR_PUBLIC_KEY" \
  --amount 100000000000 >/dev/null

echo "==> [upgrade-usdt0] Allowlisting new USDT0 in vault_mux ($VAULT_MUX_CONTRACT_ID)..."
stellar contract invoke \
  --id "$VAULT_MUX_CONTRACT_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- add_allowed_asset \
  --asset "$USDT0_ID" >/dev/null

node "$ROOT_DIR/scripts/update-env.mjs" "USDT0_CONTRACT_ID=$USDT0_ID"
echo "==> [upgrade-usdt0] Complete!"
