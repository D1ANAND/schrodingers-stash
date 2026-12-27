#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR/gateway"

assert_port_free() {
  local port="$1"
  node -e "
    const net = require('net');
    const c = net.createConnection({ port: $port, host: '127.0.0.1' });
    c.setTimeout(500);
    c.once('connect', () => { c.destroy(); console.error('FAIL: Port $port is already in use.'); process.exit(1); });
    const tryBind = () => {
      const s = net.createServer();
      s.once('error', () => { console.error('FAIL: Port $port is already in use.'); process.exit(1); });
      s.listen($port, '0.0.0.0', () => s.close(() => process.exit(0)));
    };
    c.once('error', tryBind);
    c.once('timeout', () => { c.destroy(); tryBind(); });
  "
}

echo "==> [verify-gateway] Building gateway TypeScript..."
npm run build

echo "==> [verify-gateway] Zero-mock check — no x402-verified-auth fallback in gateway/src, gateway/dist, or web/src"
for DIR in "$ROOT_DIR/gateway/src" "$ROOT_DIR/gateway/dist" "$ROOT_DIR/web/src"; do
  if [ -d "$DIR" ] && grep -rq "x402-verified-auth" "$DIR"; then
    echo "FAIL: Found legacy x402-verified-auth fallback in $DIR"
    exit 1
  fi
done
echo "PASS: Zero off-chain fallback code in gateway/src, gateway/dist, and web/src"

echo "==> [verify-gateway] Running gateway test suite..."
npm test

echo "==> [verify-gateway] Checking port 3001 availability..."
assert_port_free 3001

echo "==> [verify-gateway] Starting gateway for live smoke tests..."
node dist/server.js &
GW_PID=$!
GW_BODY="/tmp/gw_402_body.json"
GW_HEADERS="/tmp/gw_402_headers.txt"
cleanup_gw() {
  kill "$GW_PID" 2>/dev/null || true
  if command -v taskkill >/dev/null 2>&1; then
    taskkill //F //T //PID "$GW_PID" >/dev/null 2>&1 || true
  fi
  rm -f "$GW_BODY" "$GW_HEADERS"
}
trap cleanup_gw EXIT

HEALTH_OK=0
for i in $(seq 1 20); do
  if ! kill -0 "$GW_PID" 2>/dev/null; then
    echo "FAIL: gateway process (PID $GW_PID) exited unexpectedly during startup"
    exit 1
  fi
  if curl -sf http://127.0.0.1:3001/health >/dev/null; then
    HEALTH_OK=1
    break
  fi
  sleep 0.5
done
if [ "$HEALTH_OK" -ne 1 ]; then
  echo "FAIL: gateway did not become healthy on http://127.0.0.1:3001/health in time"
  exit 1
fi

echo "==> [verify-gateway] Smoke test 1: Wallet health & low-balance alert endpoint"
WALLET_JSON=$(curl -sf http://127.0.0.1:3001/api/v1/health/wallets)
echo "$WALLET_JSON" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); if (!Array.isArray(d.wallets) || d.wallets.length !== 3) process.exit(1); console.log('PASS: /api/v1/health/wallets healthy=' + d.healthy + ' alerts=' + d.alerts.length); for (const a of d.alerts) console.log('  [ALERT]', a);"

echo "==> [verify-gateway] Smoke test 2: Unpaid POST /api/v1/ai-inference -> HTTP 402"
STATUS=$(curl -s -o "$GW_BODY" -D "$GW_HEADERS" -w "%{http_code}" \
  -X POST http://127.0.0.1:3001/api/v1/ai-inference \
  -H "Content-Type: application/json" \
  -d '{"prompt":"smoke test"}')
if [ "$STATUS" != "402" ]; then
  echo "FAIL: Expected HTTP 402, got $STATUS"
  exit 1
fi
grep -iq "PAYMENT-REQUIRED:" "$GW_HEADERS"
grep -iq "WWW-Authenticate: Payment" "$GW_HEADERS"
echo "PASS: HTTP 402 challenge with PAYMENT-REQUIRED + WWW-Authenticate: Payment"

echo "==> [verify-gateway] Smoke test 3: Read-only POST /api/v1/payouts/simulate (two-pass ML-DSA-65)"
SIM_JSON=$(curl -sf -X POST http://127.0.0.1:3001/api/v1/payouts/simulate \
  -H "Content-Type: application/json" \
  -d '{"payouts":[{"recipient":"GAG7A3NZPMACRMCGFCP3HCDOBPU2IBDNBTGNX6EEIZHZDQDFVNF3PUUY","asset":"USDT0","amount":"0.50","subId":"1001"}]}')
