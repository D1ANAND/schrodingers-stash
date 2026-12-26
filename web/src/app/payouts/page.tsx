"use client";

import { useState } from "react";
import { Lock, Plus, Trash2, Cpu, CheckCircle2, ShieldCheck, Loader2, ExternalLink } from "lucide-react";
import {
  GATEWAY_URL,
  type SupportedAsset,
  type TwoPassSimulationResult,
  truncateMid,
} from "@/lib/api";

interface PayoutRow {
  recipient: string;
  asset: SupportedAsset;
  amount: string;
  subId: string;
}

interface FeedItem {
  batchId: string;
  txHash: string;
  ledgerSequence?: number;
  nonce: number;
  count: number;
  totalPqBytes: number;
  status: string;
  explorerUrl?: string;
  timestamp: string;
}

const DEFAULT_ROWS: PayoutRow[] = [
  {
    recipient: "GAG7A3NZPMACRMCGFCP3HCDOBPU2IBDNBTGNX6EEIZHZDQDFVNF3PUUY",
    asset: "USDT0",
    amount: "1.00",
    subId: "1001",
  },
  {
    recipient: "GAEM7GARX75NDPELFQFV7DH2JWPJKW23TEDC64VK2OT6POTYB5O4NYTT",
    asset: "USDT0",
    amount: "1.50",
    subId: "1002",
  },
  {
    recipient: "GAG7A3NZPMACRMCGFCP3HCDOBPU2IBDNBTGNX6EEIZHZDQDFVNF3PUUY",
    asset: "USDT0",
    amount: "0.75",
    subId: "1003",
  },
];

