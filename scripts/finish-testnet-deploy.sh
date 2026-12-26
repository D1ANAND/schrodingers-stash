#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Safely load .env without evaluating spaces/semicolons in network passphrase.
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  case "$line" in
    ''|'#'*) continue ;;
  esac
  key="${line%%=*}"
  val="${line#*=}"
  export "$key=$val"
done < "$ROOT_DIR/.env"

USDT0_ID="${USDT0_CONTRACT_ID:-CCG5Y755A6QBLTN3GIBEV3XHFGXTB6B2ML4I7X4WDWHB2AAOSJ4BC46S}"
PQ_ID="${PQ_CONTROLLER_CONTRACT_ID:-CBQS25P4GFZQLLTFJURMATCIGG7PGQ3VLS65JVZPUEGQCPKFKCWAIMDC}"

echo "==> [finish-deploy] Initializing pq_controller ($PQ_ID) with 1,952-byte ML-DSA-65 pubkey..."
stellar contract invoke \
  --id "$PQ_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- initialize \
  --ml_dsa_public_key "$MLDSA65_PUBLIC_KEY_HEX" \
  --context= >/dev/null || echo "    (pq_controller may already be initialized)"

echo "==> [finish-deploy] Resolving official Testnet SAC IDs for USDC & EURC..."
USDC_SAC=$(stellar contract id asset \
  --asset "USDC:${USDC_ISSUER}" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" | tr -d '\r\n')
EURC_SAC=$(stellar contract id asset \
  --asset "EURC:${EURC_ISSUER}" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" | tr -d '\r\n')
echo "    USDC_CONTRACT_ID=$USDC_SAC"
echo "    EURC_CONTRACT_ID=$EURC_SAC"

echo "==> [finish-deploy] Deploying vault_mux contract..."
VAULT_ID=$(stellar contract deploy \
  --wasm contracts/target/wasm32v1-none/release/vault_mux.wasm \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" | tr -d '\r\n')
echo "    VAULT_MUX_CONTRACT_ID=$VAULT_ID"

echo "==> [finish-deploy] Initializing vault_mux..."
ALLOWED_JSON="[\"${EURC_SAC}\",\"${USDT0_ID}\",\"${USDC_SAC}\"]"
stellar contract invoke \
  --id "$VAULT_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$STELLAR_RPC_URL" \
  --network-passphrase "$STELLAR_NETWORK_PASSPHRASE" \
  -- initialize \
  --admin "$DEPLOYER_PUBLIC_KEY" \
  --payout_controller "$PQ_ID" \
  --allowed_assets "$ALLOWED_JSON" >/dev/null

echo "==> [finish-deploy] Updating .env with contract IDs & master W... address..."
node "$ROOT_DIR/scripts/update-env.mjs" \
  "USDT0_CONTRACT_ID=$USDT0_ID" \
  "USDC_CONTRACT_ID=$USDC_SAC" \
  "EURC_CONTRACT_ID=$EURC_SAC" \
  "PQ_CONTROLLER_CONTRACT_ID=$PQ_ID" \
  "VAULT_MUX_CONTRACT_ID=$VAULT_ID"

echo "==> [finish-deploy] Complete!"
