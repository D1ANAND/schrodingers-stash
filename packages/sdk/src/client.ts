import type {
  AgentRecord,
  BatchExecutionResult,
  CloseChannelResult,
  DeployChannelParams,
  DeployChannelResult,
  FacilitatorRecord,
  IndexedTransaction,
  IndexerStats,
  MppChannelState,
  MppStreamChunk,
  PayAndInferParams,
  PayAndInferResult,
  PayoutItem,
  PrepareDepositParams,
  PreparedDepositTx,
  PreparedX402Tx,
  SchrodingersStashClientOptions,
  StreamInferenceParams,
  StreamInferenceResult,
  SubmitDepositParams,
  SubmitDepositResult,
  SubscribeOptions,
  SupportedAsset,
  TransactionFilters,
  TwoPassSimulationResult,
  Usdt0FaucetResult,
  VaultSummary,
  WalletHealthReport,
  WebSocketLike,
  X402Challenge,
} from "./types.js";

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function deriveWsUrl(indexerUrl: string): string {
  const base = stripTrailingSlash(indexerUrl);
  if (base.startsWith("https://")) return `wss://${base.slice("https://".length)}/ws`;
  if (base.startsWith("http://")) return `ws://${base.slice("http://".length)}/ws`;
  return `${base}/ws`;
}

