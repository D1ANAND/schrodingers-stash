import { StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import type {
  AssetRegistryEntry,
  ConfidenceTier,
  FacilitatorRegistryEntry,
  IndexedTransaction,
  ProtocolType,
  RawSorobanEventInput,
} from "../types.js";

export interface ClassifierContext {
  vaultContractId?: string;
  assets: AssetRegistryEntry[];
  facilitators: FacilitatorRegistryEntry[];
}

export function formatRawAmount(raw: bigint, decimals = 7): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const factor = 10n ** BigInt(decimals);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export function safeDecodeScVal(base64Xdr: string): unknown {
  const scVal = xdr.ScVal.fromXDR(base64Xdr, "base64");
  return scValToNative(scVal);
}

export function resolveAssetSymbol(contractId: string, assets: AssetRegistryEntry[]): string {
  const found = assets.find((a) => a.contractId && a.contractId === contractId);
  return found ? found.symbol : "UNKNOWN";
}

function toBigIntString(val: unknown): string {
  if (typeof val === "bigint") return val.toString();
  if (typeof val === "number") return Math.trunc(val).toString();
  if (typeof val === "string" && /^-?\d+$/.test(val)) return val;
  return "0";
}

function toHex(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return Buffer.from(val).toString("hex");
  }
  if (typeof val === "string") return val;
  return null;
}

function encodeMuxedContractId(contractId: string, subId: string | bigint): string {
  const contractBytes = StrKey.decodeContract(contractId);
  const buf = new Uint8Array(40);
  buf.set(contractBytes, 0);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  view.setBigUint64(32, BigInt(subId), false);
  return StrKey.encodeMuxedContract(buf);
}

function decodeMuxedContractId(addr: string): { contractId: string; id: bigint } {
  const raw = StrKey.decodeMuxedContract(addr);
  const contractBytes = raw.slice(0, 32);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const id = view.getBigUint64(32, false);
  return {
    contractId: StrKey.encodeContract(contractBytes),
    id,
  };
}

