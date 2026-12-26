"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, ShieldCheck, Globe } from "lucide-react";
import {
  INDEXER_URL,
  INDEXER_WS_URL,
  type IndexedTransaction,
  type IndexerStats,
  truncateMid,
} from "@/lib/api";

export default function ExplorerPage() {
  const [txs, setTxs] = useState<IndexedTransaction[]>([]);
  const [stats, setStats] = useState<IndexerStats | null>(null);
  const [facilitators, setFacilitators] = useState<
    Array<{ address: string; label: string; protocol: string; source: string }>
  >([]);
  const [protocol, setProtocol] = useState<string>("");
  const [asset, setAsset] = useState<string>("");
  const [confidence, setConfidence] = useState<string>("");
  const [wsConnected, setWsConnected] = useState(false);

  const loadData = useCallback(async () => {
    const params = new URLSearchParams();
    if (protocol) params.set("protocol", protocol);
    if (asset) params.set("asset", asset);
    if (confidence) params.set("confidence", confidence);

    const [txRes, statsRes, facRes] = await Promise.all([
      fetch(`${INDEXER_URL}/v1/transactions?${params.toString()}`),
      fetch(`${INDEXER_URL}/v1/stats`),
      fetch(`${INDEXER_URL}/v1/facilitators`).catch(() => null),
    ]);
    if (txRes.ok) {
      const data = await txRes.json();
      setTxs(data.items || []);
    }
    if (statsRes.ok) {
      setStats(await statsRes.json());
    }
    if (facRes && facRes.ok) {
      const facData = await facRes.json();
      setFacilitators(facData.facilitators || []);
    }
  }, [protocol, asset, confidence]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(INDEXER_WS_URL);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => setWsConnected(false);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "tx" && msg.data) {
            void loadData();
          }
        } catch {
          // ignore malformed event
        }
      };
    } catch {
      setWsConnected(false);
    }
    return () => {
      ws?.close();
    };
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Chain-Wide x402 / MPP Explorer</h2>
          <p className="text-sm text-slate-400 mt-1">
            Live Stellar Testnet index of x402, MPP, and VaultMux transactions across Protocol 30 ledgers.
          </p>
        </div>
        <span
          className={`badge-pill px-3 py-1 border ${
            wsConnected
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-slate-800 text-slate-400 border-slate-700"
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          {wsConnected ? "WebSocket Live" : "Polling Mode"}
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-panel p-4">
          <div className="text-xs font-mono text-slate-400">Indexed Events</div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            {stats?.totalTransactions ?? 0}
          </div>
        </div>
        <div className="card-panel p-4">
          <div className="text-xs font-mono text-slate-400">Total Volume</div>
          <div className="text-2xl font-bold font-mono text-cyan-300 mt-1">
            {stats ? Number(stats.totalVolumeDecimal).toFixed(2) : "0.00"}
          </div>
        </div>
        <div className="card-panel p-4">
          <div className="text-xs font-mono text-slate-400">ML-DSA Verified</div>
          <div className="text-2xl font-bold font-mono text-[#A78BFA] mt-1">
            {stats?.mldsaVerifiedCount ?? 0}
          </div>
        </div>
        <div className="card-panel p-4">
          <div className="text-xs font-mono text-slate-400">Latest Ledger</div>
          <div className="text-2xl font-bold font-mono text-emerald-400 mt-1">
            {stats?.latestLedger ? stats.latestLedger.toLocaleString() : "—"}
          </div>
        </div>
      </div>

      <div className="card-panel p-4 flex flex-wrap items-center gap-3">
        <Globe className="w-4 h-4 text-slate-400" />
        <select
          aria-label="Filter by protocol"
          value={protocol}
          onChange={(e) => setProtocol(e.target.value)}
          className="bg-[#07090F] border border-[#1F2A44] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
        >
          <option value="">All Protocols</option>
          <option value="x402">x402</option>
          <option value="MPP">MPP</option>
          <option value="VaultMux">VaultMux</option>
        </select>

        <select
          aria-label="Filter by asset"
          value={asset}
          onChange={(e) => setAsset(e.target.value)}
          className="bg-[#07090F] border border-[#1F2A44] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
        >
          <option value="">All Assets</option>
          <option value="EURC">EURC</option>
          <option value="USDT0">USDT0</option>
          <option value="USDC">USDC</option>
        </select>

        <select
          aria-label="Filter by confidence tier"
          value={confidence}
          onChange={(e) => setConfidence(e.target.value)}
          className="bg-[#07090F] border border-[#1F2A44] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
        >
          <option value="">All Tiers</option>
          <option value="verified">verified</option>
          <option value="heuristic">heuristic</option>
        </select>
      </div>

      <div className="card-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-[#0B0F1A] text-slate-400 border-b border-[#1F2A44]">
              <tr>
                <th className="px-4 py-3">Protocol</th>
                <th className="px-4 py-3">Confidence</th>
                <th className="px-4 py-3">Tx Hash</th>
                <th className="px-4 py-3">Ledger</th>
                <th className="px-4 py-3">Asset</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">sub_id</th>
                <th className="px-4 py-3">Auth</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2A44]">
              {txs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    {protocol === "MPP"
                      ? "0 MPP transactions — No live MPP traffic detected on Stellar Testnet yet."
                      : "No indexed transactions match these filters."}
                  </td>
                </tr>
              ) : (
                txs.map((tx) => (
                  <tr key={`${tx.tx_hash}-${tx.event_index}`} className="hover:bg-[#12192A]/60">
                    <td className="px-4 py-3">
                      <span
                        className={`badge-pill border ${
                          tx.protocol === "VaultMux"
                            ? "bg-[#7C5CFF]/15 text-[#A78BFA] border-[#7C5CFF]/40"
                            : tx.protocol === "x402"
                              ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                              : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        }`}
                      >
                        {tx.protocol}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`badge-pill ${
                          tx.confidence === "verified"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {tx.confidence}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{truncateMid(tx.tx_hash, 8, 6)}</td>
                    <td className="px-4 py-3 text-slate-400">{tx.ledger_sequence}</td>
                    <td className="px-4 py-3 text-white font-semibold">{tx.asset_symbol}</td>
                    <td className="px-4 py-3 text-right text-slate-200">{tx.amount_decimal}</td>
                    <td className="px-4 py-3 text-cyan-300">{tx.sub_id || "—"}</td>
                    <td className="px-4 py-3">
                      {tx.mldsa_verified ? (
                        <span className="inline-flex items-center gap-1 text-[#A78BFA]">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          ML-DSA-65
                        </span>
                      ) : (
                        <span className="text-slate-500">Ed25519</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {facilitators.length > 0 && (
        <div className="card-panel p-5 space-y-3">
          <h3 className="text-sm font-semibold">Verified x402 / VaultMux Facilitator Registry</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs font-mono">
            {facilitators.map((f) => (
              <div
                key={f.address}
                className="p-3 rounded-lg bg-[#07090F] border border-[#1F2A44] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-white font-sans font-medium">{f.label}</span>
                  <span className="badge-pill bg-emerald-500/15 text-emerald-300">{f.protocol}</span>
                </div>
                <div className="text-cyan-300 break-all">{f.address}</div>
                <div className="text-[10px] text-slate-500">source: {f.source}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