export default function PayoutConsolePage() {
  const [rows, setRows] = useState<PayoutRow[]>(DEFAULT_ROWS);
  const [simResult, setSimResult] = useState<TwoPassSimulationResult | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [simulating, setSimulating] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addRow() {
    if (rows.length >= 10) return;
    setRows([
      ...rows,
      {
        recipient: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
        asset: "EURC",
        amount: "1.00",
        subId: "1001",
      },
    ]);
  }

  function removeRow(index: number) {
    if (rows.length <= 1) return;
    setRows(rows.filter((_, idx) => idx !== index));
  }

  function updateRow(index: number, patch: Partial<PayoutRow>) {
    setRows(rows.map((r, idx) => (idx === index ? { ...r, ...patch } : r)));
  }

  async function runTwoPassSimulation() {
    setSimulating(true);
    setError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/payouts/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payouts: rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Simulation failed");
      setSimResult(data as TwoPassSimulationResult);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSimulating(false);
    }
  }

  async function signAndExecute() {
    if (!simResult) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/payouts/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: simResult.batchId, payouts: rows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Batch execution failed");
      setFeed((prev) => [
        {
          batchId: data.batchId || simResult.batchId,
          txHash: data.txHash || "",
          ledgerSequence: data.ledgerSequence,
          nonce: data.nonce ?? simResult.nonce,
          count: rows.length,
          totalPqBytes: simResult.totalPqPayloadBytes,
          status: data.status || "settled",
          explorerUrl:
            data.explorerUrl ||
            (data.txHash ? `https://stellar.expert/explorer/testnet/tx/${data.txHash}` : undefined),
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExecuting(false);
    }
  }

  const totalBytes = simResult?.totalPqPayloadBytes ?? 5261;
  const pct = Math.min(100, Math.round((totalBytes / 8192) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">ML-DSA-65 Batched Payout Console</h2>
          <p className="text-sm text-slate-400 mt-1">
            Compose up to 10 recipients, run two-pass Soroban simulation, and sign with native CAP-87 FIPS 204 ML-DSA-65.
          </p>
        </div>
        <span className="badge-pill bg-[#7C5CFF]/15 text-[#A78BFA] border border-[#7C5CFF]/40 px-3 py-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          CAP-87 Native Host Verification
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Batch Composer ({rows.length}/10 Recipients)</h3>
            <button
              type="button"
              onClick={addRow}
              disabled={rows.length >= 10}
              className="inline-flex items-center gap-1.5 text-xs font-mono px-3 py-1.5 rounded-lg border border-[#1F2A44] hover:bg-[#12192A] disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Recipient
            </button>
          </div>

          <div className="space-y-2.5">
            {rows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-12 gap-2 items-center bg-[#07090F] border border-[#1F2A44] rounded-lg p-2.5"
              >
                <input
                  value={row.recipient}
                  onChange={(e) => updateRow(idx, { recipient: e.target.value })}
                  placeholder="Recipient G... / C..."
                  className="col-span-5 bg-transparent text-xs font-mono text-slate-200 focus:outline-none"
                />
                <select
                  value={row.asset}
                  onChange={(e) => updateRow(idx, { asset: e.target.value as SupportedAsset })}
                  className="col-span-2 bg-[#0E131F] border border-[#1F2A44] rounded px-2 py-1 text-xs font-mono text-cyan-300"
                >
                  <option value="EURC">EURC</option>
                  <option value="USDT0">USDT0</option>
                  <option value="USDC">USDC</option>
                </select>
                <input
                  value={row.amount}
                  onChange={(e) => updateRow(idx, { amount: e.target.value })}
                  placeholder="Amount"
                  className="col-span-2 bg-[#0E131F] border border-[#1F2A44] rounded px-2 py-1 text-xs font-mono text-right text-white"
                />
                <input
                  value={row.subId}
                  onChange={(e) => updateRow(idx, { subId: e.target.value })}
                  placeholder="sub_id"
                  className="col-span-2 bg-[#0E131F] border border-[#1F2A44] rounded px-2 py-1 text-xs font-mono text-right text-slate-300"
                />
                <button
                  type="button"
                  onClick={() => removeRow(idx)}
                  disabled={rows.length <= 1}
                  className="col-span-1 flex justify-center text-slate-500 hover:text-rose-400 disabled:opacity-30"
                  aria-label={`Remove recipient ${idx + 1}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={runTwoPassSimulation}
              disabled={simulating}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm disabled:opacity-50"
            >
              {simulating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Cpu className="w-4 h-4" />
              )}
              Run Two-Pass Simulation
            </button>
            <button
              type="button"
              onClick={signAndExecute}
              disabled={!simResult || executing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AFF] text-white font-semibold text-sm disabled:opacity-50"
            >
              {executing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              Sign &amp; Execute Batch
            </button>
          </div>
        </div>

        <div className="card-panel p-5 space-y-4">
          <h3 className="text-sm font-semibold">ML-DSA-65 Payload Meter</h3>
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-mono">
              <span className="text-slate-400">PQ Auth Footprint</span>
              <span className="text-[#A78BFA] font-semibold">
                {(totalBytes / 1024).toFixed(2)} KB ({totalBytes.toLocaleString()} B)
              </span>
            </div>
            <div className="w-full h-3 rounded-full bg-[#07090F] border border-[#1F2A44] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#7C5CFF] to-[#22D3EE] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-2">
              <div className="p-2 rounded bg-[#07090F] border border-[#1F2A44]">
                <div className="text-slate-500">Public Key</div>
                <div className="text-white">1,952 B</div>
              </div>
              <div className="p-2 rounded bg-[#07090F] border border-[#1F2A44]">
                <div className="text-slate-500">Signature</div>
                <div className="text-white">3,309 B</div>
              </div>
            </div>
          </div>

          {simResult && (
            <div className="space-y-2 text-[11px] font-mono pt-2 border-t border-[#1F2A44]">
              <div className="flex justify-between">
                <span className="text-slate-500">Batch Nonce</span>
                <span className="text-cyan-300">#{simResult.nonce}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pass 1 CPU</span>
                <span className="text-slate-200">{simResult.pass1CpuInsns.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Pass 2 CPU (+CAP-87)</span>
                <span className="text-emerald-400">{simResult.pass2CpuInsns.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Min Resource Fee</span>
                <span className="text-white">{simResult.minResourceFee} stroops</span>
              </div>
              <div className="p-2 rounded bg-[#07090F] border border-[#1F2A44] break-all text-slate-400">
                Digest: {truncateMid(simResult.pass1AuthPayloadHex, 14, 10)}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card-panel p-5 space-y-3">
        <h3 className="text-sm font-semibold">Live Settlement Feed</h3>
        {feed.length === 0 ? (
          <p className="text-xs font-mono text-slate-500 py-4">
            Run a two-pass simulation and sign a batch to view ML-DSA-65 verified settlements here.
          </p>
        ) : (
          <div className="space-y-2">
            {feed.map((item) => (
              <div
                key={item.batchId + item.timestamp}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#07090F] border border-[#1F2A44] text-xs font-mono"
              >
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="text-white">Batch #{item.nonce}</span>
                  {item.explorerUrl ? (
                    <a
                      href={item.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-300 underline hover:text-white"
                    >
                      {truncateMid(item.txHash, 10, 6)}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="text-slate-500">{truncateMid(item.batchId, 10, 6)}</span>
                  )}
                  {item.ledgerSequence ? (
                    <span className="text-slate-500">ledger #{item.ledgerSequence}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <span className="badge-pill bg-[#7C5CFF]/20 text-[#A78BFA] border border-[#7C5CFF]/40">
                    ML-DSA-65 Verified
                  </span>
                  <span className="text-slate-300">{item.count} recipients</span>
                  <span className="text-cyan-300">{(item.totalPqBytes / 1024).toFixed(2)} KB</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
