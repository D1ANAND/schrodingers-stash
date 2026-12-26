export type SupportedAsset = "EURC" | "USDT0" | "USDC";

export interface AgentRecord {
  alias: string;
  subId: string; // uint64 serialized as string for JSON safety
  muxedAddress: string; // SEP-23 / CAP-84 W... strkey
  baseContractId: string;
  createdAt: string;
  balances: Record<SupportedAsset, string>;
}

export interface PayoutRecipientInput {
  recipient: string;
  asset: SupportedAsset;
  amount: string; // decimal string, e.g. "1.50"
  subId?: string;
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
  totalPqPayloadBytes: number; // ~5,261 bytes (1952 + 3309)
  envelopeBase64: string;
  minResourceFee: string;
  recipientCount: number;
  liveSimulated: boolean;
}