function decodeBase64Json<T>(b64: string): T | null {
  if (!b64) return null;
  try {
    const raw =
      typeof Buffer !== "undefined"
        ? Buffer.from(b64, "base64").toString("utf8")
        : atob(b64);
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export class SchrodingersStashError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "SchrodingersStashError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Unified TypeScript SDK for Schrödinger's Stash on Stellar Protocol 30:
 * - x402 Multi-Stablecoin HTTP 402 Paywall
 * - MPP Pay-Per-Token Streaming Payment Channels
 * - CAP-84 Shared Muxed Omnibus Vault
 * - CAP-87 Post-Quantum ML-DSA-65 Batch Payouts
 * - Chain-Wide x402 / MPP / VaultMux Indexer & WebSocket Feed
 */
export class SchrodingersStashClient {
  readonly gatewayUrl: string;
  readonly indexerUrl: string;
  readonly indexerWsUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SchrodingersStashClientOptions) {
    this.gatewayUrl = stripTrailingSlash(options.gatewayUrl);
    this.indexerUrl = stripTrailingSlash(options.indexerUrl);
    this.indexerWsUrl = options.indexerWsUrl || deriveWsUrl(this.indexerUrl);
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(url, init);
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (!res.ok) {
      const msg =
        parsed && typeof parsed === "object" && "error" in parsed
          ? String((parsed as { error: unknown }).error)
          : `Request failed with HTTP ${res.status}`;
      throw new SchrodingersStashError(msg, res.status, parsed);
    }
    return parsed as T;
  }

  // ---------------------------------------------------------------------------
  // 1. x402 Multi-Stablecoin Payments
  // ---------------------------------------------------------------------------

  /** Request an unpaid HTTP 402 dual-protocol challenge (x402 v2 + MPP). */
  async getPaymentChallenge(params?: {
    prompt?: string;
    asset?: SupportedAsset;
  }): Promise<X402Challenge> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/api/v1/ai-inference`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: params?.prompt ?? "Hello Schrödinger's Stash",
        preferredAsset: params?.asset,
      }),
    });
    const paymentRequiredHeader = res.headers.get("PAYMENT-REQUIRED") || "";
    const wwwAuthenticateHeader = res.headers.get("WWW-Authenticate") || "";
    const body = (await res.json()) as X402Challenge["decoded"];
    const decoded = decodeBase64Json<X402Challenge["decoded"]>(paymentRequiredHeader) ?? body;
    return {
      status: res.status,
      paymentRequiredHeader,
      wwwAuthenticateHeader,
      decoded,
    };
  }

  /** Build an unsigned Soroban transfer tx for browser-wallet `signAuthEntry` (e.g. Varial). */
  async prepareX402Tx(params: {
    asset: SupportedAsset;
    payer: string;
  }): Promise<PreparedX402Tx> {
    return this.requestJson<PreparedX402Tx>(`${this.gatewayUrl}/api/v1/playground/prepare-tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }

  /**
   * Complete an HTTP 402 -> Pay -> 200 inference request on Stellar Testnet.
   * Uses either a caller-supplied `paymentSignature` or `"agent-sim"` (backend CLIENT_SECRET_KEY).
   */
  async payAndInfer(params: PayAndInferParams): Promise<PayAndInferResult> {
    const asset: SupportedAsset = params.asset ?? "USDT0";
    const mode = params.mode ?? (params.paymentSignature ? "signature" : "agent-sim");

    let paymentSignature = params.paymentSignature;
    if (mode === "agent-sim") {
      const signData = await this.requestJson<{ paymentSignature: string }>(
        `${this.gatewayUrl}/api/v1/playground/sign`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ asset }),
        }
      );
      paymentSignature = signData.paymentSignature;
    }

    if (!paymentSignature) {
      throw new SchrodingersStashError(
        "paymentSignature is required when mode is 'signature'",
        400
      );
    }

    const res = await this.fetchImpl(`${this.gatewayUrl}/api/v1/ai-inference`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": paymentSignature,
      },
      body: JSON.stringify({ prompt: params.prompt, preferredAsset: asset }),
    });

    const paymentResponseHeader = res.headers.get("PAYMENT-RESPONSE") || "";
    const payload = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new SchrodingersStashError(
        String(payload.error || `Payment rejected (${res.status})`),
        res.status,
        payload
      );
    }

    return {
      status: res.status,
      paymentResponseHeader,
      receipt: decodeBase64Json<Record<string, unknown>>(paymentResponseHeader),
      payload,
    };
  }

  // ---------------------------------------------------------------------------
  // 2. MPP Pay-Per-Token Streaming Channels
  // ---------------------------------------------------------------------------

  /** Read live on-chain one-way-channel state and latest cumulative commitment. */
  async getChannelState(): Promise<MppChannelState> {
    return this.requestJson<MppChannelState>(`${this.gatewayUrl}/api/v1/mpp/channel`);
  }

  /**
   * Run a metered pay-per-token AI inference stream backed by real `@stellar/mpp`
   * off-chain cumulative Ed25519 commitments (0 on-chain transactions during stream).
   */
  async streamInference(params: StreamInferenceParams): Promise<StreamInferenceResult> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/api/v1/mpp/stream-demo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: params.prompt }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new SchrodingersStashError(
        String((errBody as { error?: string }).error || `Stream failed (${res.status})`),
        res.status,
        errBody
      );
    }

    const data = (await res.json()) as StreamInferenceResult;
    if (params.onToken && Array.isArray(data.chunks)) {
      for (const chunk of data.chunks) {
        params.onToken(chunk);
      }
    }
    return data;
  }

  /** Close the MPP channel on-chain using the latest verified cumulative commitment. */
  async closeChannel(): Promise<CloseChannelResult> {
    return this.requestJson<CloseChannelResult>(`${this.gatewayUrl}/api/v1/mpp/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
  }

  /**
   * Deploy and fund a brand-new Stellar Testnet `one-way-channel` contract and
   * switch the gateway to it immediately (useful after closing a previous channel).
   */
  async deployNewChannel(params?: DeployChannelParams): Promise<DeployChannelResult> {
    return this.requestJson<DeployChannelResult>(`${this.gatewayUrl}/api/v1/mpp/channel/deploy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params ?? {}),
    });
  }

  // ---------------------------------------------------------------------------
  // 3. CAP-84 Omnibus Vault
  // ---------------------------------------------------------------------------

  /** Read live pooled balances, liabilities, contract IDs, and batch nonce from `vault_mux`. */
  async getVaultSummary(): Promise<VaultSummary> {
    return this.requestJson<VaultSummary>(`${this.gatewayUrl}/api/v1/vault/summary`);
  }

  /** List all registered tenant/AI agents and their isolated on-chain virtual balances. */
  async listAgents(): Promise<AgentRecord[]> {
    const data = await this.requestJson<{ agents: AgentRecord[] }>(
      `${this.gatewayUrl}/api/v1/agents`
    );
    return data.agents;
  }

  /** Register a new tenant/agent and derive a unique CAP-84 `W...` muxed contract address. */
  async provisionAgent(params: { alias: string }): Promise<AgentRecord> {
    return this.requestJson<AgentRecord>(`${this.gatewayUrl}/api/v1/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }

  /** Build & simulate an unsigned `vault_mux.deposit_muxed` transaction for wallet signing. */
  async prepareDepositMuxed(params: PrepareDepositParams): Promise<PreparedDepositTx> {
    return this.requestJson<PreparedDepositTx>(`${this.gatewayUrl}/api/v1/vault/prepare-deposit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }

  /** Submit a signed deposit transfer XDR and relay `deposit_muxed` onto Stellar Testnet. */
  async submitDepositMuxed(params: SubmitDepositParams): Promise<SubmitDepositResult> {
    return this.requestJson<SubmitDepositResult>(`${this.gatewayUrl}/api/v1/vault/submit-deposit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Post-Quantum ML-DSA-65 Batch Payouts
  // ---------------------------------------------------------------------------

  /** Perform a free two-pass Soroban RPC simulation for an ML-DSA-65 authorized batch (1-10 items). */
  async simulateBatchPayout(payouts: PayoutItem[]): Promise<TwoPassSimulationResult> {
    return this.requestJson<TwoPassSimulationResult>(
      `${this.gatewayUrl}/api/v1/payouts/simulate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payouts }),
      }
    );
  }

  /** Sign with ML-DSA-65 and submit a live batch payout transaction on Stellar Testnet. */
  async executeBatchPayout(payouts: PayoutItem[]): Promise<BatchExecutionResult> {
    return this.requestJson<BatchExecutionResult>(`${this.gatewayUrl}/api/v1/payouts/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payouts }),
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Chain-Wide Indexer & Real-Time Feed
  // ---------------------------------------------------------------------------

  /** Fetch aggregate counts, volumes, ML-DSA verified count, and latest indexed ledger. */
  async getStats(): Promise<IndexerStats> {
    return this.requestJson<IndexerStats>(`${this.indexerUrl}/v1/stats`);
  }

  /** Query indexed Stellar Testnet transactions with optional filters. */
  async listTransactions(
    filters?: TransactionFilters
  ): Promise<{ items: IndexedTransaction[]; total: number }> {
    const qs = new URLSearchParams();
    if (filters?.protocol) qs.set("protocol", filters.protocol);
    if (filters?.asset) qs.set("asset", filters.asset);
    if (filters?.confidence) qs.set("confidence", filters.confidence);
    if (filters?.subId) qs.set("subId", filters.subId);
    if (filters?.limit !== undefined) qs.set("limit", String(filters.limit));
    if (filters?.offset !== undefined) qs.set("offset", String(filters.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.requestJson<{ items: IndexedTransaction[]; total: number }>(
      `${this.indexerUrl}/v1/transactions${suffix}`
    );
  }

  /** List all verified x402 / MPP / VaultMux facilitators and contracts. */
  async listFacilitators(): Promise<FacilitatorRecord[]> {
    const data = await this.requestJson<{ facilitators: FacilitatorRecord[] }>(
      `${this.indexerUrl}/v1/facilitators`
    );
    return data.facilitators;
  }

  /** Fetch transaction history and summary for a single CAP-84 `sub_id`. */
  async getAgentActivity(subId: string | number): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(
      `${this.indexerUrl}/v1/agents/${String(subId)}`
    );
  }

  /** Subscribe to live indexed transactions over WebSocket. */
  subscribeTransactions(
    onEvent: (tx: IndexedTransaction) => void,
    options?: SubscribeOptions
  ): { close: () => void } {
    const WsCtor =
      options?.WebSocketImpl ??
      (globalThis as unknown as { WebSocket?: new (url: string) => WebSocketLike }).WebSocket;
    if (!WsCtor) {
      throw new Error(
        "No WebSocket implementation found. Pass options.WebSocketImpl on older Node runtimes."
      );
    }

    const ws = new WsCtor(this.indexerWsUrl);
    ws.onopen = () => options?.onOpen?.();
    ws.onclose = () => options?.onClose?.();
    ws.onerror = (err) => options?.onError?.(err);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; data?: IndexedTransaction };
        if (msg.type === "tx" && msg.data) {
          onEvent(msg.data);
        }
      } catch {
        // ignore malformed frames
      }
    };

    return {
      close: () => ws.close(),
    };
  }

  // ---------------------------------------------------------------------------
  // 6. Health & Testnet Auto-Faucet
  // ---------------------------------------------------------------------------

  /** Check live Testnet balances and trustlines for CLIENT, FACILITATOR, and DEPLOYER wallets. */
  async getWalletHealth(): Promise<WalletHealthReport> {
    return this.requestJson<WalletHealthReport>(`${this.gatewayUrl}/api/v1/health/wallets`);
  }

  /** Testnet-only: auto-mint 10 USDT0 to a G... address if balance is < 0.1 USDT0. */
  async dripTestnetUsdt0(params: { address: string }): Promise<Usdt0FaucetResult> {
    return this.requestJson<Usdt0FaucetResult>(`${this.gatewayUrl}/api/v1/faucet/usdt0`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  }
}