function tryEncodeMuxed(contractId: string, subId: string | null): string | null {
  if (!contractId || !subId) return null;
  try {
    if (StrKey.isValidContract(contractId)) {
      return encodeMuxedContractId(contractId, subId);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extract sub_id if `addr` is a CAP-84 W... muxed contract address.
 */
export function extractSubIdFromAddress(addr: unknown): {
  baseAddress: string | null;
  muxedAddress: string | null;
  subId: string | null;
} {
  if (typeof addr !== "string" || addr.length === 0) {
    return { baseAddress: null, muxedAddress: null, subId: null };
  }
  try {
    if (StrKey.isValidMuxedContract(addr)) {
      const decoded = decodeMuxedContractId(addr);
      return {
        baseAddress: decoded.contractId,
        muxedAddress: addr,
        subId: decoded.id.toString(),
      };
    }
  } catch {
    // Not a muxed contract address
  }
  return { baseAddress: addr, muxedAddress: null, subId: null };
}

/**
 * Classify protocol & confidence tier using facilitator/contract registries and behavioral heuristics.
 */
export function classifyEvent(params: {
  eventType: string;
  contractId: string;
  feePayer?: string | null;
  memoText?: string | null;
  hasMuxedId: boolean;
  opFunctionName?: string | null;
  ctx: ClassifierContext;
}): { protocol: ProtocolType; confidence: ConfidenceTier } {
  const { eventType, contractId, feePayer, memoText, hasMuxedId, opFunctionName, ctx } = params;

  // 1. Direct VaultMux contract events -> verified VaultMux
  if (
    eventType === "vault_deposit" ||
    eventType === "vault_payout" ||
    eventType === "payout_quarantined" ||
    eventType === "batch_executed" ||
    (ctx.vaultContractId && contractId === ctx.vaultContractId)
  ) {
    return { protocol: "VaultMux", confidence: "verified" };
  }

  // 2. Known facilitator / fee-payer registry -> verified
  if (feePayer) {
    const entry = ctx.facilitators.find((f) => f.address === feePayer);
    if (entry) {
      return { protocol: entry.protocol, confidence: "verified" };
    }
  }

  // 3. Explicit protocol markers in memo/function hints -> verified
  const memoLower = (memoText || "").toLowerCase();
  if (memoLower.includes("x402")) {
    return { protocol: "x402", confidence: "verified" };
  }
  if (memoLower.includes("mpp")) {
    return { protocol: "MPP", confidence: "verified" };
  }

  // 4. Behavioral heuristics: muxed SAC transfer or deposit_muxed invocation
  if (opFunctionName === "deposit_muxed" || opFunctionName === "execute_batch_payout") {
    return { protocol: "VaultMux", confidence: "heuristic" };
  }
  if (eventType === "transfer" && hasMuxedId) {
    // Muxed SAC transfers from sponsored fee-payers are strong x402 micro-payment signals.
    return { protocol: "x402", confidence: "heuristic" };
  }
  if (eventType === "transfer" && feePayer && memoLower.includes("pay")) {
    return { protocol: "MPP", confidence: "heuristic" };
  }

  return { protocol: "x402", confidence: "heuristic" };
}

/**
 * Decode a raw Soroban event (with Protocol 30 CAP-84 `to_muxed_id` support)
 * into an IndexedTransaction row, or null if not relevant.
 */
export function decodeAndClassifyEvent(
  raw: RawSorobanEventInput,
  ctx: ClassifierContext
): IndexedTransaction | null {
  if (!raw.topic || raw.topic.length === 0) return null;

  let decodedTopics: unknown[];
  let decodedValue: unknown;
  try {
    decodedTopics = raw.topic.map((t) => safeDecodeScVal(t));
    decodedValue = safeDecodeScVal(raw.value);
  } catch {
    return null;
  }

  const eventName = typeof decodedTopics[0] === "string" ? decodedTopics[0] : "";

  // Case 1: VaultMux `vault_deposit` event
  if (eventName === "vault_deposit") {
    const assetContract = typeof decodedTopics[1] === "string" ? decodedTopics[1] : "";
    const subId = decodedTopics[2] !== undefined ? toBigIntString(decodedTopics[2]) : null;
    const data = (decodedValue ?? {}) as Record<string, unknown>;
    const amountRaw = toBigIntString(data.amount);
    const fromAddr = typeof data.from === "string" ? data.from : null;
    const muxedAddr = tryEncodeMuxed(raw.contractId, subId);
    const { protocol, confidence } = classifyEvent({
      eventType: eventName,
      contractId: raw.contractId,
      feePayer: raw.feePayer,
      memoText: raw.memoText,
      hasMuxedId: Boolean(subId),
      opFunctionName: raw.opFunctionName,
      ctx,
    });
    return {
      tx_hash: raw.txHash,
      event_index: raw.eventIndex,
      ledger_sequence: raw.ledgerSequence,
      ledger_closed_at: raw.ledgerClosedAt,
      protocol,
      confidence,
      event_type: eventName,
      asset_symbol: resolveAssetSymbol(assetContract, ctx.assets),
      asset_contract: assetContract,
      amount_raw: amountRaw,
      amount_decimal: formatRawAmount(BigInt(amountRaw)),
      from_address: fromAddr,
      to_address: raw.contractId,
      to_muxed_address: muxedAddr,
      sub_id: subId,
      fee_payer: raw.feePayer ?? null,
      batch_id: null,
      mldsa_verified: false,
      raw_metadata: { eventName, topicsCount: decodedTopics.length },
    };
  }

  // Case 2: VaultMux `vault_payout` or `payout_quarantined`
  if (eventName === "vault_payout" || eventName === "payout_quarantined") {
    const batchId = toHex(decodedTopics[1]);
    const data = (decodedValue ?? {}) as Record<string, unknown>;
    const assetContract =
      eventName === "vault_payout" && typeof decodedTopics[2] === "string"
        ? decodedTopics[2]
        : typeof data.asset === "string"
          ? data.asset
          : "";
    const subId = data.sub_id !== undefined ? toBigIntString(data.sub_id) : null;
    const amountRaw = toBigIntString(data.amount);
    const recipient = typeof data.recipient === "string" ? data.recipient : null;
    return {
      tx_hash: raw.txHash,
      event_index: raw.eventIndex,
      ledger_sequence: raw.ledgerSequence,
      ledger_closed_at: raw.ledgerClosedAt,
      protocol: "VaultMux",
      confidence: "verified",
      event_type: eventName,
      asset_symbol: resolveAssetSymbol(assetContract, ctx.assets),
      asset_contract: assetContract,
      amount_raw: amountRaw,
      amount_decimal: formatRawAmount(BigInt(amountRaw)),
      from_address: raw.contractId,
      to_address: recipient,
      to_muxed_address: tryEncodeMuxed(raw.contractId, subId),
      sub_id: subId,
      fee_payer: raw.feePayer ?? null,
      batch_id: batchId,
      mldsa_verified: raw.mldsaVerified ?? true,
      raw_metadata: { eventName, batchId },
    };
  }

  // Case 3: VaultMux `batch_executed`
  if (eventName === "batch_executed") {
    const batchId = toHex(decodedTopics[1]);
    const data = (decodedValue ?? {}) as Record<string, unknown>;
    return {
      tx_hash: raw.txHash,
      event_index: raw.eventIndex,
      ledger_sequence: raw.ledgerSequence,
      ledger_closed_at: raw.ledgerClosedAt,
      protocol: "VaultMux",
      confidence: "verified",
      event_type: eventName,
      asset_symbol: "MULTI",
      asset_contract: raw.contractId,
      amount_raw: "0",
      amount_decimal: "0.0000000",
      from_address: raw.contractId,
      to_address: null,
      to_muxed_address: null,
      sub_id: null,
      fee_payer: raw.feePayer ?? null,
      batch_id: batchId,
      mldsa_verified: raw.mldsaVerified ?? true,
      raw_metadata: {
        nonce: toBigIntString(data.nonce),
        succeeded: Number(data.succeeded ?? 0),
        quarantined: Number(data.quarantined ?? 0),
      },
    };
  }

  // Case 4: Standard SAC / SEP-41 `transfer` event (including CAP-84 `to_muxed_id` map payloads)
  if (eventName === "transfer" && decodedTopics.length >= 3) {
    const fromAddr = typeof decodedTopics[1] === "string" ? decodedTopics[1] : null;
    const rawTo = decodedTopics[2];
    const parsedTo = extractSubIdFromAddress(rawTo);

    let amountRaw = "0";
    let muxedId: string | null = parsedTo.subId;
    if (decodedValue && typeof decodedValue === "object" && !Array.isArray(decodedValue)) {
      const mapObj = decodedValue as Record<string, unknown>;
      amountRaw = toBigIntString(mapObj.amount);
      if (mapObj.to_muxed_id !== undefined && mapObj.to_muxed_id !== null) {
        muxedId = toBigIntString(mapObj.to_muxed_id);
      }
    } else {
      amountRaw = toBigIntString(decodedValue);
    }

    const toMuxedAddress =
      parsedTo.muxedAddress ||
      (muxedId && parsedTo.baseAddress ? tryEncodeMuxed(parsedTo.baseAddress, muxedId) : null);

    // Strict zero-noise filter: NEVER count random general Testnet token transfers as x402.
    // Only index transfers tied to:
    //   1. Known x402/MPP/VaultMux facilitator fee-payers (verified)
    //   2. Explicit x402/MPP protocol memo markers (verified)
    //   3. CAP-84 muxed contract transfers (to_muxed_id present) or calls targeting vault_mux
    const isKnownFacilitator =
      Boolean(raw.feePayer) && ctx.facilitators.some((f) => f.address === raw.feePayer);
    const isToVault = Boolean(ctx.vaultContractId && parsedTo.baseAddress === ctx.vaultContractId);
    const memoLower = (raw.memoText || "").toLowerCase();
    const hasProtocolMemo = memoLower.includes("x402") || memoLower.includes("mpp");
    const hasSignal =
      Boolean(muxedId && muxedId !== "0") ||
      Boolean(raw.hasMuxedContractCall) ||
      isKnownFacilitator ||
      isToVault ||
      hasProtocolMemo;

    if (!hasSignal) {
      return null;
    }

    const { protocol, confidence } = classifyEvent({
      eventType: "transfer",
      contractId: raw.contractId,
      feePayer: raw.feePayer,
      memoText: raw.memoText,
      hasMuxedId: Boolean(muxedId),
      opFunctionName: raw.opFunctionName,
      ctx,
    });

    return {
      tx_hash: raw.txHash,
      event_index: raw.eventIndex,
      ledger_sequence: raw.ledgerSequence,
      ledger_closed_at: raw.ledgerClosedAt,
      protocol,
      confidence,
      event_type: "transfer",
      asset_symbol: resolveAssetSymbol(raw.contractId, ctx.assets),
      asset_contract: raw.contractId,
      amount_raw: amountRaw,
      amount_decimal: formatRawAmount(BigInt(amountRaw)),
      from_address: fromAddr,
      to_address: parsedTo.baseAddress,
      to_muxed_address: toMuxedAddress,
      sub_id: muxedId,
      fee_payer: raw.feePayer ?? null,
      batch_id: null,
      mldsa_verified: false,
      raw_metadata: {
        to_muxed_id: muxedId,
        opFunctionName: raw.opFunctionName ?? null,
        memoText: raw.memoText ?? null,
      },
    };
  }

  return null;
}

/**
 * Inspect a base64 TransactionEnvelope XDR to detect `invokeHostFunction` operations
 * and extract the fee-payer / muxed invocation hints.
 */
function unwrapEd25519Bytes(maybeBytes: unknown): Uint8Array | null {
  if (!maybeBytes) return null;
  if (maybeBytes instanceof Uint8Array) return maybeBytes;
  if (typeof maybeBytes === "object" && "value" in (maybeBytes as Record<string, unknown>)) {
    const inner = (maybeBytes as { value: unknown }).value;
    if (inner instanceof Uint8Array) return inner;
  }
  return null;
}

function unwrapXdrString(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  let str: string | null = null;
  if (typeof val === "string") {
    str = val;
  } else if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    str = Buffer.from(val).toString("utf8");
  } else if (typeof val === "object" && "value" in (val as Record<string, unknown>)) {
    return unwrapXdrString((val as { value: unknown }).value);
  }
  if (str === null) return null;
  // PostgreSQL jsonb/text rejects NUL (\u0000) bytes.
  const cleaned = str.replace(/\u0000/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Inspect a base64 TransactionEnvelope XDR (stellar-sdk v17.5+ object layout)
 * to extract the fee-payer (including fee-bump outer sourceAccount), memo text,
 * invoked Soroban function name, and muxed contract argument hint.
 */
export function inspectTransactionEnvelope(envelopeXdr: string): {
  feePayer: string | null;
  opFunctionName: string | null;
  hasMuxedContractCall: boolean;
  memoText: string | null;
} {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const env = xdr.TransactionEnvelope.fromXDR(envelopeXdr, "base64") as any;
    let feePayer: string | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let tx: any = null;

    if (env.type === "envelopeTypeTx" && env.v1?.tx) {
      tx = env.v1.tx;
      const bytes = unwrapEd25519Bytes(tx.sourceAccount?.ed25519);
      if (bytes) feePayer = StrKey.encodeEd25519PublicKey(bytes);
    } else if (env.type === "envelopeTypeTxFeeBump" && env.feeBump?.tx) {
      const feeSourceBytes = unwrapEd25519Bytes(env.feeBump.tx.feeSource?.ed25519);
      if (feeSourceBytes) feePayer = StrKey.encodeEd25519PublicKey(feeSourceBytes);
      tx = env.feeBump.tx.innerTx?.v1?.tx ?? null;
    }

    if (!tx) {
      return { feePayer, opFunctionName: null, hasMuxedContractCall: false, memoText: null };
    }

    let memoText: string | null = null;
    if (tx.memo?.type === "memoText" && tx.memo.text !== undefined) {
      memoText = unwrapXdrString(tx.memo.text);
    }

    let opFunctionName: string | null = null;
    let hasMuxedContractCall = false;

    for (const op of tx.operations ?? []) {
      if (op.body?.type === "invokeHostFunction") {
        const hf = op.body.invokeHostFunctionOp?.hostFunction;
        if (hf?.type === "hostFunctionTypeInvokeContract") {
          const invoke = hf.invokeContract;
          if (invoke?.functionName !== undefined) {
            opFunctionName = unwrapXdrString(invoke.functionName);
          }
          for (const arg of invoke?.args ?? []) {
            if (arg?.type === "scvAddress" && arg.address?.type === "scAddressTypeMuxedContract") {
              hasMuxedContractCall = true;
            }
          }
        }
      }
    }

    return { feePayer, opFunctionName, hasMuxedContractCall, memoText };
  } catch {
    return {
      feePayer: null,
      opFunctionName: null,
      hasMuxedContractCall: false,
      memoText: null,
    };
  }
}
