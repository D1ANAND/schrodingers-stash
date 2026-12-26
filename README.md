# Schrödinger's Stash — Quantum-Safe Multi-Stablecoin Payment Gateway (Stellar Protocol 30)

**Schrödinger's Stash** *(formerly VaultMux)* is an end-to-end payment gateway, CAP-84 shared muxed omnibus vault, CAP-87 ML-DSA-65 smart account controller, and chain-wide x402/MPP transaction indexer built for **Stellar Testnet (Protocol 30 "Bell")**.

## Strict Scope
- **No software/Wasm fallback for ML-DSA.** `pq_controller` strictly uses the native Protocol 30 CAP-87 host function `env.crypto().ml_dsa_65_verify`.
- Targets **Stellar Testnet** (`https://soroban-testnet.stellar.org`, passphrase `Test SDF Network ; September 2015`).

## Repository Layout

```text
vaultmux/
├── contracts/          # Rust (soroban-sdk 30.x) — vault_mux, pq_controller, usdt0_token
├── gateway/            # TypeScript (Express) — @x402/stellar + MPP HTTP 402 payment gateway
├── indexer/            # TypeScript (Express + pg + ws) — Chain-wide x402/MPP Testnet indexer
├── web/                # Next.js (App Router, Tailwind CSS) — 4-view dashboard & explorer
├── scripts/            # Testnet deployment & automated verification scripts
└── docker-compose.yml  # Local PostgreSQL + service orchestration
```

## Tooling & Versions (Protocol 30)
- **Soroban:** `soroban-sdk = "30.0.0"` (resolves to `30.1.0`), `stellar-cli` v30.0.1, target `wasm32v1-none`.
- **Gateway & Web:** `@stellar/stellar-sdk` `^17.5.0`, `@x402/stellar` `^2.35.0`, `@x402/core` `^2.35.0`, `@noble/post-quantum` `^0.8.1` (`ml_dsa65`).
- **Indexer:** PostgreSQL 16 + Protocol 30 XDR decoding via `@stellar/stellar-sdk` `^17.5.0`.
- **Testnet Assets (7 decimals):**
  - **USDC:** Official Testnet SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, Issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`)
  - **EURC:** Official Testnet SAC (`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`, Issuer: `GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO`)
  - **USDT0:** Custom SEP-41 Testnet contract (`CDU4OV5JPMHLH2EX6GRYBKZAI24H6Y4PYDKMQQTZZIWK7UAW423MH5C7`) deployed by `scripts/deploy-testnet.sh` because no official USDT0 Testnet faucet exists. **Moving to Mainnet:** simply replace `USDT0_CONTRACT_ID`, `USDC_CONTRACT_ID`, and `EURC_CONTRACT_ID` in `.env` with the Mainnet SAC addresses (all use 7 decimals).

## Database &Cloud Deployment
- **Supabase Postgres :** Both `gateway/` (`agents` table) and `indexer/` (`indexed_transactions`, `indexer_state`, `known_facilitators`) share the lean Supabase schema in `supabase/migrations/20261226000001_vaultmux_init.sql` via the Session Pooler `DATABASE_URL`. Zero local `agents.json` file, zero Supabase Realtime/Storage/Edge Function add-ons.
- **Zero-Cost Hosting:**
  - Database → **Supabase** 
  - Frontend (`web/`) → **Vercel** 
  - Backend (`gateway/` + `indexer/`) → two **Render** Free Web Services pointing at the same Supabase `DATABASE_URL`
  - Contracts (`contracts/`) → live on **Stellar Testnet**

## On-Chain Guarantees
- **100% On-Chain Settlement:** Every `EURC`, `USDC`, and `USDT0` payment settles directly on **Stellar Testnet (Protocol 30)** via `@x402/stellar` and native Soroban contracts.
- **Real-Time Wallet Monitoring:** `GET /api/v1/health/wallets` (plus startup logs and a top dashboard alert banner) tracks live `XLM`, `EURC`, `USDC`, and `USDT0` balances and trustlines across `CLIENT_PUBLIC_KEY`, `FACILITATOR_PUBLIC_KEY`, and `DEPLOYER_PUBLIC_KEY`.
- **Explicit Signing Separation:** Human-initiated payments use **Varial** (`@stellar/varial-sdk`) for Soroban `signAuthEntry` browser pop-ups, while autonomous backend execution is gated behind an explicit **Agent-to-Agent Simulation Mode** toggle.
- **Auto-Drip Testnet `USDT0` Faucet:** Connecting a Varial wallet with `< 0.1 USDT0` automatically mints `10.0000000` Testnet `USDT0` via `POST /api/v1/faucet/usdt0` (`stellar:testnet` only).
- **Live On-Chain Indexing:** The explorer indexes strictly live Stellar Testnet ledger events across **x402**, **MPP**, and **VaultMux**, showing real-time counts and honest empty states when traffic for a protocol is zero.
- **Verified Facilitator Registry:** `GET /v1/facilitators` tracks verified Stellar Testnet facilitators, including `x402.org` (Coinbase), **OpenZeppelin Channels Testnet** (`GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN`), and our own VaultMux facilitator.
- 
## Quick Start

### 1. Start PostgreSQL
```bash
docker compose up -d postgres
```

### 2. Build, Test, and Deploy Contracts to Stellar Testnet
```bash
./scripts/verify-contracts.sh
./scripts/deploy-testnet.sh
```
This deploys `usdt0_token`, `pq_controller` (initialized with a real 1,952-byte FIPS 204 ML-DSA-65 public key), and `vault_mux` to Stellar Testnet, mints test `USDT0`, and writes all contract IDs and the derived master `W...` muxed address into `.env`.

### 3. Run the Full Verification Suite
```bash
./scripts/verify-all.sh
```
Runs Supabase DB, Soroban contract tests + WASM build, gateway Vitest + wallet health + `402` challenge + two-pass ML-DSA simulation smoke tests, indexer migrations/tests/`npm run sync` + REST/WebSocket handshake checks, live vault balance assertions, Next.js typecheck/build, and Playwright E2E across all 4 views.

## Live Stellar Testnet Proofs (Protocol 30)
- **`deposit_muxed` (`sub_id = 1001`, `100.0000000 USDT0`):** https://stellar.expert/explorer/testnet/tx/52132555f464661880d1bf1f725637f1a7dcea58e1d144cb4043ca40aa2d998b
- **`deposit_muxed` (`sub_id = 1002`, `100.0000000 USDT0`):** https://stellar.expert/explorer/testnet/tx/eb93b0514ddf953e4ec919fc959ba91b5e2094e15708dc8586e22f02e9167891
- **`deposit_muxed` (`sub_id = 1003`, `100.0000000 USDT0`):** https://stellar.expert/explorer/testnet/tx/82ed652be465dd7adeeb05858e524cfdd8997f0a70b40dd57dd445bef948643a
- **Two-Pass ML-DSA-65 `execute_batch_payout` (ledger `#6456242`, 3 recipients, `5,261 B` PQ payload, CAP-87 native verify):** https://stellar.expert/explorer/testnet/tx/8b2731237e643552533dbe6b56dafe2a4b496b68b21dec60d993b169e1862581
- **On-chain `@x402/stellar` settlement (`0.10 USDT0`):** https://stellar.expert/explorer/testnet/tx/8ad389676a9fd101c1ec9beeb90713e9526c02680b4299146cde6696c36ae803

