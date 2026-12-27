"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Code2,
  Cpu,
  Globe,
  Loader2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wallet,
  Zap,
} from "lucide-react";
import * as varialSdk from "@stellar/varial-sdk";
import { Transaction, authorizeEntry, xdr } from "@stellar/stellar-sdk";
import { GATEWAY_URL, type SupportedAsset, truncateMid } from "@/lib/api";
import { useWallet } from "@/components/WalletProvider";
import {
  AssetSelector,
  Badge,
  Dot,
  PageHeading,
  Panel,
  PanelHeading,
  ReceiptLinks,
  SecurityNote,
} from "@/components/console/ui";
import { MppStreamPanel } from "@/components/MppStreamPanel";

interface ChallengeInfo {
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
  };
}

interface WalletAssetHealth {
  asset: "XLM" | "EURC" | "USDC" | "USDT0";
  balance: string;
  hasTrustline: boolean;
  threshold: string;
  lowBalance: boolean;
}

interface WalletHealthItem {
  role: string;
  publicKey: string;
  existsOnChain?: boolean;
  assets: WalletAssetHealth[];
  warnings: string[];
}

function formatWalletAsset(
  assets: WalletAssetHealth[] | undefined,
  symbol: WalletAssetHealth["asset"]
): string {
  const entry = assets?.find((a) => a.asset === symbol);
  const parsed = entry ? Number(entry.balance) : 0;
  return Number.isFinite(parsed) ? parsed.toFixed(2) : "—";
}

interface WalletHealthSummary {
  healthy: boolean;
  alerts: string[];
  wallets: WalletHealthItem[];
}

function formatChallengeAmount(raw: string | undefined, decimals = 7): string | null {
  if (!raw) return null;
  if (raw.includes(".")) return raw;
  if (!/^\d+$/.test(raw)) return null;
  try {
    const val = BigInt(raw);
    const divisor = BigInt(10 ** decimals);
    const whole = val / divisor;
    const frac = (val % divisor).toString().padStart(decimals, "0").replace(/0+$/, "");
    const padded = frac.length >= 2 ? frac : frac.padEnd(2, "0");
    return `${whole}.${padded}`;
  } catch {
    return null;
  }
}

