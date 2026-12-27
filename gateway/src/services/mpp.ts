import crypto from "node:crypto";
import {
  Account,
  Address,
  Contract,
  Keypair,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { Store } from "mppx/server";
import { config } from "../config.js";
import { pool } from "../db/pool.js";

// Single-process atomic CAS store from mppx/server, paired with Postgres conditional UPDATE CAS
// (`mpp_channel_commitments`) so cumulative commitments remain monotonic across restarts.
const mppStore = Store.memory();

const ALL_ZEROS = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const DEFAULT_FEE = "10000";

export interface MppChannelState {
  channelId: string;
  network: string;
  token: string;
  assetSymbol: string;
  from: string;
  to: string;
  balanceRaw: string;
  balanceDecimal: string;
  refundWaitingPeriod: number;
  closeEffectiveAtLedger: number | null;
  currentLedger: number;
  latestCumulativeRaw: string;
  latestCumulativeDecimal: string;
  latestSignatureHex: string | null;
  latestClosedTxHash: string | null;
  latestUpdatedAt: string | null;
  chunkPriceRaw: string;
  chunkPriceDecimal: string;
  status: "open" | "closing" | "closed";
  explorerUrl: string;
  labUrl: string;
}

export interface MppStreamChunk {
  index: number;
  token: string;
  textSoFar: string;
  tokensGenerated: number;
  chunkCostRaw: string;
  chunkCostDecimal: string;
  cumulativeRaw: string;
  cumulativeDecimal: string;
  commitmentSignatureHex: string;
  onChainTxCount: number;
  verifiedVia: string;
}

export interface MppChallenge {
  id: string;
  scheme: "mpp";
  method: "stellar";
  intent: "channel";
  network: string;
  channel: string;
  currency: string;
  assetSymbol: string;
  amount: string;
  amountDecimal: string;
  cumulativeAmount: string;
  cumulativeDecimal: string;
  realm: string;
  expires: string;
}

function formatStroops(raw: bigint, decimals = 7): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const unit = 10n ** BigInt(decimals);
  const whole = abs / unit;
  const frac = (abs % unit).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

function resolveAssetSymbol(contractId: string): string {
  for (const sym of ["EURC", "USDT0", "USDC"] as const) {
    if (config.assets[sym].contractId && config.assets[sym].contractId === contractId) {
      return sym;
    }
  }
  return "TOKEN";
}

function assertMppConfigured() {
  if (!config.mppChannelContractId || !StrKey.isValidContract(config.mppChannelContractId)) {
    throw new Error("MPP_CHANNEL_CONTRACT_ID is not configured in .env");
  }
  if (
    !config.mppCommitmentPublicKey ||
    !StrKey.isValidEd25519PublicKey(config.mppCommitmentPublicKey)
  ) {
    throw new Error("MPP_COMMITMENT_PUBLIC_KEY is not configured in .env");
  }
}

async function simulateGetter(
  server: rpc.Server,
  channelId: string,
  fnName: string,
  ...args: xdr.ScVal[]
): Promise<unknown> {
  const contract = new Contract(channelId);
  const account = new Account(ALL_ZEROS, "0");
  const tx = new TransactionBuilder(account, {
    fee: DEFAULT_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(contract.call(fnName, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    const errText = "error" in sim ? String(sim.error) : "missing return value";
    throw new Error(`Failed to simulate ${fnName} on MPP channel ${channelId}: ${errText}`);
  }
  return scValToNative(sim.result.retval);
}

/**
 * Protocol 30 / @stellar/stellar-sdk v17.5+ reader for CloseEffectiveAtLedger
 * inside the one-way-channel contract's instance storage.
 * (Avoids @stellar/mpp@0.7.1's internal js-xdr v15 `.switch()` / `.u32()` calls.)
 */
async function readCloseEffectiveAtLedgerV17(
  server: rpc.Server,
  channelId: string
): Promise<number | null> {
  try {
    const instanceKey = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(channelId).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      })
    );
    const resp = await server.getLedgerEntries(instanceKey);
    if (!resp.entries || resp.entries.length === 0) return null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entryVal = resp.entries[0].val as any;
    const storage =
      entryVal?.contractData?.val?.instance?.storage ??
      entryVal?.contractData?.()?.val?.()?.instance?.()?.storage?.() ??
      [];
    for (const item of storage) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const k = item.key as any;
      if (k?.type === "scvVec" && Array.isArray(k.vec) && k.vec.length === 1) {
        const sym = k.vec[0]?.sym;
        const name =
          typeof sym === "string"
            ? sym
            : sym instanceof Uint8Array
              ? Buffer.from(sym).toString("utf8")
              : sym?.value instanceof Uint8Array
                ? Buffer.from(sym.value).toString("utf8")
                : "";
        if (name === "CloseEffectiveAtLedger") {
          return Number(scValToNative(item.val));
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function readPersistedCommitment(channelId: string): Promise<{
  cumulativeRaw: bigint;
  signatureHex: string | null;
  closedTxHash: string | null;
  updatedAt: string | null;
}> {
  const res = await pool.query(
    `SELECT cumulative_raw::text, signature_hex, closed_tx_hash, updated_at
     FROM mpp_channel_commitments
     WHERE channel_id = $1`,
    [channelId]
  );
  if (res.rowCount === 0) {
    return { cumulativeRaw: 0n, signatureHex: null, closedTxHash: null, updatedAt: null };
  }
  const row = res.rows[0];
  return {
    cumulativeRaw: BigInt(row.cumulative_raw || "0"),
    signatureHex: row.signature_hex ?? null,
    closedTxHash: row.closed_tx_hash ?? null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/**
 * Atomic compare-and-set persistence in Postgres: only advances cumulative_raw if strictly greater.
 */
async function persistCommitmentCas(
  channelId: string,
  cumulativeRaw: bigint,
  signatureHex: string
): Promise<boolean> {
  const res = await pool.query(
    `INSERT INTO mpp_channel_commitments (channel_id, cumulative_raw, signature_hex, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (channel_id) DO UPDATE SET
       cumulative_raw = EXCLUDED.cumulative_raw,
       signature_hex = EXCLUDED.signature_hex,
       updated_at = NOW()
     WHERE EXCLUDED.cumulative_raw > mpp_channel_commitments.cumulative_raw
     RETURNING channel_id`,
    [channelId, cumulativeRaw.toString(), signatureHex]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Read live on-chain state of the deployed Stellar MPP one-way-channel contract.
 */
export async function getMppChannelState(): Promise<MppChannelState> {
  assertMppConfigured();
  const channelId = config.mppChannelContractId;
  const server = new rpc.Server(config.rpcUrl);

  const [balanceVal, waitingVal, tokenVal, fromVal, toVal, closeAt, latestLedger, persisted] =
    await Promise.all([
      simulateGetter(server, channelId, "balance"),
      simulateGetter(server, channelId, "refund_waiting_period"),
      simulateGetter(server, channelId, "token"),
      simulateGetter(server, channelId, "from"),
      simulateGetter(server, channelId, "to"),
      readCloseEffectiveAtLedgerV17(server, channelId),
      server.getLatestLedger(),
      readPersistedCommitment(channelId),
    ]);

  const balanceRaw = BigInt(String(balanceVal ?? "0"));
  const refundWaitingPeriod = Number(waitingVal ?? 0);
  const token = String(tokenVal);
  const from = String(fromVal);
  const to = String(toVal);
  const currentLedger = latestLedger.sequence;

  const status: MppChannelState["status"] =
    closeAt !== null && currentLedger >= closeAt
      ? "closed"
      : closeAt !== null
        ? "closing"
        : persisted.closedTxHash
          ? "closed"
          : "open";

  return {
    channelId,
    network: config.caip2Network,
    token,
    assetSymbol: resolveAssetSymbol(token),
    from,
    to,
    balanceRaw: balanceRaw.toString(),
    balanceDecimal: formatStroops(balanceRaw),
    refundWaitingPeriod,
    closeEffectiveAtLedger: closeAt,
    currentLedger,
    latestCumulativeRaw: persisted.cumulativeRaw.toString(),
    latestCumulativeDecimal: formatStroops(persisted.cumulativeRaw),
    latestSignatureHex: persisted.signatureHex,
    latestClosedTxHash: persisted.closedTxHash,
    latestUpdatedAt: persisted.updatedAt,
    chunkPriceRaw: config.mppChunkPriceRaw,
    chunkPriceDecimal: formatStroops(BigInt(config.mppChunkPriceRaw)),
    status,
    explorerUrl: `https://stellar.expert/explorer/testnet/contract/${channelId}`,
    labUrl: `https://lab.stellar.org/r/testnet/contract/${channelId}`,
  };
}

/**
 * Simulate `prepare_commitment(amount)` directly on the deployed one-way-channel contract.
 * Returns the exact Soroban XDR bytes that must be signed with the Ed25519 commitment key.
 */
export async function prepareChannelCommitmentBytes(amountRaw: bigint): Promise<Uint8Array> {
  assertMppConfigured();
  const server = new rpc.Server(config.rpcUrl);
  const raw = await simulateGetter(
    server,
    config.mppChannelContractId,
    "prepare_commitment",
    nativeToScVal(amountRaw, { type: "i128" })
  );
  if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
    return new Uint8Array(raw);
  }
  throw new Error("prepare_commitment did not return raw bytes");
}

/**
 * Build a real HTTP 402 MPP channel challenge + WWW-Authenticate: Payment header.
 */
export async function buildMppChannelChallenge(realm: string): Promise<{
  challenge: MppChallenge;
  wwwAuthenticate: string;
}> {
  assertMppConfigured();
  const persisted = await readPersistedCommitment(config.mppChannelContractId);
  const id = crypto.randomUUID();
  const expires = new Date(Date.now() + 60_000).toISOString();
  const chunkRaw = BigInt(config.mppChunkPriceRaw);

  const challenge: MppChallenge = {
    id,
    scheme: "mpp",
    method: "stellar",
    intent: "channel",
    network: config.caip2Network,
    channel: config.mppChannelContractId,
    currency: config.assets.USDT0.contractId,
    assetSymbol: "USDT0",
    amount: chunkRaw.toString(),
    amountDecimal: formatStroops(chunkRaw),
    cumulativeAmount: persisted.cumulativeRaw.toString(),
    cumulativeDecimal: formatStroops(persisted.cumulativeRaw),
    realm,
    expires,
  };

  // Persist challenge ID in mppx Store for replay protection.
  await mppStore.put(`mpp:challenge:${id}`, {
    issuedAt: new Date().toISOString(),
    channel: challenge.channel,
    expectedMin: (persisted.cumulativeRaw + chunkRaw).toString(),
  });

  const encodedReq = Buffer.from(JSON.stringify(challenge), "utf8").toString("base64url");
  const wwwAuthenticate = `Payment id="${id}", realm="${realm}", method="stellar", intent="channel", request="${encodedReq}", expires="${expires}"`;
  return { challenge, wwwAuthenticate };
}

/**
 * Verify a real off-chain Ed25519 cumulative commitment against Soroban `prepare_commitment`
 * simulation + on-chain balance check + linearizable Postgres CAS update.
 * Zero on-chain transactions are submitted during streaming!
 */
export async function verifyMppCommitmentVoucher(params: {
  amountRaw: bigint;
  signatureHex: string;
  challengeId?: string;
}): Promise<{
  verified: true;
  cumulativeRaw: string;
  cumulativeDecimal: string;
  signatureHex: string;
  remainingBalanceRaw: string;
  remainingBalanceDecimal: string;
}> {
  assertMppConfigured();
  const channelId = config.mppChannelContractId;

  if (!/^[0-9a-fA-F]{128}$/.test(params.signatureHex)) {
    throw new Error("Commitment signature must be a 64-byte (128 hex char) Ed25519 signature");
  }

  // Optional replay guard when tied to an issued HTTP 402 challenge ID.
  if (params.challengeId) {
    const claimed = await mppStore.update(`mpp:challenge:${params.challengeId}`, (curr) => {
      if (curr && typeof curr === "object" && "used" in curr) {
        return { op: "noop", result: "replay" };
      }
      return { op: "set", value: { used: true, usedAt: Date.now() }, result: "ok" };
    });
    if (claimed === "replay") {
      throw new Error("MPP challenge already redeemed (replay rejected)");
    }
  }

  const [state, commitmentBytes] = await Promise.all([
    getMppChannelState(),
    prepareChannelCommitmentBytes(params.amountRaw),
  ]);

  if (state.status === "closed") {
    throw new Error("MPP payment channel is already closed on-chain");
  }

  const balanceRaw = BigInt(state.balanceRaw);
  if (params.amountRaw > balanceRaw) {
    throw new Error(
      `Commitment ${formatStroops(params.amountRaw)} exceeds channel balance ${state.balanceDecimal}`
    );
  }

  const previousCumulative = BigInt(state.latestCumulativeRaw);
  if (params.amountRaw <= previousCumulative) {
    throw new Error(
      `Commitment ${formatStroops(params.amountRaw)} must exceed previous cumulative ${state.latestCumulativeDecimal}`
    );
  }

  const commitmentPub = Keypair.fromPublicKey(config.mppCommitmentPublicKey);
  const sigBytes = Buffer.from(params.signatureHex, "hex");
  const valid = commitmentPub.verify(Buffer.from(commitmentBytes), sigBytes);
  if (!valid) {
    throw new Error("Ed25519 commitment signature verification failed against on-chain prepare_commitment");
  }

  const persistedOk = await persistCommitmentCas(channelId, params.amountRaw, params.signatureHex);
  if (!persistedOk) {
    throw new Error("Concurrent commitment conflict: a higher cumulative amount is already stored");
  }

  const remaining = balanceRaw - params.amountRaw;
  return {
    verified: true,
    cumulativeRaw: params.amountRaw.toString(),
    cumulativeDecimal: formatStroops(params.amountRaw),
    signatureHex: params.signatureHex,
    remainingBalanceRaw: remaining.toString(),
    remainingBalanceDecimal: formatStroops(remaining),
  };
}

/**
 * Parse an incoming `Authorization: Payment ...` credential header carrying base64url JSON:
 * `{ action: "voucher", amount: "<stroops>", signature: "<128-hex>", challengeId?: "<uuid>" }`.
 */
export function parseMppAuthorizationHeader(headerValue: string): {
  amountRaw: bigint;
  signatureHex: string;
  challengeId?: string;
} {
  const match = headerValue.match(/^Payment\s+(.+)$/i);
  if (!match) {
    throw new Error('Authorization header must start with "Payment "');
  }
  const token = match[1].trim();
  const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as {
    amount?: string;
    signature?: string;
    challengeId?: string;
  };
  if (!decoded.amount || !/^\d+$/.test(decoded.amount) || !decoded.signature) {
    throw new Error("Invalid MPP Payment credential payload");
  }
  return {
    amountRaw: BigInt(decoded.amount),
    signatureHex: decoded.signature,
    challengeId: decoded.challengeId,
  };
}

/**
 * Deterministic token generator for metered pay-per-token inference demo.
 */
export function tokenizeInferenceResponse(prompt: string): string[] {
  const snippet = prompt.trim().slice(0, 64);
  const text =
    `Streaming response for "${snippet}": Stellar MPP one-way payment channels meter every token ` +
    `off-chain using cumulative Ed25519 commitments verified via Soroban prepare_commitment simulation. ` +
    `Zero on-chain transactions occur mid-stream, and one close() settles the total balance on Testnet.`;
  return text.split(/(\s+)/).filter((part) => part.length > 0);
}

/**
 * Real Agent-to-Agent MPP streaming demo:
 * For each token chunk, signs a strictly increasing cumulative Ed25519 commitment using
 * `MPP_COMMITMENT_SECRET_KEY` against live on-chain `prepare_commitment` simulation,
 * verifies it server-side via `verifyMppCommitmentVoucher()`, and persists via Postgres CAS.
 */
export async function runMppStreamingDemo(prompt: string): Promise<{
  channelId: string;
  prompt: string;
  fullText: string;
  tokensGenerated: number;
  cumulativeRaw: string;
  cumulativeDecimal: string;
  commitmentSignatureHex: string;
  onChainTxCount: number;
  chunks: MppStreamChunk[];
}> {
  assertMppConfigured();
  if (
    !config.mppCommitmentSecretKey ||
    !StrKey.isValidEd25519SecretSeed(config.mppCommitmentSecretKey)
  ) {
    throw new Error("MPP_COMMITMENT_SECRET_KEY is not configured in .env");
  }

  const signerKp = Keypair.fromSecret(config.mppCommitmentSecretKey);
  const initialState = await getMppChannelState();
  if (initialState.status === "closed") {
    throw new Error("MPP channel is closed on-chain. Deploy/fund a new channel to stream again.");
  }

  const chunkCostRaw = BigInt(config.mppChunkPriceRaw);
  let runningCumulative = BigInt(initialState.latestCumulativeRaw);

  // Group words into 8 readable metered chunks so live simulation + signing completes in ~3-5s.
  const rawTokens = tokenizeInferenceResponse(prompt);
  const groupedChunks: string[] = [];
  const wordsPerChunk = Math.max(1, Math.ceil(rawTokens.length / 8));
  for (let i = 0; i < rawTokens.length; i += wordsPerChunk) {
    groupedChunks.push(rawTokens.slice(i, i + wordsPerChunk).join(""));
  }

  const chunks: MppStreamChunk[] = [];
  let textSoFar = "";
  let lastSigHex = "";

  for (let i = 0; i < groupedChunks.length; i++) {
    const token = groupedChunks[i];
    const nextCumulative = runningCumulative + chunkCostRaw;

    // 1. Client simulates real on-chain `prepare_commitment(nextCumulative)` & signs with Ed25519.
    const commitmentBytes = await prepareChannelCommitmentBytes(nextCumulative);
    const sigHex = Buffer.from(signerKp.sign(Buffer.from(commitmentBytes))).toString("hex");

    // 2. Server verifies signature, monotonicity, balance, and persists via atomic Postgres CAS.
    await verifyMppCommitmentVoucher({ amountRaw: nextCumulative, signatureHex: sigHex });

    runningCumulative = nextCumulative;
    lastSigHex = sigHex;
    textSoFar += token;

    chunks.push({
      index: i,
      token,
      textSoFar,
      tokensGenerated: i + 1,
      chunkCostRaw: chunkCostRaw.toString(),
      chunkCostDecimal: formatStroops(chunkCostRaw),
      cumulativeRaw: runningCumulative.toString(),
      cumulativeDecimal: formatStroops(runningCumulative),
      commitmentSignatureHex: sigHex,
      onChainTxCount: 0,
      verifiedVia: "prepare_commitment + ed25519 + postgres-cas",
    });
  }

  return {
    channelId: config.mppChannelContractId,
    prompt,
    fullText: textSoFar,
    tokensGenerated: chunks.length,
    cumulativeRaw: runningCumulative.toString(),
    cumulativeDecimal: formatStroops(runningCumulative),
    commitmentSignatureHex: lastSigHex,
    onChainTxCount: 0,
    chunks,
  };
}

/**
 * Settle and close the deployed MPP one-way-channel contract on Stellar Testnet
 * using the latest persisted cumulative commitment.
 */
export async function closeMppChannelOnChain(): Promise<{
  channelId: string;
  txHash: string;
  amountRaw: string;
  amountDecimal: string;
  ledgerSequence: number;
  explorerUrl: string;
  labUrl: string;
  closedAt: string;
}> {
  assertMppConfigured();
  if (!config.facilitatorSecretKey || !StrKey.isValidEd25519SecretSeed(config.facilitatorSecretKey)) {
    throw new Error("FACILITATOR_SECRET_KEY is required to submit MPP channel close()");
  }

  const channelId = config.mppChannelContractId;
  const persisted = await readPersistedCommitment(channelId);
  if (persisted.cumulativeRaw <= 0n || !persisted.signatureHex) {
    throw new Error("No off-chain commitment recorded yet. Run a metered stream before closing.");
  }

  const recipientKp = Keypair.fromSecret(config.facilitatorSecretKey);
  const server = new rpc.Server(config.rpcUrl);
  const account = await server.getAccount(recipientKp.publicKey());
  const contract = new Contract(channelId);

  const tx = new TransactionBuilder(account, {
    fee: DEFAULT_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      contract.call(
        "close",
        nativeToScVal(persisted.cumulativeRaw, { type: "i128" }),
        nativeToScVal(Buffer.from(persisted.signatureHex, "hex"), { type: "bytes" })
      )
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`MPP channel close simulation failed: ${sim.error}`);
  }

  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(recipientKp);

  const sent = await server.sendTransaction(assembled);
  if (sent.status === "ERROR") {
    throw new Error(`MPP channel close broadcast failed: ${sent.status}`);
  }

  let ledgerSequence = 0;
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await server.getTransaction(sent.hash);
    if (status.status === "SUCCESS") {
      ledgerSequence = status.ledger;
      break;
    }
    if (status.status === "FAILED") {
      throw new Error(`MPP channel close failed on-chain: ${sent.hash}`);
    }
  }

  await pool.query(
    `UPDATE mpp_channel_commitments SET closed_tx_hash = $2, updated_at = NOW() WHERE channel_id = $1`,
    [channelId, sent.hash]
  );

  // Immediately notify indexer so /explorer classifies the settlement as MPP (verified).
  void fetch(`${config.indexerUrl}/v1/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tx_hash: sent.hash,
      event_index: 0,
      ledger_sequence: ledgerSequence,
      protocol: "MPP",
      confidence: "verified",
      event_type: "channel_close",
      asset_symbol: "USDT0",
      asset_contract: config.assets.USDT0.contractId || "",
      amount_raw: persisted.cumulativeRaw.toString(),
      amount_decimal: formatStroops(persisted.cumulativeRaw),
      from_address: channelId,
      to_address: recipientKp.publicKey(),
      fee_payer: recipientKp.publicKey(),
      mldsa_verified: false,
      raw_metadata: {
        channelId,
        source: "mpp-channel-close",
      },
    }),
  }).catch(() => {});

  return {
    channelId,
    txHash: sent.hash,
    amountRaw: persisted.cumulativeRaw.toString(),
    amountDecimal: formatStroops(persisted.cumulativeRaw),
    ledgerSequence,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
    labUrl: `https://lab.stellar.org/r/testnet/contract/${channelId}`,
    closedAt: new Date().toISOString(),
  };
}
