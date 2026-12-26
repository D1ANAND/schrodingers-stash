export type ProtocolType = "x402" | "MPP" | "VaultMux";
export type ConfidenceTier = "verified" | "heuristic";

export interface IndexedTransaction {
  id?: string;
  tx_hash: string;
  event_index: number;
  ledger_sequence: number;
  ledger_closed_at: string;
  protocol: ProtocolType;
  confidence: ConfidenceTier;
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
  raw_metadata: Record<string, unknown>;
}

export interface RawSorobanEventInput {
  txHash: string;
  eventIndex: number;
  ledgerSequence: number;
  ledgerClosedAt: string;
  contractId: string;
  topic: string[]; // Base64 XDR ScVal strings
  value: string; // Base64 XDR ScVal string
  feePayer?: string | null;
  memoText?: string | null;
  hasMuxedContractCall?: boolean;
  mldsaVerified?: boolean;
  opFunctionName?: string | null;
}

export interface AssetRegistryEntry {
  symbol: string;
  contractId: string;
  decimals: number;
}

export interface FacilitatorRegistryEntry {
  address: string;
  label: string;
  protocol: ProtocolType;
}
