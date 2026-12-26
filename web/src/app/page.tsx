"use client";

import { useState } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Code2,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Wallet,
  Zap,
} from "lucide-react";
import * as varialSdk from "@stellar/varial-sdk";
import * as freighterApi from "@stellar/freighter-api";
import { Transaction, authorizeEntry, xdr } from "@stellar/stellar-sdk";
import { GATEWAY_URL, type SupportedAsset, truncateMid } from "@/lib/api";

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

type ConnectedWalletKind = "varial" | "freighter";

export default function PaywallPlaygroundPage() {
  const [prompt, setPrompt] = useState("Summarize Protocol 30 CAP-84 and CAP-87 benefits.");
  const [selectedAsset, setSelectedAsset] = useState<SupportedAsset>("USDT0");
  const [loading, setLoading] = useState(false);
  const [paying, setPaying] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeInfo | null>(null);
  const [settlement, setSettlement] = useState<{
    status: number;
    paymentResponseHeader: string;
    decodedReceipt: Record<string, unknown> | null;
    payload: Record<string, unknown>;
  } | null>(null);

  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletKind, setWalletKind] = useState<ConnectedWalletKind | null>(null);
  const [agentSimMode, setAgentSimMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function connectWallet(kind: ConnectedWalletKind) {
    setError(null);
    try {
      const provider = kind === "varial" ? varialSdk : freighterApi;
      const access = await provider.requestAccess();
      if (access.error) {
        throw new Error(access.error.message || `${kind} connection rejected`);
      }
      if (!access.address) {
        throw new Error(
          `${kind === "varial" ? "Varial" : "Freighter"} extension did not return an address. Is it installed and unlocked?`
        );
      }
      setWalletAddress(access.address);
      setWalletKind(kind);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function payWithBrowserWallet() {
    if (!challenge || !walletAddress || !walletKind) return;
    setPaying(true);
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

      // Use Varial for x402 Soroban auth-entry signing (or Freighter when explicitly selected).
      const provider = walletKind === "varial" ? varialSdk : freighterApi;
      op.auth[0] = await authorizeEntry(
        op.auth[0],
        async (preimage: xdr.HashIdPreimage) => {
          const signed = await provider.signAuthEntry(preimage.toXDR("base64"), {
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
      setPaying(false);
    }
  }

  async function payWithAgentSimulation() {
    if (!challenge) return;
    setPaying(true);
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
      setPaying(false);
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
  const settledTxHash = settlement?.decodedReceipt
    ? String(settlement.decodedReceipt.transaction || "")
    : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">x402 / MPP API Paywall Playground</h2>
          <p className="text-sm text-slate-400 mt-1">
            Inspect live <code className="text-cyan-400">HTTP 402</code> challenges and settle{" "}
            <strong>100% on-chain</strong> on Stellar Testnet (zero off-chain fallback).
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(["EURC", "USDT0", "USDC"] as SupportedAsset[]).map((asset) => (
            <button
              key={asset}
              type="button"
              onClick={() => setSelectedAsset(asset)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-all ${
                selectedAsset === asset
                  ? "bg-[#7C5CFF] border-[#7C5CFF] text-white shadow-lg shadow-[#7C5CFF]/25"
                  : "bg-[#0E131F] border-[#1F2A44] text-slate-400 hover:text-white"
              }`}
            >
              {asset}
            </button>
          ))}
        </div>
      </div>

      <div className="card-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-xs text-slate-400">
            <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              POST
            </span>
            <span>/api/v1/ai-inference</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => connectWallet("varial")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border ${
                walletKind === "varial"
                  ? "border-cyan-400 bg-cyan-500/15 text-cyan-200"
                  : "border-[#1F2A44] bg-[#07090F] hover:border-[#7C5CFF] text-slate-200"
              }`}
            >
              <Wallet className="w-3.5 h-3.5 text-cyan-400" />
              {walletKind === "varial" && walletAddress
                ? `Varial: ${truncateMid(walletAddress, 6, 4)}`
                : "Connect Varial (x402 Auth)"}
            </button>
            <button
              type="button"
              onClick={() => connectWallet("freighter")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border ${
                walletKind === "freighter"
                  ? "border-emerald-400 bg-emerald-500/15 text-emerald-200"
                  : "border-[#1F2A44] bg-[#07090F] hover:border-[#7C5CFF] text-slate-200"
              }`}
            >
              <Wallet className="w-3.5 h-3.5 text-emerald-400" />
              {walletKind === "freighter" && walletAddress
                ? `Freighter: ${truncateMid(walletAddress, 6, 4)}`
                : "Connect Freighter"}
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs font-mono text-slate-300 bg-[#07090F] border border-[#1F2A44] rounded-lg px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            checked={agentSimMode}
            onChange={(e) => setAgentSimMode(e.target.checked)}
            className="rounded border-slate-600 accent-[#7C5CFF]"
          />
          <Bot className="w-3.5 h-3.5 text-[#A78BFA]" />
          <span>
            Agent-to-Agent Simulation Mode{" "}
            <span className="text-slate-500">
              (uses backend CLIENT_SECRET_KEY instead of human wallet popup)
            </span>
          </span>
        </label>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={2}
          className="w-full rounded-lg bg-[#07090F] border border-[#1F2A44] px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-[#7C5CFF]"
          placeholder="Enter AI inference prompt..."
        />

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={callProtectedEndpoint}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
            Call Protected API
          </button>

          {challenge && walletAddress && walletKind && (
            <button
              type="button"
              onClick={payWithBrowserWallet}
              disabled={paying}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm disabled:opacity-50"
            >
              {paying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wallet className="w-4 h-4" />
              )}
              Pay with {walletKind === "varial" ? "Varial" : "Freighter"} ({selectedAsset})
            </button>
          )}

          {challenge && agentSimMode && (
            <button
              type="button"
              onClick={payWithAgentSimulation}
              disabled={paying}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AFF] text-white font-semibold text-sm disabled:opacity-50"
            >
              {paying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
              Agent Sim Sign &amp; Pay ({selectedAsset})
            </button>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono">
            {error}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              HTTP 402 Payment Challenge
            </h3>
            {challenge && (
              <span className="badge-pill bg-amber-500/15 text-amber-300 border border-amber-500/30">
                HTTP {challenge.status}
              </span>
            )}
          </div>

          {!challenge ? (
            <p className="text-xs text-slate-500 font-mono py-8 text-center">
              Click &ldquo;Call Protected API&rdquo; to trigger dual-protocol x402 + MPP challenge.
            </p>
          ) : (
            <div className="space-y-3 text-xs font-mono">
              <div className="p-3 rounded-lg bg-[#07090F] border border-[#1F2A44]">
                <div className="text-slate-500 mb-1">WWW-Authenticate (MPP Adapter)</div>
                <div className="text-cyan-300 break-all">
                  {challenge.wwwAuthenticateHeader || "Payment ..."}
                </div>
              </div>
              {selectedOption && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-[#07090F] border border-[#1F2A44]">
                    <div className="text-slate-500 text-[10px]">Selected Asset</div>
                    <div className="text-white font-semibold mt-0.5">{selectedAsset} (0.10)</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#07090F] border border-[#1F2A44]">
                    <div className="text-slate-500 text-[10px]">Network / TTL</div>
                    <div className="text-emerald-400 mt-0.5">
                      {selectedOption.network} · {selectedOption.extra?.ledgerTtl ?? 12} ledgers
                    </div>
                  </div>
                  <div className="col-span-2 p-2.5 rounded-lg bg-[#07090F] border border-[#1F2A44]">
                    <div className="text-slate-500 text-[10px]">Destination (CAP-84 W... Muxed)</div>
                    <div className="text-[#A78BFA] mt-0.5 break-all">{selectedOption.payTo}</div>
                  </div>
                </div>
              )}
              <div className="p-3 rounded-lg bg-[#07090F] border border-[#1F2A44] max-h-52 overflow-auto">
                <div className="text-slate-500 mb-1">Decoded PAYMENT-REQUIRED (x402 v2)</div>
                <pre className="text-[11px] text-slate-300 whitespace-pre-wrap">
                  {JSON.stringify(challenge.decoded, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </div>

        <div className="card-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              {settlement ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <Code2 className="w-4 h-4 text-slate-400" />
              )}
              Settlement &amp; Unlocked Response
            </h3>
            {settlement && (
              <span className="badge-pill bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                HTTP {settlement.status} OK
              </span>
            )}
          </div>

          {!settlement ? (
            <p className="text-xs text-slate-500 font-mono py-8 text-center">
              {paying
                ? "Submitting on-chain transaction & waiting for Stellar Testnet finality (~5s)..."
                : "Connect Varial/Freighter (or enable Agent-to-Agent Simulation Mode) to settle on-chain."}
            </p>
          ) : (
            <div className="space-y-3 text-xs font-mono">
              {settlement.decodedReceipt && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-1">
                  <div className="text-emerald-300 font-semibold">
                    PAYMENT-RESPONSE On-Chain Receipt
                  </div>
                  <div className="text-slate-200 break-all">
                    txHash:{" "}
                    {settledTxHash ? (
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${settledTxHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-cyan-300 underline hover:text-white"
                      >
                        {truncateMid(settledTxHash, 12, 10)}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      "—"
                    )}
                  </div>
                  <div className="text-slate-300">
                    asset: {String(settlement.decodedReceipt.asset || selectedAsset)} · network:{" "}
                    {String(settlement.decodedReceipt.network || "stellar:testnet")} · mode:{" "}
                    {String(settlement.decodedReceipt.mode || "stellar-testnet")}
                  </div>
                </div>
              )}
              <div className="p-3 rounded-lg bg-[#07090F] border border-[#1F2A44] max-h-64 overflow-auto">
                <div className="text-slate-500 mb-1">Unlocked AI Inference Payload</div>
                <pre className="text-[11px] text-emerald-200 whitespace-pre-wrap">
                  {JSON.stringify(settlement.payload, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
