#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
PASSPHRASE="${STELLAR_NETWORK_PASSPHRASE:-Test SDF Network ; September 2015}"
FRIENDBOT_URL="${STELLAR_FRIENDBOT_URL:-https://friendbot.stellar.org}"
USDC_ISSUER="GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
EURC_ISSUER="GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO"

echo "==> [deploy-testnet] Checking Soroban WASM artifacts..."
if [ ! -f "contracts/target/wasm32v1-none/release/vault_mux.wasm" ] || \
   [ ! -f "contracts/target/wasm32v1-none/release/pq_controller.wasm" ] || \
   [ ! -f "contracts/target/wasm32v1-none/release/usdt0_token.wasm" ]; then
  echo "==> Building contracts with stellar contract build..."
  (cd contracts && stellar contract build)
fi

echo "==> [deploy-testnet] Generating Testnet identities & ML-DSA-65 keypair..."
node "$ROOT_DIR/scripts/prepare-testnet-env.mjs"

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

echo "==> [deploy-testnet] Funding deployer, facilitator, and client via Friendbot..."
for PUB in "$DEPLOYER_PUBLIC_KEY" "$FACILITATOR_PUBLIC_KEY" "$CLIENT_PUBLIC_KEY"; do
  curl -sf "${FRIENDBOT_URL}?addr=${PUB}" >/dev/null || echo "    (already funded or rate-limited: $PUB)"
done

echo "==> [deploy-testnet] Deploying SEP-41 USDT0 contract..."
USDT0_ID=$(stellar contract deploy \
  --wasm contracts/target/wasm32v1-none/release/usdt0_token.wasm \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" | tr -d '\r\n')
echo "    USDT0_CONTRACT_ID=$USDT0_ID"

echo "==> [deploy-testnet] Initializing USDT0 (7 decimals)..."
stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" \
  -- initialize \
  --admin "$DEPLOYER_PUBLIC_KEY" \
  --decimals 7 \
  --name "Tether USD0" \
  --symbol "USDT0" >/dev/null

echo "==> [deploy-testnet] Minting USDT0 test balances to client & facilitator..."
stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" \
  -- mint \
  --to "$CLIENT_PUBLIC_KEY" \
  --amount 100000000000 >/dev/null

stellar contract invoke \
  --id "$USDT0_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" \
  -- mint \
  --to "$FACILITATOR_PUBLIC_KEY" \
  --amount 100000000000 >/dev/null

echo "==> [deploy-testnet] Deploying pq_controller contract..."
PQ_ID=$(stellar contract deploy \
  --wasm contracts/target/wasm32v1-none/release/pq_controller.wasm \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" | tr -d '\r\n')
echo "    PQ_CONTROLLER_CONTRACT_ID=$PQ_ID"

echo "==> [deploy-testnet] Initializing pq_controller with ML-DSA-65 public key (1,952 bytes)..."
node "$ROOT_DIR/scripts/update-env.mjs" "PQ_CONTROLLER_CONTRACT_ID=$PQ_ID"
node "$ROOT_DIR/scripts/init-pq-controller.mjs"

echo "==> [deploy-testnet] Resolving official Testnet SAC IDs for USDC & EURC..."
USDC_SAC=$(stellar contract id asset \
  --asset "USDC:${USDC_ISSUER}" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" | tr -d '\r\n')
EURC_SAC=$(stellar contract id asset \
  --asset "EURC:${EURC_ISSUER}" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" | tr -d '\r\n')
echo "    USDC_CONTRACT_ID=$USDC_SAC"
echo "    EURC_CONTRACT_ID=$EURC_SAC"

echo "==> [deploy-testnet] Deploying vault_mux contract..."
VAULT_ID=$(stellar contract deploy \
  --wasm contracts/target/wasm32v1-none/release/vault_mux.wasm \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" | tr -d '\r\n')
echo "    VAULT_MUX_CONTRACT_ID=$VAULT_ID"

echo "==> [deploy-testnet] Initializing vault_mux..."
ALLOWED_JSON="[\"${EURC_SAC}\",\"${USDT0_ID}\",\"${USDC_SAC}\"]"
stellar contract invoke \
  --id "$VAULT_ID" \
  --source-account "$DEPLOYER_SECRET_KEY" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$PASSPHRASE" \
  -- initialize \
  --admin "$DEPLOYER_PUBLIC_KEY" \
  --payout_controller "$PQ_ID" \
  --allowed_assets "$ALLOWED_JSON" >/dev/null

echo "==> [deploy-testnet] Updating .env with deployed contract IDs & master W... address..."
node "$ROOT_DIR/scripts/update-env.mjs" \
  "USDT0_CONTRACT_ID=$USDT0_ID" \
  "USDC_CONTRACT_ID=$USDC_SAC" \
  "EURC_CONTRACT_ID=$EURC_SAC" \
  "PQ_CONTROLLER_CONTRACT_ID=$PQ_ID" \
  "VAULT_MUX_CONTRACT_ID=$VAULT_ID"

echo "==> [deploy-testnet] Deployment complete!"
