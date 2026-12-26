"use client";

import { useEffect, useState } from "react";
import { Copy, Layers, Plus, X, Check } from "lucide-react";
import { GATEWAY_URL, INDEXER_URL, type AgentRecord, type VaultSummary, truncateMid } from "@/lib/api";

export default function VaultDashboardPage() {
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [x402Inflows, setX402Inflows] = useState<Record<string, string>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newAlias, setNewAlias] = useState("");
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [sumRes, agRes, statsRes] = await Promise.all([
        fetch(`${GATEWAY_URL}/api/v1/vault/summary`),
        fetch(`${GATEWAY_URL}/api/v1/agents`),
        fetch(`${INDEXER_URL}/v1/stats`).catch(() => null),
      ]);
      if (sumRes.ok) setSummary(await sumRes.json());
      if (agRes.ok) {
        const data = await agRes.json();
        setAgents(data.agents || []);
      }
      if (statsRes && statsRes.ok) {
        const statsData = await statsRes.json();
        const byAsset = statsData.byAsset || {};
        setX402Inflows({
          EURC: byAsset.EURC?.volume || "0.0000000",
          USDT0: byAsset.USDT0?.volume || "0.0000000",
          USDC: byAsset.USDC?.volume || "0.0000000",
        });
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleProvision(e: React.FormEvent) {
    e.preventDefault();
    if (!newAlias.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/agents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alias: newAlias.trim() }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || "Failed to provision agent");
      }
      setNewAlias("");
      setDrawerOpen(false);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  }

  function copyText(value: string) {
    navigator.clipboard?.writeText(value);
    setCopied(value);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">CAP-84 Shared Muxed Vault</h2>
          <p className="text-sm text-slate-400 mt-1">
            Omnibus smart contract vault with isolated <code className="text-cyan-400">uint64 sub_id</code> accounting and SEP-23 <code className="text-[#A78BFA]">W...</code> strkeys.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AFF] text-white font-semibold text-sm"
        >
          <Plus className="w-4 h-4" />
          Provision New Agent
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono">
          {error}
        </div>
      )}

      <div className="card-panel p-5 space-y-3">
        <div className="text-xs font-mono text-slate-400 flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#7C5CFF]" />
          Master Muxed Vault Address (CAP-84 W... Strkey)
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <code className="text-sm font-mono text-[#A78BFA] break-all bg-[#07090F] px-3 py-2 rounded-lg border border-[#1F2A44] flex-1">
            {summary?.masterMuxedAddress || "Loading..."}
          </code>
          {summary?.masterMuxedAddress && (
            <button
              type="button"
              onClick={() => copyText(summary.masterMuxedAddress)}
              className="px-3 py-2 rounded-lg border border-[#1F2A44] bg-[#07090F] hover:bg-[#12192A] text-xs font-mono flex items-center gap-1.5"
            >
              {copied === summary.masterMuxedAddress ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              Copy
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-6 text-[11px] font-mono text-slate-400 pt-1">
          <span>
            Vault Contract:{" "}
            <span className="text-slate-200">
              {summary?.vaultContractId ? truncateMid(summary.vaultContractId, 10, 6) : "—"}
            </span>
          </span>
          <span>
            PQ Controller:{" "}
            <span className="text-slate-200">
              {summary?.pqControllerContractId
                ? truncateMid(summary.pqControllerContractId, 10, 6)
                : "—"}
            </span>
          </span>
          <span>
            Batch Nonce: <span className="text-cyan-300">{summary?.batchNonce ?? 1}</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(["EURC", "USDT0", "USDC"] as const).map((asset) => (
          <div key={asset} className="card-panel p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-slate-400">Pooled {asset}</span>
              <span className="badge-pill bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                7 decimals
              </span>
            </div>
            <div className="text-2xl font-bold font-mono text-white">
              {summary?.balances?.[asset] ?? "0.0000000"}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-1">
              On-chain liability (deposit_muxed):{" "}
              <span className="text-emerald-300">
                {summary?.liabilities?.[asset] ?? "0.0000000"} {asset}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              Indexed x402 inflows (transfer):{" "}
              <span className="text-cyan-300">
                {x402Inflows[asset] ?? "0.0000000"} {asset}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="card-panel overflow-hidden">
        <div className="p-4 border-b border-[#1F2A44] flex items-center justify-between">
          <h3 className="text-sm font-semibold">Tenant / AI Agent Directory</h3>
          <span className="text-xs font-mono text-slate-500">{agents.length} registered</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-[#0B0F1A] text-slate-400 border-b border-[#1F2A44]">
              <tr>
                <th className="px-4 py-3">Alias</th>
                <th className="px-4 py-3">uint64 sub_id</th>
                <th className="px-4 py-3">Derived W... Address</th>
                <th className="px-4 py-3 text-right">EURC</th>
                <th className="px-4 py-3 text-right">USDT0</th>
                <th className="px-4 py-3 text-right">USDC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2A44]">
              {agents.map((ag) => (
                <tr key={ag.subId} className="hover:bg-[#12192A]/60">
                  <td className="px-4 py-3 text-white font-semibold font-sans">{ag.alias}</td>
                  <td className="px-4 py-3 text-cyan-300">{ag.subId}</td>
                  <td className="px-4 py-3 text-[#A78BFA]">
                    <div className="flex items-center gap-2">
                      <span>{truncateMid(ag.muxedAddress, 10, 8)}</span>
                      <button
                        type="button"
                        onClick={() => copyText(ag.muxedAddress)}
                        className="text-slate-500 hover:text-white"
                        aria-label={`Copy address for ${ag.alias}`}
                      >
                        {copied === ag.muxedAddress ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right text-slate-200">{ag.balances.EURC}</td>
                  <td className="px-4 py-3 text-right text-slate-200">{ag.balances.USDT0}</td>
                  <td className="px-4 py-3 text-right text-slate-200">{ag.balances.USDC}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex justify-end">
          <div className="w-full max-w-md bg-[#0B0F1A] border-l border-[#1F2A44] h-full p-6 flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-[#1F2A44]">
              <h3 className="text-lg font-bold">Provision New Agent</h3>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="text-slate-400 hover:text-white"
                aria-label="Close drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleProvision} className="mt-6 space-y-4 flex-1">
              <div>
                <label className="block text-xs font-mono text-slate-400 mb-2">
                  Agent / Tenant Alias
                </label>
                <input
                  type="text"
                  required
                  value={newAlias}
                  onChange={(e) => setNewAlias(e.target.value)}
                  placeholder="e.g. arbitrage-copilot-01"
                  className="w-full rounded-lg bg-[#07090F] border border-[#1F2A44] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C5CFF]"
                />
              </div>
              <p className="text-xs text-slate-400">
                Assigns the next unique <code className="text-cyan-400">uint64 sub_id</code> and
                derives a valid SEP-23 / CAP-84 <code className="text-[#A78BFA]">W...</code> muxed
                contract address bound to the omnibus vault.
              </p>
              <button
                type="submit"
                disabled={creating}
                className="w-full py-2.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6D4AFF] text-white font-semibold text-sm disabled:opacity-50"
              >
                {creating ? "Provisioning..." : "Create Agent & Derive W... Address"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
