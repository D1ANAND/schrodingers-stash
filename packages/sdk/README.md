# schrodingers-stash-sdk

A simple TypeScript SDK for **Schrödinger's Stash** — pay-per-request APIs, pay-per-token streaming, shared agent vaults, quantum-safe payouts, and a live payment explorer on **Stellar Testnet (Protocol 30)**.

No heavy dependencies. Works in Node.js, Next.js, and modern browsers (ESM + CJS + full TypeScript types).

## Install

```bash
npm install schrodingers-stash-sdk
```

## Quick Start

Create one client pointing to your Schrödinger's Stash gateway and indexer URLs:

```ts
import { SchrodingersStashClient } from "schrodingers-stash-sdk";

const stash = new SchrodingersStashClient({
  gatewayUrl: "https://schrodingers-stash-gateway.onrender.com", // or http://localhost:3001
  indexerUrl: "https://schrodingers-stash-indexer.onrender.com", // or http://localhost:3002
});
```

---

## What You Can Do

### 1. Paid API calls (`x402` in `USDT0`, `USDC`, or `EURC`)
Charge per API request using HTTP 402. Every payment settles on Stellar Testnet.

```ts
// See the HTTP 402 price and payment details
const challenge = await stash.getPaymentChallenge({
  prompt: "Summarize Protocol 30",
  asset: "USDT0",
});

// Pay using the gateway's Testnet agent wallet and unlock the response
const result = await stash.payAndInfer({
  prompt: "Summarize Protocol 30",
  asset: "USDT0",
  mode: "agent-sim",
});
console.log(result.receipt?.transaction, result.payload);
```

To pay from a user's browser wallet (like Varial), call `stash.prepareX402Tx({ asset: "USDC", payer: "G..." })`, have the user sign the auth entry, and pass it in `payAndInfer({ mode: "signature", paymentSignature })`.

### 2. Pay-Per-Token Streaming (`MPP` Payment Channels)
Stream AI tokens while paying off-chain with zero gas fees per chunk, then settle on-chain in a single transaction.

```ts
// Check the live payment channel balance
const channel = await stash.getChannelState();
console.log(channel.channelId, channel.balanceDecimal);

// Stream tokens (0 on-chain transactions during the stream)
const stream = await stash.streamInference({
  prompt: "Explain payment channels on Stellar",
  onToken: (chunk) => process.stdout.write(chunk.token),
});

// Settle and close the channel on-chain in 1 transaction
const closed = await stash.closeChannel();
console.log("Closed (Horizon Testnet):", closed.explorerUrl);

// Need to test again after closing? Deploy & fund a fresh channel in 1 call (Testnet)
const fresh = await stash.deployNewChannel({
  amountDecimal: "5.0000000",
  refundWaitingPeriod: 720,
});
console.log("New channel:", fresh.channelId, fresh.explorerUrl);
```

*Both `payAndInfer()` and `streamInference()` return live Gemini AI responses when the gateway has `GEMINI_API_KEY` set, and every `explorerUrl` links directly to Horizon Testnet.*

### 3. Shared Vault & Agent Deposit Addresses (`CAP-84`)
Give every user or AI agent its own `W...` deposit address inside one shared Soroban vault.

```ts
const vault = await stash.getVaultSummary();
console.log("Master vault:", vault.masterMuxedAddress);

const agent = await stash.provisionAgent({ alias: "my-agent" });
console.log("Agent W... address:", agent.muxedAddress, "sub_id:", agent.subId);

const allAgents = await stash.listAgents();

// Fund an agent sub-account (Varial-compatible 2-step relay)
const prepared = await stash.prepareDepositMuxed({
  from: "G...", // sender wallet address
  muxedAddress: agent.muxedAddress,
  asset: "USDC",
  amount: "10.00",
});
// Sign prepared.unsignedTxXdr's auth entry (signAuthEntry), then relay deposit_muxed:
const deposit = await stash.submitDepositMuxed({
  signedXdr: "<SIGNED_TX_XDR>",
  muxedAddress: agent.muxedAddress,
  asset: "USDC",
  amount: "10.00",
});
console.log("deposit_muxed:", deposit.explorerUrl, "transfer:", deposit.transferExplorerUrl);
```

### 4. Quantum-Safe Batch Payouts (`ML-DSA-65`)
Send payouts to up to 10 recipients at once using Stellar Protocol 30 native `ML-DSA-65` signatures.

```ts
const payouts = [
  { recipient: "G...", asset: "USDT0" as const, amount: "1.00", subId: "1001" },
  { recipient: "G...", asset: "USDT0" as const, amount: "0.50", subId: "1002" },
];

// Always simulate first (free, measures CPU needed for ML-DSA-65)
const sim = await stash.simulateBatchPayout(payouts);

// Execute the payout batch on Stellar Testnet
const tx = await stash.executeBatchPayout(payouts);
console.log("View tx (Horizon Testnet):", tx.explorerUrl);
```

*Note: Recipients of `EURC` or `USDC` must be activated on Stellar Testnet (Friendbot) and hold a trustline for that asset; otherwise `vault_mux` safely quarantines that item instead of reverting the batch. `USDT0` (SEP-41) requires no trustline.*

### 5. Live Transaction Explorer & WebSocket Feed
Query indexed `x402`, `MPP`, and `VaultMux` payments or listen live.

```ts
const stats = await stash.getStats();
const { items } = await stash.listTransactions({ protocol: "x402", limit: 20 });
const facilitators = await stash.listFacilitators();

const feed = stash.subscribeTransactions((tx) => {
  console.log("New payment:", tx.protocol, tx.amount_decimal, tx.asset_symbol);
});

// Stop listening later:
feed.close();
```

### 6. Helpful Testnet Utilities

```ts
// Check if backend Testnet wallets have enough XLM / EURC / USDC / USDT0
const health = await stash.getWalletHealth();

// Auto-drip 10 Testnet USDT0 to a wallet if it holds less than 0.1 USDT0
const drip = await stash.dripTestnetUsdt0({ address: "G..." });
```

## Links
- Live Demo: https://schrodingers-stash.vercel.app
- Live Gateway: https://schrodingers-stash-gateway.onrender.com/health
- Live Indexer: https://schrodingers-stash-indexer.onrender.com/health
- GitHub: https://github.com/D1ANAND/schrodingers-stash
- Network: Stellar Testnet (Protocol 30)

## License
MIT