echo "$SIM_JSON" | node -e "
  const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
  if (!d.liveSimulated) { console.error('FAIL: expected liveSimulated=true'); process.exit(1); }
  if (d.mldsaPublicKeyBytes !== 1952 || d.mldsaSignatureBytes !== 3309) {
    console.error('FAIL: unexpected ML-DSA-65 key/sig bytes', d.mldsaPublicKeyBytes, d.mldsaSignatureBytes);
    process.exit(1);
  }
  if (!(d.pass2CpuInsns > d.pass1CpuInsns)) {
    console.error('FAIL: expected pass2CpuInsns > pass1CpuInsns', d.pass1CpuInsns, d.pass2CpuInsns);
    process.exit(1);
  }
  console.log('PASS: two-pass ML-DSA-65 simulation liveSimulated=true pass1Cpu=' + d.pass1CpuInsns + ' pass2Cpu=' + d.pass2CpuInsns + ' pqBytes=' + d.totalPqPayloadBytes);
"

echo "==> [verify-gateway] Smoke test 4: GET /api/v1/mpp/channel (live on-chain one-way-channel)"
MPP_JSON=$(curl -sf http://127.0.0.1:3001/api/v1/mpp/channel)
echo "$MPP_JSON" | node -e "
  const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
  if (!/^C[A-Z0-9]{55}$/.test(d.channelId || '')) {
    console.error('FAIL: invalid MPP channelId', d.channelId);
    process.exit(1);
  }
  if (!['open', 'closing', 'closed'].includes(d.status)) {
    console.error('FAIL: unexpected MPP status', d.status);
    process.exit(1);
  }
  console.log('PASS: /api/v1/mpp/channel id=' + d.channelId + ' status=' + d.status + ' balance=' + d.balanceDecimal + ' ' + d.assetSymbol + ' cumulative=' + d.latestCumulativeDecimal);
"

echo "==> [verify-gateway] Smoke test 5: Unpaid POST /api/v1/ai-inference/stream -> HTTP 402 MPP challenge"
MPP_BODY="/tmp/gw_mpp_402_body.json"
MPP_HEADERS="/tmp/gw_mpp_402_headers.txt"
MPP_STATUS=$(curl -s -o "$MPP_BODY" -D "$MPP_HEADERS" -w "%{http_code}" \
  -X POST http://127.0.0.1:3001/api/v1/ai-inference/stream \
  -H "Content-Type: application/json" \
  -d '{"prompt":"mpp smoke test"}')
if [ "$MPP_STATUS" != "402" ]; then
  echo "FAIL: Expected HTTP 402 from /api/v1/ai-inference/stream, got $MPP_STATUS"
  rm -f "$MPP_BODY" "$MPP_HEADERS"
  exit 1
fi
grep -iq 'WWW-Authenticate: Payment' "$MPP_HEADERS"
grep -iq 'intent="channel"' "$MPP_HEADERS"
rm -f "$MPP_BODY" "$MPP_HEADERS"
echo "PASS: HTTP 402 MPP channel challenge with WWW-Authenticate: Payment (intent=channel)"

echo "==> [verify-gateway] Smoke test 6: POST /api/v1/mpp/stream-demo (off-chain cumulative commitments, 0 on-chain txs)"
MPP_STATUS_VAL=$(echo "$MPP_JSON" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.status);")
if [ "$MPP_STATUS_VAL" = "open" ]; then
  STREAM_JSON=$(curl -sf -X POST http://127.0.0.1:3001/api/v1/mpp/stream-demo \
    -H "Content-Type: application/json" \
    -d '{"prompt":"verify-gateway stream test"}')
  echo "$STREAM_JSON" | node -e "
    const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
    if (d.onChainTxCount !== 0) { console.error('FAIL: expected onChainTxCount=0, got', d.onChainTxCount); process.exit(1); }
    if (!(d.tokensGenerated > 0)) { console.error('FAIL: expected tokensGenerated > 0'); process.exit(1); }
    if (!/^[0-9a-fA-F]{128}$/.test(d.commitmentSignatureHex || '')) { console.error('FAIL: invalid Ed25519 commitment signature'); process.exit(1); }
    console.log('PASS: MPP stream-demo tokens=' + d.tokensGenerated + ' cumulative=' + d.cumulativeDecimal + ' onChainTxCount=0');
  "
else
  echo "SKIP: MPP channel status is $MPP_STATUS_VAL (not open)"
fi

echo "==> [verify-gateway] Smoke test 7: Read-only POST /api/v1/vault/prepare-deposit (Varial transfer relay)"
DEP_JSON=$(curl -sf -X POST http://127.0.0.1:3001/api/v1/vault/prepare-deposit \
  -H "Content-Type: application/json" \
  -d '{"from":"GAO7C5SFFPQSJQCHE45A4I2IXN2OALI6GRVFWWRPAETF3VZKSJAG5PV3","muxedAddress":"WDYA7674ZFUVOA3TAOJTBK5A3QHILLTM2UDPWKGEA75KIMA25KR2CAAAAAAAAAAD5AAPI","asset":"USDT0","amount":"1.00"}')
echo "$DEP_JSON" | node -e "
  const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
  if (d.mode !== 'varial-transfer-relay' || !d.unsignedTxXdr || !(d.validUntilLedgerSeq > 0)) {
    console.error('FAIL: unexpected prepare-deposit response', d);
    process.exit(1);
  }
  console.log('PASS: /api/v1/vault/prepare-deposit mode=' + d.mode + ' relay=' + d.relayAddress);
"

echo "==> [verify-gateway] All gateway checks passed."