export default function PaywallPlaygroundPage() {
  const { walletAddress, connecting, connectWallet, walletError } = useWallet();
  const [prompt, setPrompt] = useState("Summarize Protocol 30 CAP-84 and CAP-87 benefits.");
  const [activeTab, setActiveTab] = useState<"x402" | "mpp">("x402");
  const [selectedAsset, setSelectedAsset] = useState<SupportedAsset>("USDT0");
  const [agentSimMode, setAgentSimMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [payingMethod, setPayingMethod] = useState<"varial" | "agent" | null>(null);
  const paying = payingMethod !== null;
  const [challenge, setChallenge] = useState<ChallengeInfo | null>(null);
  const [settlement, setSettlement] = useState<{
    status: number;
    paymentResponseHeader: string;
    decodedReceipt: Record<string, unknown> | null;
    payload: Record<string, unknown>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [healthOpen, setHealthOpen] = useState(false);
  const [healthReport, setHealthReport] = useState<WalletHealthSummary | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${GATEWAY_URL}/api/v1/health/wallets`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`Wallet health check failed (${r.status})`);
        return r.json();
      })
      .then((data) => {
        if (active && data) {
          setHealthReport(data as WalletHealthSummary);
          setHealthError(null);
        }
      })
      .catch((err) => {
        if (active) setHealthError((err as Error).message);
      });
    return () => {
      active = false;
    };
  }, []);

  async function callProtectedEndpoint() {
    setLoading(true);
    setError(null);
    setSettlement(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/ai-inference`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, preferredAsset: selectedAsset }),
      });

      const paymentRequiredHeader = res.headers.get("PAYMENT-REQUIRED") || "";
      const wwwAuthenticateHeader = res.headers.get("WWW-Authenticate") || "";
      const body = await res.json();

      let decoded: ChallengeInfo["decoded"] = {};
      if (paymentRequiredHeader) {
        try {
          decoded = JSON.parse(atob(paymentRequiredHeader));
        } catch {
          decoded = body;
        }
      } else {
        decoded = body;
      }

      setChallenge({
        status: res.status,
        paymentRequiredHeader,
        wwwAuthenticateHeader,
        decoded,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function payWithBrowserWallet() {
    if (!challenge || !walletAddress) return;
    setPayingMethod("varial");
    setError(null);
    try {
      const prepRes = await fetch(`${GATEWAY_URL}/api/v1/playground/prepare-tx`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset: selectedAsset, payer: walletAddress }),
      });
      const prepData = await prepRes.json();
      if (!prepRes.ok) {
        throw new Error(prepData.error || `Failed to prepare transaction (${prepRes.status})`);
      }

      const { unsignedTxXdr, validUntilLedgerSeq, networkPassphrase, accepted } = prepData as {
        unsignedTxXdr: string;
        validUntilLedgerSeq: number;
        networkPassphrase: string;
        accepted: Record<string, unknown>;
      };

      const tx = new Transaction(unsignedTxXdr, networkPassphrase);
      const op = tx.operations[0];
      if (!op || op.type !== "invokeHostFunction" || !op.auth || op.auth.length === 0) {
        throw new Error("Simulated transaction has no Soroban auth entry to sign");
      }

      // Use Varial for x402 Soroban auth-entry signing.
      op.auth[0] = await authorizeEntry(
        op.auth[0],
        async (preimage: xdr.HashIdPreimage) => {
          const signed = await varialSdk.signAuthEntry(preimage.toXDR("base64"), {
            networkPassphrase,
            address: walletAddress,
          });
          if (signed.error || !signed.signedAuthEntry) {
            throw new Error(signed.error?.message || "Wallet auth entry signing cancelled");
          }
          return Buffer.from(signed.signedAuthEntry, "base64");
        },
        validUntilLedgerSeq,
        networkPassphrase
      );

      const envelope = {
        x402Version: 2,
        scheme: "exact",
        network: "stellar:testnet",
        accepted,
        payload: {
          transaction: tx.toXDR(),
          asset: selectedAsset,
          payer: walletAddress,
        },
      };
      await submitPaidRequest(btoa(JSON.stringify(envelope)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPayingMethod(null);
    }
  }

  async function payWithAgentSimulation() {
    if (!challenge) return;
    setPayingMethod("agent");
    setError(null);
    try {
      const signRes = await fetch(`${GATEWAY_URL}/api/v1/playground/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asset: selectedAsset, challenge: challenge.decoded }),
      });
      const signData = await signRes.json();
      if (!signRes.ok) {
        throw new Error(signData.error || `Agent simulation signing failed (${signRes.status})`);
      }
      await submitPaidRequest(String(signData.paymentSignature));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPayingMethod(null);
    }
  }

  async function submitPaidRequest(paymentSignature: string) {
    const res = await fetch(`${GATEWAY_URL}/api/v1/ai-inference`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": paymentSignature,
      },
      body: JSON.stringify({ prompt, preferredAsset: selectedAsset }),
    });

    const paymentResponseHeader = res.headers.get("PAYMENT-RESPONSE") || "";
    const payload = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(payload.error || `Payment rejected (${res.status})`));
    }

    let decodedReceipt: Record<string, unknown> | null = null;
    if (paymentResponseHeader) {
      try {
        decodedReceipt = JSON.parse(atob(paymentResponseHeader));
      } catch {
        decodedReceipt = null;
      }
    }

    setSettlement({
      status: res.status,
      paymentResponseHeader,
      decodedReceipt,
      payload,
    });
  }

  const selectedOption = challenge?.decoded?.accepts?.find(
    (a) => (a.assetCode || "").toUpperCase() === selectedAsset
  );
  const displayAmount = formatChallengeAmount(selectedOption?.amount) ?? "0.10";
  const settledTxHash = settlement?.decodedReceipt
    ? String(settlement.decodedReceipt.transaction || "")
    : "";
  const step = settlement ? 3 : paying ? 2 : challenge ? 1 : 0;
  const totalWallets = healthReport?.wallets.length ?? 0;
  const healthyWallets = healthReport
    ? healthReport.wallets.filter((w) => w.warnings.length === 0).length
    : 0;
  const activeError = error || walletError;

  return (
    <>
      <PageHeading
        eyebrow="THE AGENT PAYMENT PLAYGROUND"
        title="x402 / MPP API Paywall"
        accent="Playground"
        description="Inspect live HTTP 402 challenges and settle 100% on-chain on Stellar Testnet across EURC, USDT0, and USDC."
      >
        <button
          type="button"
          className={`health-button ${healthError || (healthReport && !healthReport.healthy) ? "unhealthy" : ""}`}
          aria-expanded={healthOpen}
          onClick={() => setHealthOpen((prev) => !prev)}
        >
          <ShieldCheck size={14} />
          <Dot />
          {healthError
            ? "Gateway Waking / Offline"
            : healthReport
              ? `${healthyWallets}/${totalWallets} Backend Wallets ${healthReport.healthy ? "Healthy" : "Attention"}`
              : "Checking Backend Wallets…"}
          <ChevronDown size={12} />
        </button>
      </PageHeading>

      {healthOpen ? (
        <div className="inset-panel health-details">
          {healthReport ? (
            healthReport.wallets.map((w) => (
              <div key={w.role} className="space-y-1">
                <div className="flex items-center gap-2 text-foreground font-medium">
                  <Dot />
                  <span>{w.role}</span>
                  <span className="mono text-muted-foreground text-[9px]">
                    {truncateMid(w.publicKey, 6, 4)}
                  </span>
                </div>
                <div className="mono text-[9px] text-muted-foreground">
                  XLM {formatWalletAsset(w.assets, "XLM")} · EURC {formatWalletAsset(w.assets, "EURC")} · USDT0{" "}
                  {formatWalletAsset(w.assets, "USDT0")} · USDC {formatWalletAsset(w.assets, "USDC")}
                </div>
                {w.warnings.length > 0 ? (
                  <div className="text-[9px] text-destructive">{w.warnings.join(" · ")}</div>
                ) : null}
              </div>
            ))
          ) : (
            <div className="text-destructive text-[10px]">
              {healthError || "Gateway wallet health is still loading (Render free tier cold starts may take ~30s)."}
            </div>
          )}
        </div>
      ) : null}

      <div className="mode-toggle mb-6 max-w-md" role="tablist" aria-label="Payment protocol mode">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "x402"}
          className={activeTab === "x402" ? "selected" : ""}
          onClick={() => setActiveTab("x402")}
        >
          <Zap size={13} />
          x402 Per-Request
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "mpp"}
          className={activeTab === "mpp" ? "selected" : ""}
          onClick={() => setActiveTab("mpp")}
        >
          <Globe size={13} />
          Pay-Per-Token Stream (MPP)
        </button>
      </div>

      {activeTab === "mpp" ? (
        <MppStreamPanel />
      ) : (
      <>
      <div className="split-workspace">
        <Panel>
          <PanelHeading
            icon={<Terminal />}
            title="Request builder"
            detail="Compose your next paid inference"
          >
            <Badge tone="violet">x402 · MPP</Badge>
          </PanelHeading>
          <div className="panel-body">
            <div className="field-group">
              <label className="field-label" htmlFor="prompt">
                Inference prompt<span className="mono">POST /api/v1/ai-inference</span>
              </label>
              <textarea
                id="prompt"
                className="text-field"
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Enter AI inference prompt..."
              />
              <p className="helper">
                Tell your agent what to think about. Settlement executes on-chain with zero
                off-chain fallback.
              </p>
            </div>

            <div className="field-group">
              <div className="field-label">
                Payment asset<span>Multi-stablecoin</span>
              </div>
              <AssetSelector value={selectedAsset} onChange={setSelectedAsset} />
              <div className="price-line">
                <span>
                  {selectedOption ? "Quoted per request (HTTP 402)" : "Price per request"}
                </span>
                <strong className="mono">
                  {displayAmount} {selectedAsset}{" "}
                  <span className="text-muted-foreground">/ call</span>
                </strong>
              </div>
            </div>

            <div className="field-group">
              <div className="field-label">
                Execution mode<span>Browser wallet vs backend agent</span>
              </div>
              <div className="mode-toggle">
                <button
                  type="button"
                  className={!agentSimMode ? "selected" : ""}
                  aria-pressed={!agentSimMode}
                  onClick={() => setAgentSimMode(false)}
                >
                  <Wallet size={13} />
                  Real Wallet Sign
                </button>
                <button
                  type="button"
                  className={agentSimMode ? "selected" : ""}
                  aria-pressed={agentSimMode}
                  onClick={() => setAgentSimMode(true)}
                >
                  <Bot size={14} />
                  Agent-to-Agent
                </button>
              </div>
              {!agentSimMode ? (
                <div className="flex flex-wrap gap-2 mt-3">
                  <button
                    type="button"
                    onClick={() => void connectWallet()}
                    disabled={connecting}
                    className={`button small ${walletAddress ? "primary" : "secondary"} flex-1`}
                  >
                    {connecting ? (
                      <Loader2 size={13} className="spinner" />
                    ) : (
                      <Wallet size={13} />
                    )}
                    {walletAddress
                      ? `Varial: ${truncateMid(walletAddress, 6, 4)}`
                      : "Connect Varial (x402 Auth)"}
                  </button>
                </div>
              ) : null}
              <p className="helper">
                {agentSimMode
                  ? "Agent-to-Agent Simulation Mode enabled: uses backend CLIENT_SECRET_KEY instead of a browser wallet popup."
                  : "Authorize x402 Soroban auth entries with Varial on Stellar Testnet."}
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                className="button primary full"
                onClick={() => void callProtectedEndpoint()}
                disabled={loading}
              >
                {loading ? <Loader2 className="spinner" size={15} /> : <Zap size={15} />}
                Call Protected API
                {!loading ? <ArrowRight size={15} /> : null}
              </button>

              {challenge && walletAddress ? (
                <button
                  type="button"
                  className="button secondary full"
                  onClick={() => void payWithBrowserWallet()}
                  disabled={paying}
                >
                  {payingMethod === "varial" ? <Loader2 className="spinner" size={14} /> : <Wallet size={14} />}
                  Pay with Varial ({selectedAsset})
                </button>
              ) : null}

              {challenge && agentSimMode ? (
                <button
                  type="button"
                  className="button secondary full"
                  onClick={() => void payWithAgentSimulation()}
                  disabled={paying}
                >
                  {payingMethod === "agent" ? <Loader2 className="spinner" size={14} /> : <Bot size={14} />}
                  Agent Sim Sign &amp; Pay ({selectedAsset})
                </button>
              ) : null}
            </div>

            {activeError ? <p className="notice error">{activeError}</p> : null}
            <SecurityNote />
          </div>
        </Panel>

        <Panel>
          <PanelHeading
            icon={<Code2 />}
            title="Protocol flow & response"
            detail="Follow your request, from challenge to completion"
          >
            <Badge tone={step === 3 ? "mint" : challenge ? "pearl" : "muted"}>
              <Dot />
              {step === 3 ? "Complete" : paying ? "Settling" : challenge ? "HTTP 402" : "Ready"}
            </Badge>
          </PanelHeading>
          <div className="panel-body">
            <div className="flow-steps" aria-label="Payment progress">
              {["HTTP 402 Challenge", "On-Chain Settlement", "200 OK Response"].map((label, i) => (
                <div key={label} className="contents">
                  <div className={`flow-step ${step > i ? "done" : ""}`}>
                    <span className="flow-number">{step > i ? <Check size={12} /> : i + 1}</span>
                    <span>{label}</span>
                  </div>
                  {i < 2 ? <span className="flow-line" /> : null}
                </div>
              ))}
            </div>

            <details className="http-block" open>
              <summary>
                <span className="flex items-center gap-2">
                  <Terminal size={12} />
                  HTTP headers{" "}
                  <Badge tone={challenge ? "pearl" : "muted"}>
                    {challenge ? `HTTP ${challenge.status}` : "Awaiting call"}
                  </Badge>
                </span>
                <ChevronDown size={12} />
              </summary>
              {!challenge ? (
                <pre>
                  Click &ldquo;Call Protected API&rdquo; to inspect the live dual-protocol{" "}
                  <span className="code-key">PAYMENT-REQUIRED</span> and{" "}
                  <span className="code-key">WWW-Authenticate: Payment</span> headers from the
                  gateway.
                </pre>
              ) : (
                <pre>
                  <span className="code-key">HTTP/1.1</span>{" "}
                  <span className="code-value">{challenge.status} Payment Required</span>
                  {"\n"}
                  <span className="code-key">WWW-Authenticate (MPP Adapter):</span>{" "}
                  <span className="code-value">
                    {challenge.wwwAuthenticateHeader || "Payment ..."}
                  </span>
                  {selectedOption ? (
                    <>
                      {"\n"}
                      <span className="code-key">Selected Asset:</span> {selectedAsset} (
                      {displayAmount}) · {selectedOption.network} ·{" "}
                      {selectedOption.extra?.ledgerTtl ?? 12} ledgers
                      {"\n"}
                      <span className="code-key">Destination (W... Muxed):</span>{" "}
                      <span className="code-value">{selectedOption.payTo}</span>
                    </>
                  ) : null}
                  {"\n\n"}
                  <span className="code-key">Decoded PAYMENT-REQUIRED (x402 v2):</span>
                  {"\n"}
                  {JSON.stringify(challenge.decoded, null, 2)}
                </pre>
              )}
            </details>

            <div className="response-title">
              <span className="flex items-center gap-2">
                <Sparkles size={13} />
                Inference response
              </span>
              {settlement ? (
                <Badge tone="mint">HTTP {settlement.status} OK</Badge>
              ) : (
                <span className="text-muted-foreground">Awaiting settlement</span>
              )}
            </div>

            <div className="response-area" aria-live="polite">
              {settlement ? (
                <div className="space-y-3">
                  {settlement.decodedReceipt ? (
                    <div className="inset-panel text-[10px] mono space-y-1">
                      <div className="text-foreground font-semibold">
                        PAYMENT-RESPONSE On-Chain Receipt
                      </div>
                      <div className="text-muted-foreground">
                        asset: {String(settlement.decodedReceipt.asset || selectedAsset)} · network:{" "}
                        {String(settlement.decodedReceipt.network || "stellar:testnet")} · mode:{" "}
                        {String(settlement.decodedReceipt.mode || "stellar-testnet")}
                      </div>
                    </div>
                  ) : null}
                  <pre className="response-copy">{JSON.stringify(settlement.payload, null, 2)}</pre>
                </div>
              ) : (
                <div className="empty-response">
                  {paying ? <Loader2 className="spinner" size={28} /> : <Bot size={30} />}
                  <h3>
                    {paying
                      ? "Settling on Stellar Testnet…"
                      : "Your next paid request starts here."}
                  </h3>
                  <p>
                    {paying
                      ? "Submitting on-chain transaction and awaiting ledger finality (~5s)."
                      : "Connect Varial or enable Agent-to-Agent mode to settle after triggering HTTP 402."}
                  </p>
                </div>
              )}
            </div>

            <div className="response-meta">
              <span className="mono">
                {settledTxHash
                  ? `tx ${truncateMid(settledTxHash, 10, 6)}`
                  : "x402 / stellar:testnet / inference"}
              </span>
              {settledTxHash ? (
                <ReceiptLinks txHash={settledTxHash} />
              ) : (
                <span className="flex items-center gap-1">
                  <LockKeyhole size={11} /> 100% on-chain verification
                </span>
              )}
            </div>
          </div>
        </Panel>
      </div>

      <div className="feature-row">
        <div className="feature-card">
          <Globe />
          <div>
            <h3>Any agent. Any stablecoin.</h3>
            <p>
              Native EURC, USDC &amp; Testnet USDT0 settlement routed to CAP-84 muxed vault
              addresses.
            </p>
          </div>
        </div>
        <div className="feature-card">
          <ShieldCheck />
          <div>
            <h3>Ready for the quantum era.</h3>
            <p>
              ML-DSA-65 authorization powered by Stellar Protocol 30 CAP-87 host primitives.
            </p>
          </div>
        </div>
        <div className="feature-card">
          <Cpu />
          <div>
            <h3>HTTP-native. Agent-first.</h3>
            <p>
              No subscriptions. No API keys. Just a request, a signed auth entry, and finality.
            </p>
          </div>
        </div>
      </div>

      <p className="under-note">
        Powered by <span>Stellar Protocol 30</span> <span className="separator">·</span> Built on
        the x402 payment standard <ArrowUpRight size={10} className="inline" />
      </p>
      </>
      )}
    </>
  );
}
