#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR/indexer"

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

echo "==> [verify-indexer] Building indexer TypeScript..."
npm run build

echo "==> [verify-indexer] Running database migrations..."
npm run migrate

echo "==> [verify-indexer] Running indexer tests against Supabase Postgres..."
npm test

echo "==> [verify-indexer] Syncing real live Stellar Testnet events (zero mock seeding)..."
npm run sync

echo "==> [verify-indexer] Checking port 3002 availability..."
assert_port_free 3002

echo "==> [verify-indexer] Starting indexer API for live smoke tests..."
DISABLE_POLLER=true node dist/server.js &
IX_PID=$!
cleanup_ix() {
  kill "$IX_PID" 2>/dev/null || true
  if command -v taskkill >/dev/null 2>&1; then
    taskkill //F //T //PID "$IX_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup_ix EXIT

HEALTH_OK=0
for i in $(seq 1 20); do
  if ! kill -0 "$IX_PID" 2>/dev/null; then
    echo "FAIL: indexer process (PID $IX_PID) exited unexpectedly during startup"
    exit 1
  fi
  if curl -sf http://127.0.0.1:3002/health >/dev/null; then
    HEALTH_OK=1
    break
  fi
  sleep 0.5
done
if [ "$HEALTH_OK" -ne 1 ]; then
  echo "FAIL: indexer did not become healthy on http://127.0.0.1:3002/health in time"
  exit 1
fi

echo "==> [verify-indexer] Checking /v1/stats and /v1/facilitators (strict assertions)"
STATS_JSON=$(curl -sf "http://127.0.0.1:3002/v1/stats")
FAC_JSON=$(curl -sf "http://127.0.0.1:3002/v1/facilitators")
echo "$STATS_JSON" | node -e "
  const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
  const total = Number(d.totalTransactions || 0);
  const vm = Number(d.byProtocol?.VaultMux?.count || 0);
  if (total < 1) { console.error('FAIL: expected totalTransactions >= 1, got', total); process.exit(1); }
  if (vm < 1) { console.error('FAIL: expected VaultMux >= 1, got', vm); process.exit(1); }
  console.log('PASS: /v1/stats total=' + total + ' x402=' + (d.byProtocol.x402?.count||0) + ' MPP=' + (d.byProtocol.MPP?.count||0) + ' VaultMux=' + vm);
"
echo "$FAC_JSON" | node -e "
  const fs = require('fs');
  const d = JSON.parse(fs.readFileSync(0,'utf8'));
  const oz = 'GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN';
  const env = {};
  try {
    for (const l of fs.readFileSync('../.env','utf8').split(/\r?\n/)) {
      const t = l.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq !== -1) env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
  } catch {}
  const mpp = env.MPP_CHANNEL_CONTRACT_ID;
  if (!Array.isArray(d.facilitators) || d.facilitators.length < 6) {
    console.error('FAIL: expected >= 6 registered facilitators (incl. OZ + MPP channel), got', d.facilitators?.length);
    process.exit(1);
  }
  if (!d.facilitators.some((f) => f.address === oz)) {
    console.error('FAIL: missing OpenZeppelin Channels Testnet facilitator:', oz);
    process.exit(1);
  }
  if (mpp && !d.facilitators.some((f) => f.address === mpp && f.protocol === 'MPP')) {
    console.error('FAIL: missing MPP channel contract in facilitators:', mpp);
    process.exit(1);
  }
  console.log('PASS: /v1/facilitators count=' + d.facilitators.length + ' (includes OpenZeppelin Channels + MPP channel)');
"

echo "==> [verify-indexer] Testing real WebSocket handshake at ws://127.0.0.1:3002/ws"
node --input-type=module -e "
  import WebSocket from 'ws';
  const ws = new WebSocket('ws://127.0.0.1:3002/ws');
  const timer = setTimeout(() => { console.error('FAIL: WebSocket handshake timed out'); process.exit(1); }, 5000);
  ws.once('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type !== 'connected') { console.error('FAIL: unexpected WS payload', msg); process.exit(1); }
    clearTimeout(timer);
    console.log('PASS: WebSocket connected handshake received:', JSON.stringify(msg));
    ws.close(1000, 'smoke-ok');
  });
  ws.once('close', (code) => {
    if (code !== 1000 && code !== 1005) { console.error('FAIL: abnormal WS close code', code); process.exit(1); }
    process.exit(0);
  });
  ws.once('error', (err) => { console.error('FAIL: WebSocket error:', err.message); process.exit(1); });
"

echo "==> [verify-indexer] All indexer checks passed."
