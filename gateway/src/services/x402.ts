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
  xdr,
} from "@stellar/stellar-sdk";
import { ExactStellarScheme as ServerExactStellarScheme } from "@x402/stellar/exact/server";
import { ExactStellarScheme as ClientExactStellarScheme } from "@x402/stellar/exact/client";
import { ExactStellarScheme as FacilitatorExactStellarScheme } from "@x402/stellar/exact/facilitator";
import { createEd25519Signer } from "@x402/stellar";
import { config } from "../config.js";
import { decodeMuxedContractId, getMasterMuxedAddress } from "./agents.js";
import type { SupportedAsset } from "../types.js";

export interface VaultMuxAcceptOption {
  scheme: "exact";
  network: "stellar:testnet";
  asset: string;
  assetCode: SupportedAsset;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    areFeesSponsored: boolean;
    ledgerTtl: number;
    vaultContractId: string;
  };
}

export interface PaymentRequiredPayload {
  x402Version: 2;
  error: string;
  resource: {
    url: string;
    description: string;
    mimeType: string;
  };
  accepts: VaultMuxAcceptOption[];
}

export interface SettlementReceipt {
  success: boolean;
  transaction: string;
  network: string;
  asset: SupportedAsset;
  amount: string;
  payTo: string;
  payer: string;
  ledgerSequence: number;
  mode: "stellar-testnet";
  settledAt: string;
}

export const x402ServerScheme = new ServerExactStellarScheme();

function getAssetContractId(symbol: SupportedAsset): string {
  const configured = config.assets[symbol].contractId;
  if (!configured || !StrKey.isValidContract(configured)) {
    throw new Error(`${symbol}_CONTRACT_ID is not configured with a valid C... contract ID in .env`);
  }
  return configured;
}

export function buildPaymentRequired(resourceUrl: string): PaymentRequiredPayload {
  const payTo = getMasterMuxedAddress();
  const assets: SupportedAsset[] = ["EURC", "USDT0", "USDC"];
  const accepts: VaultMuxAcceptOption[] = assets.map((code) => ({
    scheme: "exact",
    network: config.caip2Network,
    asset: getAssetContractId(code),
    assetCode: code,
    amount: config.assets[code].priceAmountRaw,
    payTo,
    maxTimeoutSeconds: config.ledgerTtl * 5, // ~12 ledgers at 5s/ledger = 60s
    extra: {
      areFeesSponsored: true,
      ledgerTtl: config.ledgerTtl,
      vaultContractId: config.vaultContractId,
    },
  }));

  return {
    x402Version: 2,
    error: "Payment required to access AI inference endpoint",
    resource: {
      url: resourceUrl,
      description: "VaultMux Quantum-Safe AI Inference API",
      mimeType: "application/json",
    },
    accepts,
  };
}

