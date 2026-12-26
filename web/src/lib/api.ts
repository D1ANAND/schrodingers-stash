export const GATEWAY_URL =
  process.env.NEXT_PUBLIC_GATEWAY_URL || "http://localhost:3001";

export const INDEXER_URL =
  process.env.NEXT_PUBLIC_INDEXER_URL || "http://localhost:3002";

export const INDEXER_WS_URL =
  process.env.NEXT_PUBLIC_INDEXER_WS_URL || "ws://localhost:3002/ws";

export type SupportedAsset = "EURC" | "USDT0" | "USDC";

export interface AgentRecord {
  alias: string;
  subId: string;
  muxedAddress: string;
  baseContractId: string;
  createdAt: string;
  balances: Record<SupportedAsset, string>;
}

export interface VaultSummary {
  vaultContractId: string;
  pqControllerContractId: string;
  masterMuxedAddress: string;
  networkPassphrase: string;
  rpcUrl: string;
  balances: Record<SupportedAsset, string>;
  liabilities: Record<SupportedAsset, string>;
  batchNonce: number;
  assets: Array<{
    symbol: SupportedAsset;
    contractId: string;
    issuer: string;
    decimals: number;
  }>;
}

export interface IndexedTransaction {
  id?: string;
  tx_hash: string;
  event_index: number;
  ledger_sequence: number;
  ledger_closed_at: string;
  protocol: "x402" | "MPP" | "VaultMux";
  confidence: "verified" | "heuristic";
  event_type: string;
  asset_symbol: string;
  asset_contract: string;
  amount_raw: string;
  amount_decimal: string;
  from_address: string | null;
  to_address: string | null;
  to_muxed_address: string | null;
  sub_id: string | null;
  fee_payer: string | null;
  batch_id: string | null;
  mldsa_verified: boolean;
}

export interface IndexerStats {
  totalTransactions: number;
  totalVolumeDecimal: string;
  byProtocol: Record<string, { count: number; volume: string }>;
  byAsset: Record<string, { count: number; volume: string }>;
  byConfidence: Record<string, number>;
  mldsaVerifiedCount: number;
  latestLedger: number;
}

export interface TwoPassSimulationResult {
  batchId: string;
  nonce: number;
  deadlineMs: number;
  pass1AuthPayloadHex: string;
  pass1CpuInsns: number;
  pass1MemBytes: number;
  pass2CpuInsns: number;
  pass2MemBytes: number;
  mldsaPublicKeyBytes: number;
  mldsaSignatureBytes: number;
  totalPqPayloadBytes: number;
  envelopeBase64: string;
  minResourceFee: string;
  recipientCount: number;
  liveSimulated: boolean;
}

export function truncateMid(value: string, head = 8, tail = 6): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}
