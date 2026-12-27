#!/usr/bin/env bash
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

RESULTS=()
OVERALL_EXIT=0

record_result() {
  local name="$1"
  local code="$2"
  if [ "$code" -eq 0 ]; then
    RESULTS+=("PASS | $name")
  else
    RESULTS+=("FAIL | $name (exit $code)")
    OVERALL_EXIT=1
  fi
}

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

echo "==> [verify-all] 1/6 Supabase DB & Zero-Mock Sanity Checks..."
(
  set -e
  if [ -f "gateway/.data/agents.json" ]; then
    echo "FAIL: gateway/.data/agents.json still exists!"
    exit 1
  fi
  echo "PASS: gateway/.data/agents.json removed"

  for DIR in "gateway/src" "web/src"; do
    if [ -d "$DIR" ] && grep -rq "x402-verified-auth" "$DIR"; then
      echo "FAIL: Legacy x402-verified-auth fallback found in $DIR"
      exit 1
    fi
  done
  echo "PASS: Zero off-chain x402 fallback in gateway/src and web/src"

  node -e '
    const fs = require("fs");
    const path = require("path");
    const { createRequire } = require("module");
    const env = {};
    for (const l of fs.readFileSync(".env","utf8").split(/\r?\n/)) {
      const t = l.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq !== -1) env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
    const req = createRequire(path.join(process.cwd(), "gateway", "package.json"));
    const { Pool } = req("pg");
    const ssl = env.DATABASE_URL.includes("supabase.com") || env.DATABASE_URL.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined;
    const p = new Pool({ connectionString: env.DATABASE_URL, ssl });
    (async () => {
      const t = await p.query("SELECT tablename FROM pg_tables WHERE schemaname = '\''public'\''");
      const names = t.rows.map(r => r.tablename);
      for (const reqTable of ["agents", "indexed_transactions", "indexer_state", "known_facilitators", "mpp_channel_commitments"]) {
        if (!names.includes(reqTable)) throw new Error("Missing table: " + reqTable);
      }
      const fake = await p.query("SELECT COUNT(*)::int AS cnt FROM indexed_transactions WHERE raw_metadata->>'\''source'\'' IN ('\''testnet-activity-seed'\'','\''mpp-sample-seed'\'','\''vaultmux-seed'\'')");
      if (fake.rows[0].cnt !== 0) throw new Error("Found " + fake.rows[0].cnt + " seeded fake rows in DB!");
      const agents = await p.query("SELECT COUNT(*)::int AS cnt FROM agents");
      const facs = await p.query("SELECT address, protocol FROM known_facilitators");
      const oz = "GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN";
      const mpp = env.MPP_CHANNEL_CONTRACT_ID;
      if (facs.rows.length < 6) throw new Error("Expected >= 6 known_facilitators (incl. OZ + MPP), got " + facs.rows.length);
      if (!facs.rows.some(r => r.address === oz)) throw new Error("Missing OpenZeppelin Channels Testnet facilitator");
      if (!mpp || !facs.rows.some(r => r.address === mpp && r.protocol === "MPP")) {
        if (!facs.rows.some(r => r.protocol === "MPP")) throw new Error("Missing MPP channel in known_facilitators");
      }
      if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set in .env");
      if (!fs.readFileSync("indexer/src/db/repository.ts", "utf8").includes("pruneIndexedTransactions")) {
        throw new Error("Missing free-tier pruneIndexedTransactions guardrail in indexer/src/db/repository.ts");
      }
      console.log("PASS: Supabase tables verified; agents=" + agents.rows[0].cnt + "; facilitators=" + facs.rows.length + " (OZ + MPP); seeded_fake_rows=0; GEMINI_API_KEY=set; indexer_prune=present");
      await p.end();
    })().catch(e => { console.error("FAIL:", e.message); process.exit(1); });
  '
)
record_result "Supabase DB + Zero-Mock Audit" $?

echo "==> [verify-all] 2/6 Verifying Soroban contracts..."
bash "$ROOT_DIR/scripts/verify-contracts.sh"
record_result "Soroban Contracts (cargo test + WASM build)" $?

