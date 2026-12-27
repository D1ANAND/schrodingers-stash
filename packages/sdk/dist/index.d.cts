type SupportedAsset = "EURC" | "USDT0" | "USDC";
type ProtocolType = "x402" | "MPP" | "VaultMux";
type ConfidenceTier = "verified" | "heuristic";
interface SchrodingersStashClientOptions {
    /** Base URL of the Schrödinger's Stash gateway (e.g. "http://localhost:3001"). */
    gatewayUrl: string;
    /** Base URL of the Schrödinger's Stash indexer (e.g. "http://localhost:3002"). */
    indexerUrl: string;
    /** Optional explicit WebSocket URL for live transaction streaming (derived from indexerUrl by default). */
    indexerWsUrl?: string;
    /** Optional custom fetch implementation (useful in tests or older Node runtimes). */
    fetch?: typeof fetch;
}
interface X402Challenge {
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
            extra?: {
                areFeesSponsored?: boolean;
                ledgerTtl?: number;
            };
        }>;
        [key: string]: unknown;
    };
}
interface PreparedX402Tx {
    unsignedTxXdr: string;
    validUntilLedgerSeq: number;
    networkPassphrase: string;
    accepted: Record<string, unknown>;
}
interface PayAndInferParams {
    prompt: string;
    asset?: SupportedAsset;
    /**
     * "agent-sim" signs via the gateway's Testnet CLIENT_SECRET_KEY (still 100% on-chain).
     * "signature" submits a caller-provided base64 x402 PAYMENT-SIGNATURE header (e.g. signed via Varial).
     */
    mode?: "agent-sim" | "signature";
    paymentSignature?: string;
}
interface PayAndInferResult {
    status: number;
    paymentResponseHeader: string;
    receipt: Record<string, unknown> | null;
    payload: Record<string, unknown>;
}
interface MppChannelState {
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
interface MppStreamChunk {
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
interface StreamInferenceParams {
    prompt: string;
    /** Optional callback fired for every streamed token chunk. */
    onToken?: (chunk: MppStreamChunk) => void;
}
interface StreamInferenceResult {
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
interface CloseChannelResult {
    channelId: string;
    txHash: string;
    amountRaw: string;
    amountDecimal: string;
    ledgerSequence?: number;
    explorerUrl: string;
    labUrl: string;
    closedAt: string;
}
interface DeployChannelParams {
    /** Initial deposit in decimal USDT0 (default `"5.0000000"`, max `"100"`). */
    amountDecimal?: string;
    /** Refund waiting period in ledgers (default `720`). */
    refundWaitingPeriod?: number;
}
interface DeployChannelResult {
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
interface AgentRecord {
    alias: string;
    subId: string;
    muxedAddress: string;
    baseContractId: string;
    createdAt: string;
    balances: Record<SupportedAsset, string>;
}
interface VaultSummary {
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
interface PrepareDepositParams {
    from: string;
    muxedAddress: string;
    asset: SupportedAsset;
    amount: string;
}
interface PreparedDepositTx {
    unsignedTxXdr: string;
    validUntilLedgerSeq: number;
    networkPassphrase: string;
    relayAddress: string;
    mode: "varial-transfer-relay";
}
interface SubmitDepositParams {
    signedXdr: string;
    muxedAddress: string;
    asset: SupportedAsset;
    amount: string;
}
interface SubmitDepositResult {
    txHash: string;
    transferTxHash: string;
    ledgerSequence: number;
    explorerUrl: string;
    transferExplorerUrl: string;
}
interface PayoutItem {
    recipient: string;
    asset: SupportedAsset;
    amount: string;
    subId?: string;
}
interface TwoPassSimulationResult {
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
interface BatchExecutionResult {
    batchId: string;
    txHash: string;
    ledgerSequence?: number;
    nonce: number;
    recipientCount: number;
    totalPqPayloadBytes: number;
    status: string;
    explorerUrl?: string;
}
interface IndexedTransaction {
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
interface TransactionFilters {
    protocol?: ProtocolType;
    asset?: SupportedAsset | string;
    confidence?: ConfidenceTier;
    subId?: string;
    limit?: number;
    offset?: number;
}
interface IndexerStats {
    totalTransactions: number;
    totalVolumeDecimal: string;
    byProtocol: Record<string, {
        count: number;
        volume: string;
    }>;
    byAsset: Record<string, {
        count: number;
        volume: string;
    }>;
    byConfidence: Record<string, number>;
    mldsaVerifiedCount: number;
    latestLedger: number;
}
interface FacilitatorRecord {
    address: string;
    label: string;
    protocol: ProtocolType;
    source: string;
}
interface WalletHealthReport {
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
interface Usdt0FaucetResult {
    funded: boolean;
    reason?: "sufficient_balance" | "cooldown";
    address: string;
    previousBalance: string;
    amount: string;
    txHash?: string;
    explorerUrl?: string;
}
interface WebSocketLike {
    onopen: ((event: unknown) => void) | null;
    onmessage: ((event: {
        data: string;
    }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onclose: ((event: unknown) => void) | null;
    close(): void;
}
interface SubscribeOptions {
    /** Custom WebSocket constructor (defaults to globalThis.WebSocket). */
    WebSocketImpl?: new (url: string) => WebSocketLike;
    onOpen?: () => void;
    onClose?: () => void;
    onError?: (err: unknown) => void;
}

declare class SchrodingersStashError extends Error {
    readonly status: number;
    readonly body: unknown;
    constructor(message: string, status: number, body?: unknown);
}
/**
 * Unified TypeScript SDK for Schrödinger's Stash on Stellar Protocol 30:
 * - x402 Multi-Stablecoin HTTP 402 Paywall
 * - MPP Pay-Per-Token Streaming Payment Channels
 * - CAP-84 Shared Muxed Omnibus Vault
 * - CAP-87 Post-Quantum ML-DSA-65 Batch Payouts
 * - Chain-Wide x402 / MPP / VaultMux Indexer & WebSocket Feed
 */
declare class SchrodingersStashClient {
    readonly gatewayUrl: string;
    readonly indexerUrl: string;
    readonly indexerWsUrl: string;
    private readonly fetchImpl;
    constructor(options: SchrodingersStashClientOptions);
    private requestJson;
    /** Request an unpaid HTTP 402 dual-protocol challenge (x402 v2 + MPP). */
    getPaymentChallenge(params?: {
        prompt?: string;
        asset?: SupportedAsset;
    }): Promise<X402Challenge>;
    /** Build an unsigned Soroban transfer tx for browser-wallet `signAuthEntry` (e.g. Varial). */
    prepareX402Tx(params: {
        asset: SupportedAsset;
        payer: string;
    }): Promise<PreparedX402Tx>;
    /**
     * Complete an HTTP 402 -> Pay -> 200 inference request on Stellar Testnet.
     * Uses either a caller-supplied `paymentSignature` or `"agent-sim"` (backend CLIENT_SECRET_KEY).
     */
    payAndInfer(params: PayAndInferParams): Promise<PayAndInferResult>;
    /** Read live on-chain one-way-channel state and latest cumulative commitment. */
    getChannelState(): Promise<MppChannelState>;
    /**
     * Run a metered pay-per-token AI inference stream backed by real `@stellar/mpp`
     * off-chain cumulative Ed25519 commitments (0 on-chain transactions during stream).
     */
    streamInference(params: StreamInferenceParams): Promise<StreamInferenceResult>;
    /** Close the MPP channel on-chain using the latest verified cumulative commitment. */
    closeChannel(): Promise<CloseChannelResult>;
    /**
     * Deploy and fund a brand-new Stellar Testnet `one-way-channel` contract and
     * switch the gateway to it immediately (useful after closing a previous channel).
     */
    deployNewChannel(params?: DeployChannelParams): Promise<DeployChannelResult>;
    /** Read live pooled balances, liabilities, contract IDs, and batch nonce from `vault_mux`. */
    getVaultSummary(): Promise<VaultSummary>;
    /** List all registered tenant/AI agents and their isolated on-chain virtual balances. */
    listAgents(): Promise<AgentRecord[]>;
    /** Register a new tenant/agent and derive a unique CAP-84 `W...` muxed contract address. */
    provisionAgent(params: {
        alias: string;
    }): Promise<AgentRecord>;
    /** Build & simulate an unsigned `vault_mux.deposit_muxed` transaction for wallet signing. */
    prepareDepositMuxed(params: PrepareDepositParams): Promise<PreparedDepositTx>;
    /** Submit a signed deposit transfer XDR and relay `deposit_muxed` onto Stellar Testnet. */
    submitDepositMuxed(params: SubmitDepositParams): Promise<SubmitDepositResult>;
    /** Perform a free two-pass Soroban RPC simulation for an ML-DSA-65 authorized batch (1-10 items). */
    simulateBatchPayout(payouts: PayoutItem[]): Promise<TwoPassSimulationResult>;
    /** Sign with ML-DSA-65 and submit a live batch payout transaction on Stellar Testnet. */
    executeBatchPayout(payouts: PayoutItem[]): Promise<BatchExecutionResult>;
    /** Fetch aggregate counts, volumes, ML-DSA verified count, and latest indexed ledger. */
    getStats(): Promise<IndexerStats>;
    /** Query indexed Stellar Testnet transactions with optional filters. */
    listTransactions(filters?: TransactionFilters): Promise<{
        items: IndexedTransaction[];
        total: number;
    }>;
    /** List all verified x402 / MPP / VaultMux facilitators and contracts. */
    listFacilitators(): Promise<FacilitatorRecord[]>;
    /** Fetch transaction history and summary for a single CAP-84 `sub_id`. */
    getAgentActivity(subId: string | number): Promise<Record<string, unknown>>;
    /** Subscribe to live indexed transactions over WebSocket. */
    subscribeTransactions(onEvent: (tx: IndexedTransaction) => void, options?: SubscribeOptions): {
        close: () => void;
    };
    /** Check live Testnet balances and trustlines for CLIENT, FACILITATOR, and DEPLOYER wallets. */
    getWalletHealth(): Promise<WalletHealthReport>;
    /** Testnet-only: auto-mint 10 USDT0 to a G... address if balance is < 0.1 USDT0. */
    dripTestnetUsdt0(params: {
        address: string;
    }): Promise<Usdt0FaucetResult>;
}

export { type AgentRecord, type BatchExecutionResult, type CloseChannelResult, type ConfidenceTier, type DeployChannelParams, type DeployChannelResult, type FacilitatorRecord, type IndexedTransaction, type IndexerStats, type MppChannelState, type MppStreamChunk, type PayAndInferParams, type PayAndInferResult, type PayoutItem, type PrepareDepositParams, type PreparedDepositTx, type PreparedX402Tx, type ProtocolType, SchrodingersStashClient, type SchrodingersStashClientOptions, SchrodingersStashError, type StreamInferenceParams, type StreamInferenceResult, type SubmitDepositParams, type SubmitDepositResult, type SubscribeOptions, type SupportedAsset, type TransactionFilters, type TwoPassSimulationResult, type Usdt0FaucetResult, type VaultSummary, type WalletHealthReport, type WebSocketLike, type X402Challenge };