## Honest Caveats
- **`USDT0` on Testnet** is a custom SEP-41 contract (`CDU4OV5JPMHLH2EX6GRYBKZAI24H6Y4PYDKMQQTZZIWK7UAW423MH5C7`) because no official Testnet USDT0 faucet exists; swap `USDT0_CONTRACT_ID` in `.env` for Mainnet.
- **Facilitator registry:** Includes verified `x402.org` (Coinbase) signers, **OpenZeppelin Channels Testnet** (`GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN`), and our own VaultMux facilitator. Rail402 (DNS failed) and Vellar (`503`) are not yet auto-registered.
- **Zero live MPP traffic** currently exists on Stellar Testnet; `/explorer` honestly displays an empty state for `MPP`.
- **Render** sleeps idle web services after 15 minutes (~30–60s cold start on wake).

## Builder Integration Guide

Other Stellar developers can plug directly into Schrödinger's Stash via HTTP, WebSocket/SSE, or Soroban contract calls.

### 1. Protect Your API with HTTP 402 (`x402` + `MPP`)
Call `POST /api/v1/ai-inference` without a payment header to receive a dual-protocol `HTTP 402` challenge (`PAYMENT-REQUIRED` for `@x402/stellar` v2 and `WWW-Authenticate: Payment` for MPP):

```bash
# Step 1: Request protected resource -> HTTP 402 challenge
curl -i -X POST http://localhost:3001/api/v1/ai-inference \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Summarize Protocol 30 CAP-87"}'

# Step 2: Retry with base64-encoded PAYMENT-SIGNATURE (signed Soroban auth-entry tx XDR)
curl -i -X POST http://localhost:3001/api/v1/ai-inference \
  -H "Content-Type: application/json" \
  -H "PAYMENT-SIGNATURE: <BASE64_X402_ENVELOPE>" \
  -d '{"prompt":"Summarize Protocol 30 CAP-87"}'
```

To prepare an unsigned transaction for a browser wallet (e.g., `@stellar/varial-sdk`):
```ts
const prep = await fetch("http://localhost:3001/api/v1/playground/prepare-tx", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ asset: "USDT0", payer: varialAddress }),
}).then((r) => r.json());
// Sign op.auth[0] using varialSdk.signAuthEntry(), wrap in x402 envelope, submit in PAYMENT-SIGNATURE.
```

### 2. Provision Per-Tenant CAP-84 `W...` Deposit Addresses
Assigns a unique `uint64 sub_id` in Supabase Postgres and derives a valid SEP-23 / CAP-84 muxed contract address (`W...`) bound to `vault_mux`:

