"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  LockKeyhole,
  Loader2,
  Play,
  Radio,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import { GATEWAY_URL, truncateMid } from "@/lib/api";
import {
  Badge,
  CopyButton,
  Dot,
  Panel,
  PanelHeading,
  ReceiptLinks,
} from "@/components/console/ui";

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
  latestClosedTxHash: string | null;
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

function formatStroops(raw: bigint): string {
  const negative = raw < BigInt(0);
  const abs = negative ? -raw : raw;
  const unit = BigInt(10000000);
  return `${negative ? "-" : ""}${abs / unit}.${(abs % unit).toString().padStart(7, "0")}`;
}

export function MppStreamPanel() {
  const [prompt, setPrompt] = useState(
    "Explain how unidirectional payment channels eliminate per-token gas fees."
  );
  const [channel, setChannel] = useState<MppChannelState | null>(null);
  const [loadingChannel, setLoadingChannel] = useState(true);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [closing, setClosing] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [visibleText, setVisibleText] = useState("");
  const [tokensGenerated, setTokensGenerated] = useState(0);
  const [cumulativeDecimal, setCumulativeDecimal] = useState("0.0000000");
  const [latestSig, setLatestSig] = useState<string | null>(null);
  const [chunks, setChunks] = useState<MppStreamChunk[]>([]);
  const [closeReceipt, setCloseReceipt] = useState<CloseChannelResult | null>(null);
  const [deployReceipt, setDeployReceipt] = useState<DeployChannelResult | null>(null);

  const loadChannel = useCallback(async () => {
    setLoadingChannel(true);
    setChannelError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/mpp/channel`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to load MPP channel (${res.status})`);
      }
      const ch = data as MppChannelState;
      setChannel(ch);
      setCumulativeDecimal(ch.latestCumulativeDecimal);
      setLatestSig(ch.latestSignatureHex);
    } catch (err) {
      setChannelError((err as Error).message);
    } finally {
      setLoadingChannel(false);
    }
  }, []);

  useEffect(() => {
    void loadChannel();
  }, [loadChannel]);

  async function startMeteredStream() {
    setStreaming(true);
    setActionError(null);
    setVisibleText("");
    setTokensGenerated(0);
    setChunks([]);

    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/mpp/stream-demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Stream failed (${res.status})`);
      }

      const incoming: MppStreamChunk[] = Array.isArray(data.chunks) ? data.chunks : [];
      for (let i = 0; i < incoming.length; i++) {
        const chunk = incoming[i];
        setVisibleText(chunk.textSoFar);
        setTokensGenerated(chunk.tokensGenerated);
        setCumulativeDecimal(chunk.cumulativeDecimal);
        setLatestSig(chunk.commitmentSignatureHex);
        setChunks((prev) => [...prev, chunk]);
        await new Promise((r) => setTimeout(r, 120));
      }
      await loadChannel();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setStreaming(false);
    }
  }

  async function handleCloseChannel() {
    setClosing(true);
    setActionError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/mpp/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Channel close failed (${res.status})`);
      }
      setCloseReceipt(data as CloseChannelResult);
      setDeployReceipt(null);
      await loadChannel();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setClosing(false);
    }
  }

  async function handleDeployNewChannel() {
    setDeploying(true);
    setActionError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/mpp/channel/deploy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountDecimal: "5.0000000", refundWaitingPeriod: 720 }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Channel deploy failed (${res.status})`);
      }
      setDeployReceipt(data as DeployChannelResult);
      setCloseReceipt(null);
      setVisibleText("");
      setTokensGenerated(0);
      setChunks([]);
      setLatestSig(null);
      setCumulativeDecimal("0.0000000");
      await loadChannel();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setDeploying(false);
    }
  }

  const remainingDecimal = (() => {
    if (!channel) return "0.0000000";
    try {
      const bal = BigInt(channel.balanceRaw || "0");
      const spent = BigInt(channel.latestCumulativeRaw || "0");
      return formatStroops(bal > spent ? bal - spent : BigInt(0));
    } catch {
      return channel.balanceDecimal;
    }
  })();

  const isClosed = channel?.status === "closed";

  return (
    <div className="space-y-5">
      {channelError ? (
        <div role="alert" className="wallet-banner flex items-start gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{channelError}</div>
            <button
              type="button"
              className="underline font-semibold text-[10px]"
              onClick={() => void loadChannel()}
            >
              Retry MPP channel sync
            </button>
          </div>
        </div>
      ) : null}

      <Panel>
        <div className="panel-body !py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={isClosed ? "pearl" : "mint"}>
              <Dot />
              {loadingChannel
                ? "Syncing Channel…"
                : channel
                  ? `MPP Channel · ${channel.status.toUpperCase()}`
                  : "Channel Unavailable"}
            </Badge>
            <div className="flex items-center gap-1.5 text-[11px] mono">
              <span className="text-muted-foreground">ID:</span>
              <span className="text-violet font-semibold">
                {channel ? truncateMid(channel.channelId, 8, 6) : "—"}
              </span>
              {channel ? (
                <CopyButton value={channel.channelId} label="Copy MPP channel contract ID" />
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-[11px] mono">
            <div>
              <span className="text-muted-foreground mr-1.5">Remaining:</span>
              <strong className="text-foreground">
                {remainingDecimal} {channel?.assetSymbol || "USDT0"}
              </strong>
            </div>
            <div>
              <span className="text-muted-foreground mr-1.5">Off-chain spend:</span>
              <strong className="text-violet">
                {cumulativeDecimal} {channel?.assetSymbol || "USDT0"}
              </strong>
            </div>
            <Badge tone="mint">
              <Zap size={10} />0 on-chain txs during stream
            </Badge>
          </div>
        </div>
      </Panel>

      <div className="split-workspace">
        <Panel>
          <PanelHeading
            icon={<Radio />}
            title="Metered MPP stream builder"
            detail="Signed off-chain cumulative commitments via one-way-channel"
          >
            <Badge tone="pearl">MPP Channel</Badge>
          </PanelHeading>
          <div className="panel-body">
            <div className="field-group">
              <label className="field-label" htmlFor="mpp-prompt">
                Inference prompt<span className="mono">POST /api/v1/ai-inference/stream</span>
              </label>
              <textarea
                id="mpp-prompt"
                className="text-field"
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Enter prompt for pay-per-token streaming..."
              />
              <p className="helper">
                Each token chunk advances the cumulative Ed25519 commitment and is verified against
                on-chain <span className="mono">prepare_commitment</span> simulation — zero
                on-chain gas per chunk.
              </p>
            </div>

            <div className="inset-panel space-y-2 mb-5">
              <div className="flex justify-between text-[10px]">
                <span className="text-muted-foreground">Price per token chunk</span>
                <strong className="mono">
                  {channel?.chunkPriceDecimal ?? "0.0010000"} {channel?.assetSymbol || "USDT0"}
                </strong>
              </div>
              <div className="flex justify-between text-[10px]">
                <span className="text-muted-foreground">Refund waiting period</span>
                <strong className="mono">
                  {channel ? `${channel.refundWaitingPeriod} ledgers` : "—"}
                </strong>
              </div>
              <div className="flex justify-between text-[10px]">
                <span className="text-muted-foreground">Settlement asset</span>
                <strong className="mono">{channel?.assetSymbol || "USDT0"} (7 decimals)</strong>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                className="button primary full"
                disabled={streaming || closing || isClosed || !channel}
                onClick={() => void startMeteredStream()}
              >
                {streaming ? <Loader2 className="spinner" size={15} /> : <Play size={14} />}
                {streaming ? "Streaming & Verifying Commitments…" : "Start Metered Stream"}
              </button>

              <button
                type="button"
                className="button secondary full"
                disabled={
                  closing ||
                  streaming ||
                  deploying ||
                  isClosed ||
                  !channel ||
                  BigInt(channel.latestCumulativeRaw || "0") <= BigInt(0)
                }
                onClick={() => void handleCloseChannel()}
              >
                {closing ? <Loader2 className="spinner" size={14} /> : <LockKeyhole size={14} />}
                Close &amp; Settle Channel On-Chain
              </button>

              {isClosed ? (
                <button
                  type="button"
                  className="button primary full"
                  disabled={deploying || streaming || closing}
                  onClick={() => void handleDeployNewChannel()}
                >
                  {deploying ? <Loader2 className="spinner" size={14} /> : <Sparkles size={14} />}
                  {deploying ? "Deploying New Channel on Testnet…" : "Deploy New Channel (5 USDT0)"}
                </button>
              ) : null}
            </div>

            {deployReceipt ? (
              <div className="inset-panel space-y-2 mt-4">
                <div className="flex items-center gap-2 text-[11px] font-bold text-foreground">
                  <CheckCircle2 size={14} />
                  New MPP Channel Deployed ({deployReceipt.amountDecimal} {deployReceipt.assetSymbol})
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  {truncateMid(deployReceipt.channelId, 10, 6)} · ledger #{deployReceipt.ledgerSequence}
                </div>
                <ReceiptLinks txHash={deployReceipt.txHash} contractId={deployReceipt.channelId} lab />
              </div>
            ) : null}

            {actionError ? <p className="notice error">{actionError}</p> : null}

            <p className="security-note">
              <ShieldCheck size={13} /> Monotonic Postgres CAS + Ed25519 Soroban verification
            </p>
          </div>
        </Panel>

        <Panel>
          <PanelHeading
            icon={<Activity />}
            title="Live token stream & commitment"
            detail="Real-time off-chain micropayment telemetry"
          >
            <Badge tone={streaming ? "mint" : isClosed ? "pearl" : "muted"}>
              <Dot />
              {streaming ? "Streaming" : isClosed ? "Closed On-Chain" : "Ready"}
            </Badge>
          </PanelHeading>
          <div className="panel-body space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="inset-panel">
                <div className="text-[9px] text-muted-foreground uppercase">Tokens Generated</div>
                <div className="text-[22px] font-black mono mt-1">{tokensGenerated}</div>
              </div>
              <div className="inset-panel">
                <div className="text-[9px] text-muted-foreground uppercase">Cumulative Spend</div>
                <div className="text-[18px] font-black mono mt-1.5">
                  {cumulativeDecimal}{" "}
                  <span className="text-[9px] font-normal text-muted-foreground">
                    {channel?.assetSymbol || "USDT0"}
                  </span>
                </div>
              </div>
              <div className="inset-panel">
                <div className="text-[9px] text-muted-foreground uppercase">On-Chain Txs</div>
                <div className="text-[22px] font-black mono mt-1 text-violet">0</div>
              </div>
            </div>

            <div className="response-area !min-h-[140px]" aria-live="polite">
              {visibleText ? (
                <div className="response-copy">{visibleText}</div>
              ) : (
                <div className="empty-response !min-h-[110px]">
                  <Sparkles size={24} />
                  <h3>Ready to meter every token.</h3>
                  <p>
                    Click &ldquo;Start Metered Stream&rdquo; to sign cumulative Ed25519 commitments
                    against the deployed Stellar Testnet channel contract.
                  </p>
                </div>
              )}
            </div>

            <details className="http-block" open={Boolean(latestSig)}>
              <summary>
                <span className="flex items-center gap-2">
                  <Terminal size={12} />
                  Latest cumulative commitment signature{" "}
                  <Badge tone={latestSig ? "mint" : "muted"}>
                    {latestSig ? "Ed25519 verified" : "None yet"}
                  </Badge>
                </span>
                <ChevronDown size={12} />
              </summary>
              <pre>
                {latestSig ? (
                  <>
                    <span className="code-key">channel:</span>{" "}
                    <span className="code-value">{channel?.channelId}</span>
                    {"\n"}
                    <span className="code-key">cumulativeAmount:</span>{" "}
                    {cumulativeDecimal} {channel?.assetSymbol || "USDT0"}
                    {"\n"}
                    <span className="code-key">signature (64B hex):</span>{" "}
                    <span className="code-value">{latestSig}</span>
                    {chunks.length > 0 ? (
                      <>
                        {"\n\n"}
                        <span className="code-key">chunks verified:</span> {chunks.length} (0
                        on-chain txs during stream)
                      </>
                    ) : null}
                  </>
                ) : (
                  "No commitment signed yet. Run a metered stream to inspect the 64-byte Ed25519 signature."
                )}
              </pre>
            </details>

            {closeReceipt || channel?.latestClosedTxHash ? (
              <div className="inset-panel space-y-2.5">
                <div className="flex items-center gap-2 text-[12px] font-bold text-foreground">
                  <CheckCircle2 size={15} />
                  Channel Settled &amp; Closed On-Chain
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  tx:{" "}
                  {truncateMid(
                    closeReceipt?.txHash || channel?.latestClosedTxHash || "",
                    12,
                    8
                  )}
                  {closeReceipt?.ledgerSequence
                    ? ` · ledger #${closeReceipt.ledgerSequence}`
                    : ""}
                  {" · "}
                  {closeReceipt?.amountDecimal || cumulativeDecimal} {channel?.assetSymbol || "USDT0"}
                </div>
                <ReceiptLinks
                  txHash={closeReceipt?.txHash || channel?.latestClosedTxHash || undefined}
                  contractId={channel?.channelId}
                  lab
                />
              </div>
            ) : channel ? (
              <div className="response-meta !mt-0">
                <span className="mono">one-way-channel · stellar:testnet</span>
                <a
                  href={channel.labUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-violet font-semibold inline-flex items-center gap-1 hover:underline"
                >
                  Inspect Contract on Stellar Lab <ArrowUpRight size={11} />
                </a>
              </div>
            ) : null}
          </div>
        </Panel>
      </div>
    </div>
  );
}