export function encodePaymentRequiredHeader(payload: PaymentRequiredPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

export function buildMppWwwAuthenticateHeader(payload: PaymentRequiredPayload): string {
  const challengeId = crypto.randomBytes(12).toString("hex");
  const primary = payload.accepts[0];
  const acceptedAssets = payload.accepts.map((a) => `${a.assetCode}:${a.amount}`).join(",");
  return `Payment id="${challengeId}", realm="vaultmux-stellar-testnet", scheme="exact", network="stellar:testnet", destination="${primary.payTo}", assets="${acceptedAssets}", ttl_ledgers="${config.ledgerTtl}", sponsored="true"`;
}

/**
 * Verify and settle an x402 v2 PAYMENT-SIGNATURE header **100% on-chain** on Stellar Testnet.
 * Zero off-chain fallback — every EURC, USDC, and USDT0 payment MUST carry a valid signed
 * Soroban transaction verified and settled by `@x402/stellar` ExactStellarScheme facilitator.
 */
export async function verifyAndSettlePayment(
  paymentSignatureHeader: string,
  resourceUrl: string
): Promise<SettlementReceipt> {
  if (!config.facilitatorSecretKey || !StrKey.isValidEd25519SecretSeed(config.facilitatorSecretKey)) {
    throw new Error("FACILITATOR_SECRET_KEY is not configured; cannot settle on-chain.");
  }

  let decoded: {
    x402Version?: number;
    scheme?: string;
    network?: string;
    accepted?: Partial<VaultMuxAcceptOption>;
    payload?: {
      transaction?: string;
      asset?: SupportedAsset;
      payer?: string;
    };
  };

  try {
    const rawJson = Buffer.from(paymentSignatureHeader, "base64").toString("utf8");
    decoded = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid PAYMENT-SIGNATURE encoding (expected base64 JSON)");
  }

  if (!decoded || typeof decoded !== "object" || !decoded.payload?.transaction) {
    throw new Error(
      "Off-chain auth fallback is disabled. PAYMENT-SIGNATURE must contain a signed Soroban transaction XDR for on-chain settlement."
    );
  }

  const required = buildPaymentRequired(resourceUrl);
  const selectedAsset: SupportedAsset =
    (decoded.accepted?.assetCode as SupportedAsset) ||
    decoded.payload.asset ||
    "USDC";

  if (!["EURC", "USDT0", "USDC"].includes(selectedAsset)) {
    throw new Error(`Unsupported payment asset: ${selectedAsset}`);
  }

  const matchingReq = required.accepts.find((a) => a.assetCode === selectedAsset)!;
  const facilitatorSigner = createEd25519Signer(config.facilitatorSecretKey, config.caip2Network);
  const facilitator = new FacilitatorExactStellarScheme([facilitatorSigner], {
    rpcConfig: { url: config.rpcUrl },
    areFeesSponsored: true,
    // Official Testnet USDC/EURC SAC simulations can exceed the SDK's default 50,000 stroop ceiling.
    maxTransactionFeeStroops: 5_000_000,
    // Bid above default 100 stroops so settlements aren't evicted during congested Testnet ledgers (~0.001 XLM).
    inclusionFeeStroops: 10_000,
  });

  // @x402/stellar v2.35.0 validates transferEvent.to against the base C... contract address.
  const facilitatorReq = StrKey.isValidMuxedContract(matchingReq.payTo)
    ? { ...matchingReq, payTo: decodeMuxedContractId(matchingReq.payTo).contractId }
    : matchingReq;

  const x402Payload = {
    x402Version: 2 as const,
    resource: required.resource,
    accepted: facilitatorReq,
    payload: { transaction: decoded.payload.transaction },
  };

  const verifyRes = await facilitator.verify(x402Payload, facilitatorReq);
  if (!verifyRes.isValid) {
    throw new Error(`On-chain x402 verification failed: ${verifyRes.invalidReason || "invalid signature"}`);
  }

  const settleRes = await facilitator.settle(x402Payload, facilitatorReq);
  if (!settleRes.success) {
    const detail = [settleRes.errorReason || "settlement rejected", settleRes.errorMessage, settleRes.transaction ? `tx=${settleRes.transaction}` : ""]
      .filter(Boolean)
      .join(" | ");
    console.error("[x402:settle] failed:", detail);
    throw new Error(`On-chain x402 settlement failed: ${detail}`);
  }

  // Fetch confirmed ledger sequence from Stellar Testnet RPC for accurate indexing.
  let ledgerSequence = 0;
  try {
    const server = new rpc.Server(config.rpcUrl);
    const txInfo = await server.getTransaction(settleRes.transaction);
    if (txInfo.status === "SUCCESS") {
      ledgerSequence = txInfo.ledger;
    }
  } catch {
    ledgerSequence = 0;
  }

  return {
    success: true,
    transaction: settleRes.transaction,
    network: config.caip2Network,
    asset: selectedAsset,
    amount: matchingReq.amount,
    payTo: matchingReq.payTo,
    payer: verifyRes.payer || decoded.payload.payer || "unknown",
    ledgerSequence,
    mode: "stellar-testnet",
    settledAt: new Date().toISOString(),
  };
}

/**
 * Autonomous Agent-to-Agent Simulation signer (explicit opt-in mode only).
 * Always builds a genuine on-chain `@x402/stellar` auth-entry transaction signed by
 * `CLIENT_SECRET_KEY`. Throws clearly if missing key, trustline, or balance — NEVER falls back off-chain.
 */
export async function createAgentSimulationPaymentSignature(
  asset: SupportedAsset,
  resourceUrl: string
): Promise<{ paymentSignature: string; payer: string; mode: "stellar-testnet-x402" }> {
  if (!config.clientSecretKey || !StrKey.isValidEd25519SecretSeed(config.clientSecretKey)) {
    throw new Error(
      "CLIENT_SECRET_KEY is not configured in .env. Restore it for Agent-to-Agent Simulation mode, or connect Varial/Freighter browser wallet instead."
    );
  }

  const required = buildPaymentRequired(resourceUrl);
  const matchingReq = required.accepts.find((a) => a.assetCode === asset);
  if (!matchingReq) {
    throw new Error(`Unsupported asset: ${asset}`);
  }

  const clientKp = Keypair.fromSecret(config.clientSecretKey);
  const clientSigner = createEd25519Signer(config.clientSecretKey, config.caip2Network);
  const clientScheme = new ClientExactStellarScheme(clientSigner, { url: config.rpcUrl });
  const clientReq = StrKey.isValidMuxedContract(matchingReq.payTo)
    ? { ...matchingReq, payTo: decodeMuxedContractId(matchingReq.payTo).contractId }
    : matchingReq;

  const created = await clientScheme.createPaymentPayload(2, clientReq);
  const envelope = {
    x402Version: 2,
    scheme: "exact",
    network: config.caip2Network,
    accepted: matchingReq,
    payload: {
      ...(created.payload as Record<string, unknown>),
      asset,
      payer: clientKp.publicKey(),
    },
  };

  return {
    paymentSignature: Buffer.from(JSON.stringify(envelope), "utf8").toString("base64"),
    payer: clientKp.publicKey(),
    mode: "stellar-testnet-x402",
  };
}

/**
 * Build and simulate an unsigned Soroban token transfer transaction for a browser
 * wallet (Varial / Freighter) to authorize via SEP-43 `signAuthEntry`.
 */
export async function prepareUnsignedX402Tx(
  asset: SupportedAsset,
  payerAddress: string,
  resourceUrl: string
): Promise<{
  unsignedTxXdr: string;
  validUntilLedgerSeq: number;
  networkPassphrase: string;
  accepted: VaultMuxAcceptOption;
}> {
  if (!StrKey.isValidEd25519PublicKey(payerAddress)) {
    throw new Error("Invalid Stellar public key for browser wallet payer");
  }
  const required = buildPaymentRequired(resourceUrl);
  const matchingReq = required.accepts.find((a) => a.assetCode === asset);
  if (!matchingReq) {
    throw new Error(`Unsupported asset: ${asset}`);
  }
  const assetContractId = getAssetContractId(asset);
  const server = new rpc.Server(config.rpcUrl);
  const latest = await server.getLatestLedger();
  const validUntilLedgerSeq = latest.sequence + config.ledgerTtl;

  // @x402/stellar requires:
  //   1. tx.source !== facilitator (avoids invalid_exact_stellar_payload_unsafe_tx_or_op_source)
  //   2. tx.source !== payer (forces sorobanCredentialsAddress instead of sorobanCredentialsSourceAccount,
  //      avoiding invalid_exact_stellar_payload_unsupported_credential_type).
  // The facilitator rebuilds the tx with its own sourceAccount and wraps fees during settle().
  const placeholderAccount = new Account(Keypair.random().publicKey(), "0");

  const destinationBase = StrKey.isValidMuxedContract(matchingReq.payTo)
    ? decodeMuxedContractId(matchingReq.payTo).contractId
    : matchingReq.payTo;

  const tokenContract = new Contract(assetContractId);
  const tx = new TransactionBuilder(placeholderAccount, {
    fee: "10000",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      tokenContract.call(
        "transfer",
        new Address(payerAddress).toScVal(),
        new Address(destinationBase).toScVal(),
        nativeToScVal(BigInt(matchingReq.amount), { type: "i128" })
      )
    )
    .setTimeout(config.ledgerTtl * 5)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed (ensure wallet has ${asset} trustline & balance): ${sim.error}`);
  }

  const assembled = rpc.assembleTransaction(tx, sim).build();
  return {
    unsignedTxXdr: assembled.toXDR(),
    validUntilLedgerSeq,
    networkPassphrase: config.networkPassphrase,
    accepted: matchingReq,
  };
}

/**
 * Notify the indexer service for immediate WS/SSE broadcast after confirmed on-chain settlement.
 */
export async function notifyIndexer(receipt: SettlementReceipt): Promise<void> {
  try {
    await fetch(`${config.indexerUrl}/v1/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tx_hash: receipt.transaction,
        event_index: 0,
        ledger_sequence: receipt.ledgerSequence,
        protocol: "x402",
        confidence: "verified",
        event_type: "transfer",
        asset_symbol: receipt.asset,
        asset_contract: getAssetContractId(receipt.asset),
        amount_raw: receipt.amount,
        amount_decimal: (Number(receipt.amount) / 1e7).toFixed(7),
        from_address: receipt.payer,
        to_address: config.vaultContractId || null,
        to_muxed_address: receipt.payTo,
        sub_id: config.vaultMasterSubId,
        fee_payer:
          config.facilitatorSecretKey && StrKey.isValidEd25519SecretSeed(config.facilitatorSecretKey)
            ? Keypair.fromSecret(config.facilitatorSecretKey).publicKey()
            : null,
        mldsa_verified: false,
        raw_metadata: {
          mode: receipt.mode,
          facilitator: "vaultmux-gateway",
          endpoint: "/api/v1/ai-inference",
        },
      }),
    });
  } catch {
    // Indexer may not be running in isolated gateway tests.
  }
}

export function decodeXdrSanity(base64Xdr: string): boolean {
  try {
    xdr.TransactionEnvelope.fromXDR(base64Xdr, "base64");
    return true;
  } catch {
    return false;
  }
}
