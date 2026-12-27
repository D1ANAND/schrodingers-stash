"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Database,
  Layers,
  Loader2,
  LockKeyhole,
  Plus,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import * as varialSdk from "@stellar/varial-sdk";
import { authorizeEntry, Transaction, xdr } from "@stellar/stellar-sdk";
import { useWallet } from "@/components/WalletProvider";
import {
  GATEWAY_URL,
  INDEXER_URL,
  type AgentRecord,
  type IndexedTransaction,
  type SupportedAsset,
  type VaultSummary,
  truncateMid,
} from "@/lib/api";
import {
  AssetSelector,
  Badge,
  CopyButton,
  DEFAULT_PQ_CONTROLLER_ID,
  DEFAULT_VAULT_CONTRACT_ID,
  Dot,
  Drawer,
  PageHeading,
  Panel,
  PanelHeading,
  ReceiptLinks,
  SUPPORTED_ASSETS,
} from "@/components/console/ui";

function formatStroopsBigInt(raw: bigint): string {
  const unit = BigInt(10000000);
  const whole = raw / unit;
  const frac = (raw % unit).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}

export default function VaultDashboardPage() {
  const { walletAddress, connectWallet } = useWallet();
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [x402Inflows, setX402Inflows] = useState<Record<SupportedAsset, string>>({
    EURC: "0.0000000",
    USDT0: "0.0000000",
    USDC: "0.0000000",
  });
  const [x402InflowsCapped, setX402InflowsCapped] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<SupportedAsset>("USDT0");
  const [selectedSubId, setSelectedSubId] = useState<string>("1001");
  const [depositAmount, setDepositAmount] = useState<string>("10.0000000");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newAlias, setNewAlias] = useState("");
  const [depositing, setDepositing] = useState(false);
  const [depositStep, setDepositStep] = useState<string>("");
  const [depositError, setDepositError] = useState<string | null>(null);
  const [depositReceipt, setDepositReceipt] = useState<{
    txHash: string;
    transferTxHash?: string;
    ledgerSequence: number;
    amount: string;
    asset: SupportedAsset;
  } | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumRes, agRes, x402Res] = await Promise.all([
        fetch(`${GATEWAY_URL}/api/v1/vault/summary`),
        fetch(`${GATEWAY_URL}/api/v1/agents`),
        fetch(`${INDEXER_URL}/v1/transactions?protocol=x402&limit=200`),
      ]);

      const failures: string[] = [];
      if (!sumRes.ok) failures.push(`vault summary (${sumRes.status})`);
      if (!agRes.ok) failures.push(`agents (${agRes.status})`);
      if (!x402Res.ok) failures.push(`x402 inflows (${x402Res.status})`);

      if (sumRes.ok) setSummary(await sumRes.json());
      if (agRes.ok) {
        const data = await agRes.json();
        const loaded: AgentRecord[] = data.agents || [];
        setAgents(loaded);
        if (loaded.length > 0) {
          setSelectedSubId((prev) => (loaded.some((a) => a.subId === prev) ? prev : loaded[0].subId));
        }
      }
      if (x402Res.ok) {
        const x402Data = (await x402Res.json()) as {
          items?: IndexedTransaction[];
          total?: number;
        };
        const totals: Record<SupportedAsset, bigint> = {
          EURC: BigInt(0),
          USDT0: BigInt(0),
          USDC: BigInt(0),
        };
        for (const item of x402Data.items || []) {
          const sym = (item.asset_symbol || "").toUpperCase();
          if (sym === "EURC" || sym === "USDT0" || sym === "USDC") {
            if (/^\d+$/.test(item.amount_raw || "")) {
              totals[sym] += BigInt(item.amount_raw);
            }
          }
        }
        setX402Inflows({
          EURC: formatStroopsBigInt(totals.EURC),
          USDT0: formatStroopsBigInt(totals.USDT0),
          USDC: formatStroopsBigInt(totals.USDC),
        });
        setX402InflowsCapped(
          Number(x402Data.total ?? 0) > (x402Data.items?.length ?? 0)
        );
      }

      if (failures.length > 0) {
        setError(
          `Some live endpoints failed: ${failures.join(", ")}. If hosted on Render Free Tier, wait ~30s for cold start and retry.`
        );
      }
    } catch (err) {
      setError(
        `Unable to reach gateway or indexer (${(err as Error).message}). If hosted on Render Free Tier, services may still be waking up.`
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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

  const vaultBalanceNum = Number(summary?.balances?.[selectedAsset] ?? 0);
  const vaultLiabilityNum = Number(summary?.liabilities?.[selectedAsset] ?? 0);
  const solvent = vaultBalanceNum >= vaultLiabilityNum;
  const reserve = Math.max(0, vaultBalanceNum - vaultLiabilityNum).toFixed(7);
  const vaultContractId = summary?.vaultContractId || DEFAULT_VAULT_CONTRACT_ID;
  const pqContractId = summary?.pqControllerContractId || DEFAULT_PQ_CONTROLLER_ID;
  const selectedAgent = agents.find((a) => a.subId === selectedSubId) || agents[0] || null;
  const selectedAssetMeta = summary?.assets?.find((a) => a.symbol === selectedAsset);

  const parsedStroops = (() => {
    const n = Number(depositAmount);
    if (!Number.isFinite(n) || n <= 0) return "0";
    return Math.round(n * 1e7).toString();
  })();

  const invokePreview = selectedAgent
    ? `stellar contract invoke --id ${vaultContractId} --network testnet -- deposit_muxed --from <YOUR_G_ADDR> --to ${selectedAgent.muxedAddress} --asset ${selectedAssetMeta?.contractId || "<ASSET_SAC_ID>"} --amount ${parsedStroops}`
    : "";

  return (
    <>
      <PageHeading
        eyebrow="ONE VAULT. EVERY AGENT."
        title="CAP-84 Shared"
        accent="Muxed Vault"
        description="A single Soroban omnibus vault with isolated uint64 sub_id accounting and SEP-23 W... strkeys."
      >
        <button
          type="button"
          className="button primary small"
          onClick={() => setDrawerOpen(true)}
        >
          <Plus size={14} />
          Provision New Agent
        </button>
      </PageHeading>

      {error ? (
        <div className="wallet-banner flex items-start gap-2" role="alert">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{error}</div>
            <button
              type="button"
              className="underline font-semibold text-[10px]"
              onClick={() => void refresh()}
            >
              Retry vault sync
            </button>
          </div>
        </div>
      ) : null}

      {loading && !summary ? (
        <div className="inset-panel mb-5 flex items-center gap-2 text-[11px] mono text-muted-foreground">
          <Loader2 size={14} className="spinner" />
          Loading live on-chain vault balances and Supabase agents…
        </div>
      ) : null}

      <div className="vault-stats">
        <Panel className="stat-card">
          <div className="stat-top">
            On-Chain Vault Balance
            <LockKeyhole />
          </div>
          <div className="vault-value mono">
            {summary?.balances?.[selectedAsset] ?? "0.0000000"}
            <small>{selectedAsset}</small>
          </div>
          <div className="balance-extras mono">
            {SUPPORTED_ASSETS.filter((a) => a !== selectedAsset).map((a) => (
              <span key={a}>
                {summary?.balances?.[a] ?? "0.0000000"} {a}
              </span>
            ))}
          </div>
        </Panel>

        <Panel className="stat-card">
          <div className="stat-top">
            Total Agent Liabilities
            <ShieldCheck />
          </div>
          <div className="vault-value mono">
            {summary?.liabilities?.[selectedAsset] ?? "0.0000000"}
            <small>{selectedAsset}</small>
          </div>
          <div className="space-y-1">
            <Badge tone={solvent ? "mint" : "warn"}>
              <CheckCircle2 size={11} />
              {solvent ? "Solvent · Exact to the Stroop" : "Check liabilities"}
            </Badge>
            <div className="mono text-[9px] text-muted-foreground pt-1">
              On-chain liability (deposit_muxed):{" "}
              <span className="text-foreground font-semibold">
                {summary?.liabilities?.[selectedAsset] ?? "0.0000000"} {selectedAsset}
              </span>
            </div>
            <div className="mono text-[9px] text-muted-foreground">
              Indexed x402 inflows{x402InflowsCapped ? " (latest 200)" : ""}:{" "}
              <span className="text-violet font-semibold">
                {x402Inflows[selectedAsset]} {selectedAsset}
              </span>
            </div>
          </div>
        </Panel>

        <Panel className="stat-card">
          <div className="stat-top">
            Vault Contract State
            <Database />
          </div>
          <div className="flex items-end gap-3 mt-4 mb-3">
            <span className="stat-value !m-0">{summary?.batchNonce ?? "—"}</span>
            <span className="text-[10px] text-muted-foreground pb-1">Batch nonce</span>
          </div>
          <div className="contract-row">
            <span className="mono">{truncateMid(vaultContractId, 8, 6)}</span>
            <CopyButton value={vaultContractId} label="Copy vault contract ID" />
          </div>
          <div className="flex items-center justify-between text-[9px] text-muted-foreground mt-1">
            <span>pq_controller: {truncateMid(pqContractId, 6, 4)}</span>
            <p className="helper">
              Varial signs a flat <span className="mono">token.transfer</span> (workaround for
              Varial&apos;s current CAP-84 <span className="mono">W...</span> preview limitation);
              the gateway immediately relays <span className="mono">deposit_muxed</span> into the
              selected sub-account on Testnet.
            </p>
            <a
              href={`https://lab.stellar.org/r/testnet/contract/${vaultContractId}`}
              target="_blank"
              rel="noreferrer"
              className="text-violet font-semibold hover:underline inline-flex items-center gap-0.5"
            >
              Lab <ArrowUpRight size={10} />
            </a>
          </div>
        </Panel>
      </div>

      <Panel className="mb-5">
        <div className="panel-body !py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <Layers size={14} className="text-violet" />
            Master Muxed Vault Address (CAP-84 W... Strkey)
          </div>
          <div className="flex items-center gap-2 flex-1 min-w-[260px] justify-end">
            <code className="mono text-[11px] text-violet break-all">
              {summary?.masterMuxedAddress || "Loading…"}
            </code>
            {summary?.masterMuxedAddress ? (
              <CopyButton value={summary.masterMuxedAddress} label="Copy master muxed address" />
            ) : null}
          </div>
        </div>
      </Panel>

      <div className="vault-workspace">
        <div>
          <Panel>
            <PanelHeading
              icon={<Bot />}
              title="Agent sub-accounts"
              detail="Live Supabase registry & on-chain virtual balances"
            >
              <Badge>{agents.length} Registered</Badge>
            </PanelHeading>
            <div className="table-scroll">
              <table className="console-table">
                <thead>
                  <tr>
                    <th>Agent / sub_id</th>
                    <th>Derived W...</th>
                    <th className="text-right">EURC</th>
                    <th className="text-right">USDT0</th>
                    <th className="text-right">USDC</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((ag) => (
                    <tr key={ag.subId}>
                      <td>
                        <div className="agent-cell">
                          <span className="agent-avatar">
                            <Bot size={15} />
                          </span>
                          <div>
                            <div className="font-medium text-foreground">{ag.alias}</div>
                            <div className="agent-label mono">#{ag.subId}</div>
                          </div>
                        </div>
                      </td>
                      <td className="mono text-violet">
                        <div className="flex items-center gap-1.5">
                          <span>{truncateMid(ag.muxedAddress, 8, 6)}</span>
                          <CopyButton
                            value={ag.muxedAddress}
                            label={`Copy address for ${ag.alias}`}
                          />
                        </div>
                      </td>
                      <td className="mono text-right">{ag.balances.EURC}</td>
                      <td className="mono text-right">{ag.balances.USDT0}</td>
                      <td className="mono text-right">{ag.balances.USDC}</td>
                      <td>
                        <Badge tone="mint">
                          <Dot />
                          Active
                        </Badge>
                      </td>
                    </tr>
                  ))}
                  {agents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center text-muted-foreground py-8">
                        {loading ? "Loading registered agents…" : error ? "Unable to load agents." : "No agents registered yet."}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <div className="table-bottom">
              <span>CAP-84 · Isolated sub-account accounting</span>
              <span className="mono">{agents.length} sub-accounts</span>
            </div>
          </Panel>

          <div className="solvency-note">
            <ShieldCheck size={20} />
            <div>
              <h3>Every liability has a home.</h3>
              <p>
                The vault maintains a{" "}
                <span className="mono font-semibold text-foreground">
                  {reserve} {selectedAsset}
                </span>{" "}
                unallocated reserve above total on-chain agent liabilities (e.g., loose x402
                transfers sent directly to <span className="mono">W...</span>).
              </p>
            </div>
          </div>
        </div>

        <Panel>
          <PanelHeading
            icon={<ArrowDownToLine />}
            title="Deposit instructions"
            detail="Invoke real deposit_muxed on Stellar Testnet"
          >
            <Badge tone="violet">deposit_muxed</Badge>
          </PanelHeading>
          <div className="panel-body space-y-4">
            <div className="field-group !mb-0">
              <label className="field-label" htmlFor="agent-select">
                Agent sub-account
              </label>
              <select
                id="agent-select"
                className="console-select w-full mono"
                value={selectedSubId}
                onChange={(e) => setSelectedSubId(e.target.value)}
              >
                {agents.map((a) => (
                  <option key={a.subId} value={a.subId}>
                    #{a.subId} · {a.alias}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group !mb-0">
              <div className="field-label">Asset</div>
              <AssetSelector value={selectedAsset} onChange={setSelectedAsset} />
            </div>

            <div className="field-group !mb-0">
              <label className="field-label" htmlFor="deposit-amount">
                Amount<span>{selectedAsset} (7 decimals)</span>
              </label>
              <input
                id="deposit-amount"
                className="text-field mono"
                inputMode="decimal"
                placeholder="10.0000000"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
              />
            </div>

            {selectedAgent ? (
              <div className="inset-panel space-y-2">
                <div className="flex items-center justify-between text-[9px] text-muted-foreground uppercase tracking-wider">
                  <span>Exact CLI invocation (real Testnet tx)</span>
                  <CopyButton value={invokePreview} label="Copy deposit_muxed CLI command" />
                </div>
                <pre className="mono text-[9px] text-foreground whitespace-pre-wrap break-all leading-relaxed">
                  {invokePreview}
                </pre>
              </div>
            ) : null}

            <button
              type="button"
              className="button primary full"
              disabled={depositing || !selectedAgent}
              onClick={async () => {
                if (!walletAddress) {
                  await connectWallet();
                  return;
                }
                if (!selectedAgent) return;
                setDepositing(true);
                setDepositStep("Preparing transaction…");
                setDepositError(null);
                try {
                  const prepRes = await fetch(`${GATEWAY_URL}/api/v1/vault/prepare-deposit`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      from: walletAddress,
                      muxedAddress: selectedAgent.muxedAddress,
                      asset: selectedAsset,
                      amount: depositAmount,
                    }),
                  });
                  const prepData = await prepRes.json();
                  if (!prepRes.ok) {
                    throw new Error(prepData.error || "Failed to prepare deposit_muxed");
                  }
                  const { unsignedTxXdr, validUntilLedgerSeq, networkPassphrase } = prepData as {
                    unsignedTxXdr: string;
                    validUntilLedgerSeq: number;
                    networkPassphrase: string;
                  };
                  const tx = new Transaction(unsignedTxXdr, networkPassphrase);
                  const op = tx.operations[0];
                  if (!op || op.type !== "invokeHostFunction" || !op.auth || op.auth.length === 0) {
                    throw new Error("Simulated deposit_muxed transaction has no auth entry to sign");
                  }
                  setDepositStep("Waiting for Varial signature…");
                  op.auth[0] = await authorizeEntry(
                    op.auth[0],
                    async (preimage: xdr.HashIdPreimage) => {
                      const signed = await Promise.race([
                        varialSdk.signAuthEntry(preimage.toXDR("base64"), {
                          networkPassphrase,
                          address: walletAddress,
                        }),
                        new Promise<never>((_, reject) =>
                          setTimeout(
                            () =>
                              reject(
                                new Error(
                                  "Varial did not respond within 30s — check if the Varial extension is unlocked and reload the tab."
                                )
                              ),
                            30_000
                          )
                        ),
                      ]);
                      if (signed.error || !signed.signedAuthEntry) {
                        const msg =
                          typeof signed.error === "string"
                            ? signed.error
                            : signed.error?.message || "Varial auth entry signing cancelled";
                        throw new Error(msg);
                      }
                      return Buffer.from(signed.signedAuthEntry, "base64");
                    },
                    validUntilLedgerSeq,
                    networkPassphrase
                  );
                  setDepositStep("Confirming transfer & vault deposit…");
                  const subRes = await fetch(`${GATEWAY_URL}/api/v1/vault/submit-deposit`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      signedXdr: tx.toXDR(),
                      muxedAddress: selectedAgent.muxedAddress,
                      asset: selectedAsset,
                      amount: depositAmount,
                    }),
                  });
                  const subData = await subRes.json();
                  if (!subRes.ok) {
                    throw new Error(subData.error || "Failed to submit deposit_muxed");
                  }
                  setDepositReceipt({
                    txHash: subData.txHash,
                    transferTxHash: subData.transferTxHash,
                    ledgerSequence: subData.ledgerSequence,
                    amount: depositAmount,
                    asset: selectedAsset,
                  });
                  await refresh();
                } catch (err) {
                  console.error("[vault-deposit]", err);
                  setDepositError((err as Error).message);
                } finally {
                  setDepositing(false);
                  setDepositStep("");
                }
              }}
            >
              {depositing ? <Loader2 size={14} className="spinner" /> : <Wallet size={14} />}
              {!walletAddress
                ? "Connect Varial to Deposit"
                : depositing
                  ? depositStep || "Signing & Submitting…"
                  : `Deposit ${depositAmount} ${selectedAsset} via Varial`}
            </button>

            {depositError ? <p className="notice error">{depositError}</p> : null}

            {depositReceipt ? (
              <div className="inset-panel space-y-2">
                <div className="flex items-center gap-2 text-[11px] font-bold text-foreground">
                  <CheckCircle2 size={14} />
                  Deposited {depositReceipt.amount} {depositReceipt.asset}
                </div>
                <div className="mono text-[10px] text-muted-foreground">
                  deposit_muxed: {truncateMid(depositReceipt.txHash, 10, 8)} · ledger #{depositReceipt.ledgerSequence}
                  {depositReceipt.transferTxHash ? (
                    <>
                      <br />
                      transfer tx: {truncateMid(depositReceipt.transferTxHash, 10, 8)}
                    </>
                  ) : null}
                </div>
                <ReceiptLinks txHash={depositReceipt.txHash} contractId={vaultContractId} lab />
              </div>
            ) : null}

            <p className="helper">
              Varial signs a flat <span className="mono">token.transfer</span> (workaround for
              Varial&apos;s current CAP-84 <span className="mono">W...</span> preview limitation);
              the gateway immediately relays <span className="mono">deposit_muxed</span> into the
              selected sub-account on Testnet.
            </p>
            <a
              href={`https://lab.stellar.org/r/testnet/contract/${vaultContractId}`}
              target="_blank"
              rel="noreferrer"
              className="button secondary full"
            >
              Open vault_mux in Stellar Lab <ArrowUpRight size={14} />
            </a>
          </div>
        </Panel>
      </div>

      <Drawer
        open={drawerOpen}
        title="Provision New Agent"
        description="Registers a new agent in Supabase and derives its unique CAP-84 W... muxed contract address."
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={handleProvision} className="space-y-4">
          <div className="field-group !mb-0">
            <label className="field-label" htmlFor="new-agent-alias">
              Agent / Tenant Alias
            </label>
            <input
              id="new-agent-alias"
              type="text"
              required
              value={newAlias}
              onChange={(e) => setNewAlias(e.target.value)}
              placeholder="e.g. arbitrage-copilot-01"
              className="text-field"
            />
          </div>
          <p className="helper">
            Assigns the next unique <code className="mono text-primary">uint64 sub_id</code> and
            derives a valid SEP-23 / CAP-84 <code className="mono text-violet">W...</code> strkey
            bound to <code className="mono">{truncateMid(vaultContractId, 8, 6)}</code>.
          </p>
          <button type="submit" disabled={creating} className="button primary full">
            {creating ? "Provisioning…" : "Create Agent & Derive W... Address"}
          </button>
        </form>
      </Drawer>
    </>
  );
}