```bash
# Create a new tenant/agent
curl -X POST http://localhost:3001/api/v1/agents \
  -H "Content-Type: application/json" \
  -d '{"alias":"my-ai-agent"}'

# List all registered agents + live on-chain virtual balances
curl http://localhost:3001/api/v1/agents
```

### 3. Deposit & Query the Omnibus Vault (`vault_mux`)
Simple token transfers do **not** update `virtual_balances` — call `deposit_muxed` so `vault_mux` records the tenant's accounting entry and enforces solvency:

```bash
# Deposit 10.0000000 USDT0 (100000000 stroops, 7 decimals) into an agent's W... address
stellar contract invoke \
  --id CDYA7674ZFUVOA3TAOJTBK5A3QHILLTM2UDPWKGEA75KIMA25KR2DNBA \
  --network testnet \
  -- deposit_muxed \
  --from <SENDER_G_ADDR> \
  --to <AGENT_W_ADDRESS> \
  --asset CDU4OV5JPMHLH2EX6GRYBKZAI24H6Y4PYDKMQQTZZIWK7UAW423MH5C7 \
  --amount 100000000

# Read pooled balances, liabilities, contract IDs, and live batch nonce
curl http://localhost:3001/api/v1/vault/summary
```

### 4. Execute Post-Quantum ML-DSA-65 Batch Payouts (`pq_controller`)
Always run **two-pass simulation** before submitting so Soroban allocates CPU/memory budget for native CAP-87 `ml_dsa_65_verify` (1,952 B pubkey + 3,309 B signature):

```bash
# Pass 1 & Pass 2 live Soroban RPC simulation (free, no on-chain spend)
curl -X POST http://localhost:3001/api/v1/payouts/simulate \
  -H "Content-Type: application/json" \
  -d '{"payouts":[{"recipient":"<G_OR_C_ADDR>","asset":"USDT0","amount":"0.50","subId":"1001"}]}'

# Live on-chain execution (submits via DEPLOYER_SECRET_KEY fee-payer, up to 10 recipients)
curl -X POST http://localhost:3001/api/v1/payouts/execute \
  -H "Content-Type: application/json" \
  -d '{"payouts":[{"recipient":"<G_OR_C_ADDR>","asset":"USDT0","amount":"0.50","subId":"1001"}]}'
```

### 5. Subscribe to the Chain-Wide x402 / MPP Indexer
```bash
# Filtered historical events
curl "http://localhost:3002/v1/transactions?protocol=x402&asset=USDT0&limit=50"

# Protocol volumes, ML-DSA verified count, latest ledger
curl http://localhost:3002/v1/stats

# Registered x402 / VaultMux facilitators
curl http://localhost:3002/v1/facilitators

# Per-agent activity history
curl http://localhost:3002/v1/agents/1001

# Real-time Server-Sent Events stream (or WebSocket at ws://localhost:3002/ws)
curl -N http://localhost:3002/v1/stream
```

### 6. Testnet `USDT0` Auto-Faucet & Backend Wallet Health
```bash
# Mints 10 Testnet USDT0 if the wallet holds < 0.1 USDT0 (stellar:testnet only, 60s cooldown)
curl -X POST http://localhost:3001/api/v1/faucet/usdt0 \
  -H "Content-Type: application/json" \
  -d '{"address":"<USER_VARIAL_G_ADDR>"}'

# Inspect backend CLIENT, FACILITATOR, and DEPLOYER XLM/EURC/USDC/USDT0 health
curl http://localhost:3001/api/v1/health/wallets
```

## Modules & Endpoints

### Gateway (`http://localhost:3001`)
- `POST /api/v1/ai-inference` — Protected HTTP 402 endpoint returning `PAYMENT-REQUIRED` (x402 v2) and `WWW-Authenticate: Payment` (MPP) headers for EURC/USDT0/USDC routed to the master `W...` vault address.
- `POST /api/v1/agents` — Assigns a unique `uint64` `sub_id` and derives a validated SEP-23 / CAP-84 `W...` strkey.
- `GET /api/v1/vault/summary` — Master `W...` address, contract IDs, and batch nonce.
- `POST /api/v1/payouts/simulate` — Two-pass Soroban simulation for ML-DSA-65 batched payouts (~5.26 KB payload meter).
- `POST /api/v1/payouts/execute` — Executes/signs ML-DSA-65 batch payout and notifies the indexer.

### Indexer (`http://localhost:3002`)
- `GET /v1/transactions?protocol=&asset=&confidence=&subId=` — Filtered Testnet event ledger.
- `GET /v1/stats` — Aggregated counts, volumes, ML-DSA verified count, latest ledger.
- `GET /v1/agents/:subId` — Per-tenant virtual balance & transaction history.
- `WS /ws` & `GET /v1/stream` (SSE) — Real-time live event broadcast.

### Dashboard (`http://localhost:3000`)
1. `/` — **x402 / MPP API Paywall Playground**
2. `/vault` — **CAP-84 Shared Muxed Vault Dashboard**
3. `/payouts` — **ML-DSA-65 Batched Payout Console**
4. `/explorer` — **Chain-Wide x402 / MPP Explorer**
