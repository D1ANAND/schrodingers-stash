export type SupportedAsset = "EURC" | "USDT0" | "USDC";
export type ProtocolType = "x402" | "MPP" | "VaultMux";
export type ConfidenceTier = "verified" | "heuristic";

export interface SchrodingersStashClientOptions {
  /** Base URL of the Schrödinger's Stash gateway (e.g. "http://localhost:3001"). */
  gatewayUrl: string;
  /** Base URL of the Schrödinger's Stash indexer (e.g. "http://localhost:3002"). */
  indexerUrl: string;
  /** Optional explicit WebSocket URL for live transaction streaming (derived from indexerUrl by default). */
  indexerWsUrl?: string;
  /** Optional custom fetch implementation (useful in tests or older Node runtimes). */
  fetch?: typeof fetch;
}

export interface X402Challenge {
  status: number;
  paymentRequiredHeader: string;
  wwwAuthenticateHeader: string;
  decoded: {
    x402Version?: number;
    accepts?: Array<{
      scheme: string;
      network: string;
      asset: string;
      assetCode?: string;
      amount: string;
      payTo: string;
      maxTimeoutSeconds?: number;
      extra?: { areFeesSponsored?: boolean; ledgerTtl?: number };
    }>;
    [key: string]: unknown;
  };
}

export interface PreparedX402Tx {
  unsignedTxXdr: string;
  validUntilLedgerSeq: number;
  networkPassphrase: string;
  accepted: Record<string, unknown>;
}

export interface PayAndInferParams {
  prompt: string;
  asset?: SupportedAsset;
  /**
   * "agent-sim" signs via the gateway's Testnet CLIENT_SECRET_KEY (still 100% on-chain).
   * "signature" submits a caller-provided base64 x402 PAYMENT-SIGNATURE header (e.g. signed via Varial).
   */
  mode?: "agent-sim" | "signature";
  paymentSignature?: string;
}

export interface PayAndInferResult {
  status: number;
  paymentResponseHeader: string;
  receipt: Record<string, unknown> | null;
  payload: Record<string, unknown>;
}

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

export interface StreamInferenceParams {
  prompt: string;
  /** Optional callback fired for every streamed token chunk. */
  onToken?: (chunk: MppStreamChunk) => void;
}

export interface StreamInferenceResult {
  channelId: string;
  prompt: string;
  fullText: string;
  tokensGenerated: number;
  cumulativeRaw: string;
  cumulativeDecimal: string;
  commitmentSignatureHex: string;
  onChainTxCount: number;
  chunks: MppStreamChunk[];
}

export interface CloseChannelResult {
  channelId: string;
  txHash: string;
  amountRaw: string;
  amountDecimal: string;
  ledgerSequence?: number;
  explorerUrl: string;
  labUrl: string;
  closedAt: string;
}

export interface DeployChannelParams {
  /** Initial deposit in decimal USDT0 (default `"5.0000000"`, max `"100"`). */
  amountDecimal?: string;
  /** Refund waiting period in ledgers (default `720`). */
  refundWaitingPeriod?: number;
}

export interface DeployChannelResult {
  channelId: string;
  txHash: string;
  assetSymbol: string;
  amountRaw: string;
  amountDecimal: string;
  refundWaitingPeriod: number;
  ledgerSequence: number;
  explorerUrl: string;
  labUrl: string;
  deployedAt: string;
}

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
  latestLedger: number;
  batchNonce: number;
  balances: Record<SupportedAsset, string>;
  liabilities: Record<SupportedAsset, string>;
  assets: Array<{
    symbol: SupportedAsset;
    contractId: string;
    issuer: string;
    decimals: number;
  }>;
}

export interface PrepareDepositParams {
  from: string;
  muxedAddress: string;
  asset: SupportedAsset;
  amount: string;
}

export interface PreparedDepositTx {
  unsignedTxXdr: string;
  validUntilLedgerSeq: number;
  networkPassphrase: string;
  relayAddress: string;
  mode: "varial-transfer-relay";
}

export interface SubmitDepositParams {
  signedXdr: string;
  muxedAddress: string;
  asset: SupportedAsset;
  amount: string;
}

export interface SubmitDepositResult {
  txHash: string;
  transferTxHash: string;
  ledgerSequence: number;
  explorerUrl: string;
  transferExplorerUrl: string;
}

export interface PayoutItem {
  recipient: string;
  asset: SupportedAsset;
  amount: string;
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
  totalPqPayloadBytes: number;
  envelopeBase64: string;
  minResourceFee: string;
  recipientCount: number;
  liveSimulated: boolean;
}

export interface BatchExecutionResult {
  batchId: string;
  txHash: string;
  ledgerSequence?: number;
  nonce: number;
  recipientCount: number;
  totalPqPayloadBytes: number;
  status: string;
  explorerUrl?: string;
}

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
  raw_metadata?: Record<string, unknown>;
}

export interface TransactionFilters {
  protocol?: ProtocolType;
  asset?: SupportedAsset | string;
  confidence?: ConfidenceTier;
  subId?: string;
  limit?: number;
  offset?: number;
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

export interface FacilitatorRecord {
  address: string;
  label: string;
  protocol: ProtocolType;
  source: string;
}

export interface WalletHealthReport {
  checkedAt: string;
  network: string;
  healthy: boolean;
  alerts: string[];
  wallets: Array<{
    role: string;
    publicKey: string;
    secretConfigured: boolean;
    existsOnChain: boolean;
    assets: Array<{
      asset: "XLM" | "EURC" | "USDC" | "USDT0";
      balance: string;
      hasTrustline: boolean;
      threshold: string;
      lowBalance: boolean;
    }>;
    warnings: string[];
    fundingHint: string;
  }>;
}

export interface Usdt0FaucetResult {
  funded: boolean;
  reason?: "sufficient_balance" | "cooldown";
  address: string;
  previousBalance: string;
  amount: string;
  txHash?: string;
  explorerUrl?: string;
}

export interface WebSocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  close(): void;
}

export interface SubscribeOptions {
  /** Custom WebSocket constructor (defaults to globalThis.WebSocket). */
  WebSocketImpl?: new (url: string) => WebSocketLike;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (err: unknown) => void;
}