echo "==> [verify-all] 3/6 Verifying Gateway (x402 + MPP Streaming + Wallet Alerts + Simulate)..."
bash "$ROOT_DIR/scripts/verify-gateway.sh"
record_result "x402/MPP Gateway (Vitest + Health + 402 + Simulate)" $?

echo "==> [verify-all] 4/6 Verifying Indexer (Supabase + Live Sync + REST/WS)..."
bash "$ROOT_DIR/scripts/verify-indexer.sh"
record_result "Chain-Wide Indexer (Supabase + REST/WS)" $?

echo "==> [verify-all] 5/6 Verifying Web build, Vault balance & Playwright E2E..."
(
  set -e
  cd "$ROOT_DIR/web"
  npm run typecheck
  npm run build

  assert_port_free 3000
  assert_port_free 3001
  assert_port_free 3002

  (cd "$ROOT_DIR/gateway" && node dist/server.js) >/tmp/e2e_gw.log 2>&1 &
  GW_PID=$!
  (cd "$ROOT_DIR/indexer" && DISABLE_POLLER=true node dist/server.js) >/tmp/e2e_ix.log 2>&1 &
  IX_PID=$!
  (cd "$ROOT_DIR/web" && node node_modules/next/dist/bin/next start -p 3000) >/tmp/e2e_web.log 2>&1 &
  WEB_PID=$!
  cleanup_e2e() {
    for p in $GW_PID $IX_PID $WEB_PID; do
      kill "$p" 2>/dev/null || true
      if command -v taskkill >/dev/null 2>&1; then
        taskkill //F //T //PID "$p" >/dev/null 2>&1 || true
      fi
    done
    rm -f /tmp/e2e_gw.log /tmp/e2e_ix.log /tmp/e2e_web.log
  }
  trap cleanup_e2e EXIT

  HEALTH_OK=0
  for i in $(seq 1 30); do
    for pair in "gateway:$GW_PID" "indexer:$IX_PID" "web:$WEB_PID"; do
      name="${pair%%:*}"
      pid="${pair##*:}"
      if ! kill -0 "$pid" 2>/dev/null; then
        echo "FAIL: $name process (PID $pid) exited unexpectedly during startup"
        exit 1
      fi
    done
    if curl -sf http://127.0.0.1:3001/health >/dev/null && \
       curl -sf http://127.0.0.1:3002/health >/dev/null && \
       curl -sf http://127.0.0.1:3000 >/dev/null; then
      HEALTH_OK=1
      break
    fi
    sleep 1
  done
  if [ "$HEALTH_OK" -ne 1 ]; then
    echo "FAIL: one or more services failed to become healthy within 30s"
    exit 1
  fi

  echo "==> Checking live on-chain vault summary (strict assertions)..."
  curl -sf http://127.0.0.1:3001/api/v1/vault/summary | node -e "
    const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
    const usdt0Liab = Number(d.liabilities?.USDT0 ?? 0);
    const nonce = Number(d.batchNonce ?? 0);
    if (!(usdt0Liab > 0)) {
      console.error('FAIL: expected liabilities.USDT0 > 0, got', d.liabilities?.USDT0);
      process.exit(1);
    }
    if (nonce < 1) {
      console.error('FAIL: expected batchNonce >= 1, got', d.batchNonce);
      process.exit(1);
    }
    console.log('PASS: Vault balances=' + JSON.stringify(d.balances) + ' liabilities=' + JSON.stringify(d.liabilities) + ' nonce=' + nonce);
  "

  npx playwright test
)
record_result "Next.js Web (typecheck + build + Playwright E2E)" $?

echo "==> [verify-all] 6/6 Verifying TypeScript SDK (packages/sdk build + test + pack)..."
(
  set -e
  cd "$ROOT_DIR/packages/sdk"
  npm run typecheck
  npm run build
  npm test
  npm pack --dry-run
)
record_result "TypeScript SDK (build + Vitest + npm pack --dry-run)" $?

echo ""
echo "=============================================="
echo "    SCHRÖDINGER'S STASH VERIFICATION SUMMARY  "
echo "=============================================="
for line in "${RESULTS[@]}"; do
  echo "  $line"
done
echo "=============================================="

exit "$OVERALL_EXIT"
