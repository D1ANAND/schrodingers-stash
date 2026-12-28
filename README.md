# Schrödinger's Stash

**Quantum-safe multi-stablecoin payment infrastructure for autonomous AI agents on Stellar Protocol 30 ("Bell").**

[![npm](https://img.shields.io/npm/v/schrodingers-stash-sdk?color=F4EC42&label=npm%20SDK)](https://www.npmjs.com/package/schrodingers-stash-sdk)
[![Stellar Protocol 30](https://img.shields.io/badge/Stellar-Protocol%2030%20Testnet-black)](https://developers.stellar.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green)](https://github.com/D1ANAND/schrodingers-stash)

| Quick Links | |
| :--- | :--- |
| **npm SDK** | [`schrodingers-stash-sdk`](https://www.npmjs.com/package/schrodingers-stash-sdk) (`npm install schrodingers-stash-sdk`) |
| **GitHub** | https://github.com/D1ANAND/schrodingers-stash |
| **Live Dapp** | https://schrodingers-stash.vercel.app |
| **Live Gateway** | https://schrodingers-stash-gateway.onrender.com/health |
| **Live Indexer** | https://schrodingers-stash-indexer.onrender.com/health |
| **Demo Video** | https://youtu.be/c-J5aoeL3Lg |
| **Pitch Deck** | https://schrodingers-stash-flipbook.lovable.app/ |

---

## Why Schrödinger's Stash?

AI agents need to pay APIs **per request** or **per token** across multiple stablecoins — without subscriptions, API keys, chargebacks, or paying gas on every token. **Schrödinger's Stash** combines **four Stellar Protocol 30 primitives** into one production-style gateway, vault, indexer, dashboard, and npm SDK:

1. **Multi-Stablecoin HTTP 402 Paywall (`x402` + `MPP`)** — Charge `EURC`, `USDC`, or Testnet `USDT0` per API call, settling 100% on-chain via `@x402/stellar`.
2. **Pay-Per-Token Streaming (`MPP` Payment Channels)** — Meter AI output off-chain with cumulative Ed25519 commitments on a real Soroban `one-way-channel` contract (`0` on-chain txs mid-stream, `1` close tx to settle).
3. **One Vault, Many Agents (`CAP-84`)** — Single omnibus Soroban vault (`vault_mux`) giving every tenant/agent a distinct `W...` muxed contract address with isolated `uint64 sub_id` accounting.
4. **Quantum-Safe Batch Payouts (`CAP-87`)** — `pq_controller` smart account enforcing native Protocol 30 **`env.crypto().ml_dsa_65_verify`** (1,952 B FIPS 204 pubkey, 3,309 B signature, **zero software/Wasm fallback**).

---

## Architecture

```mermaid
flowchart LR
    Agent["Agent / Varial Wallet"] -->|"HTTP 402 (x402 / MPP)"| GW["Gateway (Express)"]
    GW -->|"x402 transfer / channel close"| RPC["Stellar Testnet RPC (Protocol 30)"]
    GW -->|"Two-pass ML-DSA-65 payout"| PQ["pq_controller (CAP-87)"]
    PQ -->|"__check_auth"| VM["vault_mux (CAP-84)"]
    GW -->|"prepare_commitment / close"| CH["one-way-channel (MPP)"]
    RPC -->|"getEvents / Protocol 30 XDR"| IX["Indexer (Express + WS)"]
    GW --> DB["Supabase Postgres"]
    IX --> DB
    WEB["Next.js Dashboard (4 views)"] --> GW
    WEB -->|"REST + WebSocket"| IX
    SDK["schrodingers-stash-sdk"] --> GW
    SDK --> IX
```

---

## Deployed Contracts (Stellar Testnet — Protocol 30)

| Contract | Purpose | Testnet ID |
| :--- | :--- | :--- |
| **`vault_mux`** | CAP-84 shared muxed omnibus vault (`deposit_muxed`, batched payouts w/ quarantine) | [`CDYA7674...DNBA`](https://lab.stellar.org/r/testnet/contract/CDYA7674ZFUVOA3TAOJTBK5A3QHILLTM2UDPWKGEA75KIMA25KR2DNBA) |
| **`pq_controller`** | CAP-87 FIPS 204 ML-DSA-65 smart account (`__check_auth`, native host verify) | [`CBQS25P4...IMDC`](https://lab.stellar.org/r/testnet/contract/CBQS25P4GFZQLLTFJURMATCIGG7PGQ3VLS65JVZPUEGQCPKFKCWAIMDC) |
| **`one-way-channel`** | Stellar MPP unidirectional payment channel (funded `5.0000000 USDT0`) | [`CB26H2XS...SV3C`](https://lab.stellar.org/r/testnet/contract/CB26H2XSHK3ZIJXFGSIQ2SSVDDSUWGCNYEESUTJFRZJGOGEPH4CSSV3C) |
| **`usdt0_token`** | Custom SEP-41 Testnet `USDT0` (7 decimals; swap ID for Mainnet SAC) | [`CDU4OV5J...H5C7`](https://lab.stellar.org/r/testnet/contract/CDU4OV5JPMHLH2EX6GRYBKZAI24H6Y4PYDKMQQTZZIWK7UAW423MH5C7) |
| **USDC SAC** | Official Stellar Testnet USDC (`GBBD47...FLA5`) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| **EURC SAC** | Official Stellar Testnet EURC (`GB3Q6Q...ZTVO`) | `CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ` |

**Master Muxed Vault Address (`sub_id = 1000`):** `WDYA7674ZFUVOA3TAOJTBK5A3QHILLTM2UDPWKGEA75KIMA25KR2CAAAAAAAAAAD5AAPI`

---

## Live Stellar Testnet Proofs

| Action | Proof Link |
| :--- | :--- |
| **`deposit_muxed` (`sub_id = 1001`, `100 USDT0`)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/52132555f464661880d1bf1f725637f1a7dcea58e1d144cb4043ca40aa2d998b) |
| **`deposit_muxed` (`sub_id = 1002`, `100 USDT0`)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/eb93b0514ddf953e4ec919fc959ba91b5e2094e15708dc8586e22f02e9167891) |
| **`deposit_muxed` (`sub_id = 1003`, `100 USDT0`)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/82ed652be465dd7adeeb05858e524cfdd8997f0a70b40dd57dd445bef948643a) |
| **Two-Pass ML-DSA-65 `execute_batch_payout` (ledger `#6456242`, 3 recipients, `5,261 B` PQ payload)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/8b2731237e643552533dbe6b56dafe2a4b496b68b21dec60d993b169e1862581) |
| **On-chain `@x402/stellar` settlement (`0.10 USDT0`)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/8ad389676a9fd101c1ec9beeb90713e9526c02680b4299146cde6696c36ae803) |
| **MPP `one-way-channel` deploy & fund (`5.0000000 USDT0`)** | [Horizon Testnet](https://horizon-testnet.stellar.org/transactions/54e0d2959c2b66e7cba4e5a51da7d13ff74e6b52b40cb218bf43b3a17977ca6c) |

---

## TypeScript SDK (`schrodingers-stash-sdk`)

Install the standalone zero-runtime-dependency TypeScript SDK (dual ESM + CJS with `.d.ts` types):

```bash
npm install schrodingers-stash-sdk
```

```ts
import { SchrodingersStashClient } from "schrodingers-stash-sdk";

const client = new SchrodingersStashClient({
  gatewayUrl: "https://schrodingers-stash-gateway.onrender.com", // or http://localhost:3001
  indexerUrl: "https://schrodingers-stash-indexer.onrender.com", // or http://localhost:3002
});

// 1. x402 multi-stablecoin paywall (EURC / USDT0 / USDC)
const challenge = await client.getPaymentChallenge({ prompt: "Summarize CAP-87", asset: "USDT0" });
const paid = await client.payAndInfer({ prompt: "Summarize CAP-87", asset: "USDT0", mode: "agent-sim" });
// Or prepare an unsigned tx for Varial signAuthEntry():
const unsigned = await client.prepareX402Tx({ asset: "USDC", payer: "G..." });

// 2. MPP pay-per-token streaming payment channel (0 on-chain txs mid-stream)
const channel = await client.getChannelState();
const stream = await client.streamInference({
  prompt: "Explain one-way channels on Soroban",
  onToken: (chunk) => process.stdout.write(chunk.token),
});
const closed = await client.closeChannel(); // settles accumulated balance on-chain in 1 tx
const fresh = await client.deployNewChannel({ amountDecimal: "5.0000000", refundWaitingPeriod: 720 });

// 3. CAP-84 omnibus vault, W... provisioning & Varial-compatible deposit relay
const vault = await client.getVaultSummary();
const agent = await client.provisionAgent({ alias: "research-copilot-01" });
const agents = await client.listAgents();
const depPrep = await client.prepareDepositMuxed({
  from: "G...",
  muxedAddress: agent.muxedAddress,
  asset: "USDC",
  amount: "10.00",
});
const depRes = await client.submitDepositMuxed({
  signedXdr: "<SIGNED_TX_XDR>",
  muxedAddress: agent.muxedAddress,
  asset: "USDC",
  amount: "10.00",
});

// 4. Post-quantum ML-DSA-65 batch payouts (always simulate two-pass first)
const payouts = [{ recipient: "G...", asset: "USDT0" as const, amount: "0.50", subId: "1001" }];
const sim = await client.simulateBatchPayout(payouts);
const exec = await client.executeBatchPayout(payouts);

// 5. Chain-wide x402 / MPP / VaultMux indexer + live WebSocket feed
const stats = await client.getStats();
const { items } = await client.listTransactions({ protocol: "MPP", limit: 25 });
const facilitators = await client.listFacilitators();
const sub = client.subscribeTransactions((tx) => console.log(tx.protocol, tx.amount_decimal, tx.tx_hash));
sub.close();

// Helpers: backend wallet health & Testnet USDT0 auto-faucet
const health = await client.getWalletHealth();
await client.dripTestnetUsdt0({ address: "G..." });
```

See [packages/sdk/README.md](packages/sdk/README.md) for the full SDK guide.

---

## Repository Layout

```text
schrodingers-stash/
├── contracts/          # Rust (soroban-sdk 30.x) — vault_mux, pq_controller, usdt0_token
├── gateway/            # TypeScript (Express) — @x402/stellar + MPP streaming payment gateway
├── indexer/            # TypeScript (Express + pg + ws) — Chain-wide x402/MPP Testnet indexer
├── packages/sdk/       # TypeScript SDK (schrodingers-stash-sdk) published on npm
├── web/                # Next.js 15 (App Router, Tailwind CSS) — 4-view dashboard & explorer
├── supabase/           # Forward Postgres migrations (agents, indexer, facilitators, MPP commitments)
├── scripts/            # Testnet deployment & automated verification scripts
├── render.yaml         # Render Free Tier blueprint (indexer + gateway)
└── docker-compose.yml  # Optional local PostgreSQL orchestration
```

## Tooling & Versions (Protocol 30)
- **Soroban:** `soroban-sdk = "30.0.0"` (resolves to `30.1.0`), `stellar-cli` v30.0.1, target `wasm32v1-none`.
- **Gateway & Web:** `@stellar/stellar-sdk` `^17.5.0`, `@x402/stellar` `^2.35.0`, `@x402/core` `^2.35.0`, `@stellar/mpp` `^0.7.1`, `mppx` `^0.6.29`, `@stellar/varial-sdk` `^7.0.0`, `@noble/post-quantum` `^0.8.1` (`ml_dsa65`).
- **Indexer:** PostgreSQL 16 + Protocol 30 XDR decoding via `@stellar/stellar-sdk` `^17.5.0`.
- **Strict Scope:** No software/Wasm fallback for ML-DSA-65; no chargeback/refund logic.

## Database & Cloud Deployment
- **Supabase Postgres (Free Tier):** Both `gateway/` (`agents`, `mpp_channel_commitments`) and `indexer/` (`indexed_transactions`, `indexer_state`, `known_facilitators`) share the migrations in `supabase/migrations/`:
  - `20261226000001_vaultmux_init.sql`
  - `20261227000001_add_oz_channels_facilitator.sql`
  - `20261227000002_add_mpp_channel.sql`
- **Zero-Cost Hosting:**
  - Database → **Supabase** (Session Pooler `DATABASE_URL`)
  - Frontend (`web/`) → **Vercel**
  - Backend (`gateway/` + `indexer/`) → two **Render** Free Web Services via `render.yaml`
  - Contracts (`contracts/` + `one-way-channel`) → live on **Stellar Testnet**

## On-Chain Guarantees
- **100% On-Chain Settlement:** Every `EURC`, `USDC`, and `USDT0` payment settles directly on **Stellar Testnet (Protocol 30)** via `@x402/stellar` and native Soroban contracts.
- **Real-Time Wallet Monitoring:** `GET /api/v1/health/wallets` (plus startup logs and a top dashboard alert banner) tracks live `XLM`, `EURC`, `USDC`, and `USDT0` balances and trustlines across `CLIENT_PUBLIC_KEY`, `FACILITATOR_PUBLIC_KEY`, and `DEPLOYER_PUBLIC_KEY`.
- **Explicit Signing Separation:** Human-initiated payments use **Varial** (`@stellar/varial-sdk`) for Soroban `signAuthEntry` browser pop-ups; backend execution is gated behind an explicit **Agent-to-Agent Simulation Mode** toggle.
- **Auto-Drip Testnet `USDT0` Faucet:** Connecting a Varial wallet with `< 0.1 USDT0` automatically mints `10.0000000` Testnet `USDT0` via `POST /api/v1/faucet/usdt0` (`stellar:testnet` only, 60s cooldown), and clicking the connected wallet pill exposes a one-click **Add USDT0 Token to Varial** button (`varialSdk.addToken`).
- **Free-Tier Indexer Guardrails:** Configurable via `INDEXER_POLL_INTERVAL_MS` (`15000` local / `30000` Render), `INDEXER_VERIFIED_ONLY` (`true` on Render to skip random heuristic transfers), `INDEXER_MAX_ROWS` (`5000` hard cap, prunes oldest heuristic rows first), `INDEXER_RETENTION_DAYS` (`30`), and `DISABLE_POLLER=true` kill switch.
- **Verified Facilitator Registry:** `GET /v1/facilitators` tracks 6 verified Testnet entries: `x402.org` (Coinbase) signers, **OpenZeppelin Channels Testnet** (`GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN`), our VaultMux vault & facilitator, and our deployed MPP `one-way-channel`.

---

## Quick Start

### 1. Database (Supabase or optional local Docker Postgres)
Live deployments use **Supabase Postgres** via `DATABASE_URL` in `.env`. For a local DB fallback:
```bash
docker compose up -d postgres
```

### 2. Build, Test, and Deploy Contracts to Stellar Testnet
```bash
./scripts/verify-contracts.sh
./scripts/deploy-testnet.sh
```

### 3. Run the Full 6-Step Verification Suite
```bash
./scripts/verify-all.sh
```
Verifies:
1. Supabase tables, OpenZeppelin Channels + MPP channel registry, and zero-mock audit
2. Soroban contract tests (`cargo test`) + `wasm32v1-none` build
3. Gateway Vitest + wallet health + `402` x402 challenge + two-pass ML-DSA simulation + live MPP channel & off-chain streaming (`onChainTxCount=0`)
4. Indexer migrations, Vitest, live Testnet sync, `/v1/stats`, `/v1/facilitators`, and WebSocket handshake
5. Live vault solvency assertion + Next.js typecheck/build + all 5 Playwright E2E tests
6. TypeScript SDK (`packages/sdk`) typecheck, dual ESM/CJS/DTS build, Vitest, and `npm pack --dry-run`

---

## Honest Caveats
- **`USDT0` on Testnet** is a custom SEP-41 contract (`CDU4OV5J...H5C7`) because no official Testnet USDT0 faucet exists; swap `USDT0_CONTRACT_ID` in `.env` for Mainnet.
- **`@stellar/mpp@0.7.1` vs. `@stellar/stellar-sdk@17.5.0`:** `@stellar/mpp@0.7.1` pins `stellar-sdk@^15.1.0` (`js-xdr` v1 methods). To stay on Protocol 30's `stellar-sdk@17.5.0` without downgrading, `gateway/src/services/mpp.ts` uses `mppx/server` (`Store.memory()`) for challenge replay protection paired with a `stellar-sdk@17.5.0` Soroban bridge and atomic Postgres CAS (`mpp_channel_commitments`).
- **MPP smoke test:** Each run of `verify-gateway.sh` calls `stream-demo`, advancing the channel's cumulative commitment by `0.0080000 USDT0` out of the `5.0000000 USDT0` funded channel (`verify-all.sh` intentionally does **not** auto-close the channel).
- **Zero live external MPP traffic** currently exists on Stellar Testnet; `/explorer` honestly displays `0 MPP transactions` until the channel is closed or external MPP traffic appears.
- **Facilitator registry:** Includes `x402.org` (Coinbase), OpenZeppelin Channels Testnet, VaultMux, and our MPP channel. Rail402 (DNS failed) and Vellar (`503`) are not auto-registered.
- **Recipient activation & trustlines (`EURC` / `USDC`):** Classic Stellar assets require the recipient `G...` address to be funded on Testnet (via Friendbot) **and** hold a trustline for `EURC` or `USDC` before receiving payouts; otherwise `vault_mux` safely **quarantines** that payout (`payout_quarantined`) instead of reverting the batch. Pure SEP-41 `USDT0` does not require a trustline.
- **Varial browser wallet `deposit_muxed` relay:** Because Varial's current extension XDR parser hangs on CAP-84 `W...` / nested sub-invocation auth entries, `/vault` deposits use a verified 2-step relay (Varial signs a flat `token.transfer` to the backend relay, and the gateway immediately executes `vault_mux.deposit_muxed` on Testnet).
- **Live AI responses:** Set `GEMINI_API_KEY` (and optional `GEMINI_MODEL=gemini-3.5-flash-lite`) in `.env` for real variable-token AI responses on `/api/v1/ai-inference` and `/api/v1/mpp/stream-demo`.
- **Render Free Tier** sleeps idle web services after 15 minutes (~30–60s cold start on wake).

---

## Builder Integration Guide (Direct REST / CLI)

### 1. Protect Your API with HTTP 402 (`x402` + `MPP`)
```bash
# Step 1: Unpaid request -> HTTP 402 challenge
curl -i -X POST http://localhost:3001/api/v1/ai-inference \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Summarize Protocol 30 CAP-87"}'

# Step 2: Retry with base64-encoded PAYMENT-SIGNATURE (signed Soroban auth-entry tx XDR)
curl -i -X POST http://localhost:3001/api/v1/ai-inference \
  -H "Content-Type: application/json" \
  -H "PAYMENT-SIGNATURE: <BASE64_X402_ENVELOPE>" \
  -d '{"prompt":"Summarize Protocol 30 CAP-87"}'
```

### 2. Provision Per-Tenant CAP-84 `W...` Deposit Addresses
```bash
curl -X POST http://localhost:3001/api/v1/agents \
  -H "Content-Type: application/json" \
  -d '{"alias":"my-ai-agent"}'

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

curl http://localhost:3001/api/v1/vault/summary
```

### 4. Execute Post-Quantum ML-DSA-65 Batch Payouts (`pq_controller`)
> **Before sending `EURC` or `USDC` payouts to a recipient `G...` address:**
> 1. Make sure the recipient account is activated on Stellar Testnet (`https://friendbot.stellar.org?addr=<G_ADDR>`).
> 2. Add the asset trustline in the recipient's wallet (`USDC` issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, `EURC` issuer: `GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO`).
> 3. Make sure the source `SUB_ID` holds sufficient `virtual_balances` for that asset (fund it via `/vault` or `deposit_muxed`).
>
> *If a recipient is missing a trustline or a `SUB_ID` has insufficient balance, `vault_mux` keeps the batch running and safely quarantines that item (`payout_quarantined`) instead of reverting the whole batch. Pure SEP-41 `USDT0` does not require a trustline.*

```bash
# Free two-pass Soroban RPC simulation (allocates CAP-87 CPU budget)
curl -X POST http://localhost:3001/api/v1/payouts/simulate \
  -H "Content-Type: application/json" \
  -d '{"payouts":[{"recipient":"<G_OR_C_ADDR>","asset":"USDT0","amount":"0.50","subId":"1001"}]}'

# Live on-chain execution (submits via DEPLOYER_SECRET_KEY fee-payer, up to 10 recipients)
curl -X POST http://localhost:3001/api/v1/payouts/execute \
  -H "Content-Type: application/json" \
  -d '{"payouts":[{"recipient":"<G_OR_C_ADDR>","asset":"USDT0","amount":"0.50","subId":"1001"}]}'
```

### 5. Subscribe to the Chain-Wide Indexer
```bash
curl "http://localhost:3002/v1/transactions?protocol=x402&asset=USDT0&limit=50"
curl http://localhost:3002/v1/stats
curl http://localhost:3002/v1/facilitators
curl http://localhost:3002/v1/agents/1001
curl -N http://localhost:3002/v1/stream   # SSE (or WebSocket at ws://localhost:3002/ws)
```

---

## Modules & Endpoints

### Gateway (`http://localhost:3001`)
- `POST /api/v1/ai-inference` — Protected HTTP 402 endpoint returning `PAYMENT-REQUIRED` (x402 v2) and `WWW-Authenticate: Payment` (MPP) headers.
- `POST /api/v1/playground/prepare-tx` — Builds unsigned Soroban transfer tx for Varial `signAuthEntry`.
- `GET /api/v1/mpp/channel` — Live on-chain `one-way-channel` state & latest cumulative commitment.
- `POST /api/v1/ai-inference/stream` — Metered pay-per-token SSE stream (`intent="channel"`).
- `POST /api/v1/mpp/stream-demo` — Agent-to-Agent MPP streaming demo (`0` on-chain txs mid-stream).
- `POST /api/v1/mpp/close` — Settles and closes the MPP channel on Stellar Testnet in 1 tx.
- `POST /api/v1/faucet/usdt0` — Testnet-only auto-faucet (`10 USDT0` if balance `< 0.1 USDT0`, 60s cooldown).
- `GET /api/v1/health/wallets` — Live backend wallet balance & trustline health check.
- `POST /api/v1/agents` / `GET /api/v1/agents` — CAP-84 `W...` agent provisioning & balances.
- `GET /api/v1/vault/summary` — Master `W...` address, balances, liabilities, contract IDs, and nonce.
- `POST /api/v1/payouts/simulate` / `POST /api/v1/payouts/execute` — Two-pass ML-DSA-65 batch payouts.

### Indexer (`http://localhost:3002`)
- `GET /v1/transactions?protocol=&asset=&confidence=&subId=` — Filtered Testnet event ledger.
- `GET /v1/stats` — Aggregated counts, volumes, ML-DSA verified count, latest ledger.
- `GET /v1/facilitators` — Verified x402 / MPP / VaultMux facilitator registry.
- `GET /v1/agents/:subId` — Per-tenant virtual balance & transaction history.
- `WS /ws` & `GET /v1/stream` (SSE) — Real-time live event broadcast.

### Dashboard (`http://localhost:3000`)
1. `/` — **Paywall Playground** (`x402 Per-Request` + `Pay-Per-Token Stream (MPP)`)
2. `/explorer` — **Chain-Wide x402 / MPP Explorer**
3. `/vault` — **CAP-84 Shared Muxed Vault Dashboard**
4. `/payouts` — **ML-DSA-65 Batched Payout Console**
