"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCheck,
  Cpu,
  Fingerprint,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  Zap,
} from "lucide-react";
import {
  GATEWAY_URL,
  INDEXER_URL,
  type IndexedTransaction,
  type SupportedAsset,
  type TwoPassSimulationResult,
  type VaultSummary,
  truncateMid,
} from "@/lib/api";
import {
  Badge,
  Dot,
  PageHeading,
  Panel,
  PanelHeading,
  ReceiptLinks,
  SUPPORTED_ASSETS,
} from "@/components/console/ui";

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
  nonce?: number;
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
  const [latestIndexedPayout, setLatestIndexedPayout] = useState<IndexedTransaction | null>(null);
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMetadata = useCallback(async () => {
    setLoadingMeta(true);
    setMetaError(null);
    try {
      const [sumRes, txRes] = await Promise.all([
        fetch(`${GATEWAY_URL}/api/v1/vault/summary`),
        fetch(`${INDEXER_URL}/v1/transactions?protocol=VaultMux&limit=20`),
      ]);
      const failures: string[] = [];
      if (!sumRes.ok) failures.push(`vault summary (${sumRes.status})`);
      if (!txRes.ok) failures.push(`latest VaultMux payout (${txRes.status})`);

      if (sumRes.ok) {
        setSummary(await sumRes.json());
      }
      if (txRes.ok) {
        const txData = (await txRes.json()) as { items?: IndexedTransaction[] };
        const items = txData.items || [];
        const latestPayout =
          items.find(
            (tx) =>
              tx.event_type === "VaultPayout" ||
              tx.event_type === "BatchExecuted" ||
              tx.mldsa_verified
          ) || null;
        setLatestIndexedPayout(latestPayout);
      }

      if (failures.length > 0) {
        setMetaError(
          `Unable to load: ${failures.join(", ")}. If hosted on Render Free Tier, wait ~30s for cold start and retry.`
        );
      }
    } catch (err) {
      setMetaError(
        `Unable to reach gateway or indexer (${(err as Error).message}).`
      );
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  function addRow() {
    if (rows.length >= 10) return;
    setRows([
      ...rows,
      {
        recipient: "",
        asset: "USDT0",
        amount: "1.00",
        subId: "1001",
      },
    ]);
    setSimResult(null);
  }

  function removeRow(index: number) {
    if (rows.length <= 1) return;
    setRows(rows.filter((_, idx) => idx !== index));
    setSimResult(null);
  }

  function updateRow(index: number, patch: Partial<PayoutRow>) {
    setRows(rows.map((r, idx) => (idx === index ? { ...r, ...patch } : r)));
    setSimResult(null);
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
            (data.txHash ? `https://horizon-testnet.stellar.org/transactions/${data.txHash}` : undefined),
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
      void loadMetadata();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExecuting(false);
    }
  }

  const pass1Cpu = simResult?.pass1CpuInsns ?? null;
  const pass2Cpu = simResult?.pass2CpuInsns ?? null;
  const cpuDelta =
    pass1Cpu !== null && pass2Cpu !== null ? Math.max(0, pass2Cpu - pass1Cpu) : null;
  const pass1Pct =
    pass1Cpu !== null && pass2Cpu !== null && pass2Cpu > 0
      ? Math.min(100, Math.round((pass1Cpu / pass2Cpu) * 100))
      : 0;
  const pkBytes = simResult?.mldsaPublicKeyBytes ?? 1952;
  const sigBytes = simResult?.mldsaSignatureBytes ?? 3309;
  const totalBytes = simResult?.totalPqPayloadBytes ?? pkBytes + sigBytes;
  const feeStroops = simResult?.minResourceFee ?? null;
  const feeXlm = feeStroops !== null ? (Number(feeStroops) / 1e7).toFixed(7) : null;

  const totals = rows.reduce<Record<SupportedAsset, number>>(
    (acc, r) => {
      const amt = Number(r.amount);
      if (Number.isFinite(amt) && amt > 0) acc[r.asset] += amt;
      return acc;
    },
    { EURC: 0, USDT0: 0, USDC: 0 }
  );

  const latestFeed = feed[0] || null;
  const pqContractId = summary?.pqControllerContractId || null;
  const vaultContractId = summary?.vaultContractId || null;

  return (
    <>
      <PageHeading
        eyebrow="POST-QUANTUM. PRESENT TENSE."
        title="ML-DSA-65 Batched"
        accent="Payout Console"
        description="Compose up to 10 recipients, run two-pass Soroban simulation, and sign with native CAP-87 FIPS 204 ML-DSA-65."
      >
        <Badge tone="mint">
          <ShieldCheck size={12} />
          Protocol 30 · CAP-87
        </Badge>
      </PageHeading>

      {metaError ? (
        <div role="alert" className="wallet-banner flex items-start gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{metaError}</div>
            <button
              type="button"
              className="underline font-semibold text-[10px]"
              onClick={() => void loadMetadata()}
            >
              Retry loading live contract metadata
            </button>
          </div>
        </div>
      ) : null}

      <div className="payout-workspace">
        <div>
          <Panel>
            <PanelHeading
              icon={<Users />}
              title="Batch payout builder"
              detail="Build once. Settle together on Stellar Testnet."
            >
              <Badge>{rows.length}/10 Recipients</Badge>
            </PanelHeading>
            <div className="panel-body">
              <div className="recipient-headers">
                <span>RECIPIENT ADDRESS</span>
                <span>AMOUNT</span>
                <span>ASSET</span>
                <span>SUB_ID</span>
                <span />
              </div>

              {rows.map((row, idx) => (
                <div className="recipient-row" key={idx}>
                  <input
                    className="text-field"
                    aria-label={`Recipient ${idx + 1} address`}
                    value={row.recipient}
                    onChange={(e) => updateRow(idx, { recipient: e.target.value })}
                    placeholder="G... / C... recipient address"
                  />
                  <input
                    className="text-field text-right"
                    aria-label={`Recipient ${idx + 1} amount`}
                    inputMode="decimal"
                    value={row.amount}
                    onChange={(e) => updateRow(idx, { amount: e.target.value })}
                  />
                  <select
                    aria-label={`Recipient ${idx + 1} asset`}
                    className="console-select mono"
                    value={row.asset}
                    onChange={(e) => updateRow(idx, { asset: e.target.value as SupportedAsset })}
                  >
                    {SUPPORTED_ASSETS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                  <input
                    className="text-field text-right"
                    aria-label={`Recipient ${idx + 1} sub_id`}
                    value={row.subId}
                    onChange={(e) => updateRow(idx, { subId: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove recipient ${idx + 1}`}
                    disabled={rows.length <= 1}
                    onClick={() => removeRow(idx)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}

              <button
                type="button"
                className="add-recipient"
                onClick={addRow}
                disabled={rows.length >= 10}
              >
                <Plus size={13} />
                Add Recipient
              </button>

              <div className="batch-total">
                <span>Total batch amount</span>
                <div className="text-right space-y-0.5">
                  {SUPPORTED_ASSETS.filter((a) => totals[a] > 0).map((a) => (
                    <div key={a}>
                      <strong>
                        {totals[a].toFixed(2)} {a}
                      </strong>
                    </div>
                  ))}
                  {!SUPPORTED_ASSETS.some((a) => totals[a] > 0) ? <strong>0.00 USDT0</strong> : null}
                </div>
              </div>

              {error ? <p className="notice error !mt-0 mb-3">{error}</p> : null}

              <div className="batch-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void runTwoPassSimulation()}
                  disabled={simulating}
                >
                  {simulating ? <Loader2 className="spinner" size={13} /> : <Cpu size={13} />}
                  Run Two-Pass Simulation
                </button>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => void signAndExecute()}
                  disabled={!simResult || executing}
                >
                  {executing ? <Loader2 className="spinner" size={13} /> : <Send size={13} />}
                  Sign &amp; Execute Batch
                </button>
              </div>

              <p className="helper flex items-center justify-center gap-1.5">
                <ShieldCheck size={12} />
                ML-DSA-65 authenticated · Individual failures quarantine safely
              </p>
            </div>
          </Panel>

          <Panel className="execution-card">
            <PanelHeading icon={<CheckCheck />} title="Execution receipt">
              <Badge tone={latestFeed || latestIndexedPayout ? "mint" : "muted"}>
                <Dot />
                {latestFeed
                  ? `Batch #${latestFeed.nonce} settled`
                  : latestIndexedPayout
                    ? "Latest indexed payout"
                    : "Awaiting execution"}
              </Badge>
            </PanelHeading>
            <div className="panel-body space-y-4">
              {latestFeed ? (
                <div className="space-y-3">
                  <div className="execution-status">
                    <CheckCheck />
                    <div>
                      <h3>{latestFeed.count} Recipients · ML-DSA-65 Verified</h3>
                      <p className="mono">
                        Nonce #{latestFeed.nonce}
                        {latestFeed.ledgerSequence ? ` · ledger #${latestFeed.ledgerSequence}` : ""}
                        {" · "}
                        {(latestFeed.totalPqBytes / 1024).toFixed(2)} KB
                      </p>
                    </div>
                  </div>
                  <ReceiptLinks
                    txHash={latestFeed.txHash}
                    contractId={pqContractId || undefined}
                    lab={Boolean(pqContractId)}
                  />
                </div>
              ) : latestIndexedPayout ? (
                <div className="space-y-3">
                  <div className="execution-status">
                    <CheckCheck />
                    <div>
                      <h3>
                        {latestIndexedPayout.event_type} · {latestIndexedPayout.amount_decimal}{" "}
                        {latestIndexedPayout.asset_symbol}
                      </h3>
                      <p className="mono">
                        ledger #{latestIndexedPayout.ledger_sequence.toLocaleString("en-US")} ·{" "}
                        {truncateMid(latestIndexedPayout.tx_hash, 10, 6)}
                        {latestIndexedPayout.mldsa_verified ? " · ML-DSA-65" : ""}
                      </p>
                    </div>
                  </div>
                  <ReceiptLinks
                    txHash={latestIndexedPayout.tx_hash}
                    contractId={pqContractId || undefined}
                    lab={Boolean(pqContractId)}
                  />
                </div>
              ) : (
                <div className="empty-response !min-h-[100px]">
                  {loadingMeta ? (
                    <Loader2 size={22} className="spinner" />
                  ) : (
                    <Fingerprint size={24} />
                  )}
                  <h3>
                    {loadingMeta
                      ? "Loading latest indexed payout…"
                      : "No payout executed in this session yet."}
                  </h3>
                  <p>
                    {loadingMeta
                      ? "Checking indexer for confirmed VaultMux payout events."
                      : "Run a two-pass simulation and sign a batch to record a live receipt here."}
                  </p>
                </div>
              )}

              {feed.length > 1 ? (
                <div className="pt-3 border-t border-border space-y-2">
                  {feed.slice(1).map((item) => (
                    <div
                      key={item.batchId + item.timestamp}
                      className="flex flex-wrap items-center justify-between gap-2 text-[10px] mono text-muted-foreground"
                    >
                      <span>
                        Batch #{item.nonce} · {item.count} recipients
                      </span>
                      {item.explorerUrl ? (
                        <a
                          href={item.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-violet font-semibold hover:underline inline-flex items-center gap-1"
                        >
                          {truncateMid(item.txHash, 8, 6)} <ArrowUpRight size={10} />
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </Panel>
        </div>

        <Panel>
          <PanelHeading
            icon={<Fingerprint />}
            title="Two-pass verification"
            detail="Post-quantum security, measured."
          >
            <Badge tone={simResult ? "mint" : "muted"}>
              {simResult ? "Live simulation" : "Awaiting simulation"}
            </Badge>
          </PanelHeading>
          <div className="panel-body">
            <div className="telemetry-passes">
              <div className="pass-card">
                <div className="pass-label">PASS 01</div>
                <h3>Base Soroban execution</h3>
                <div className="cpu-value mono">
                  {pass1Cpu !== null ? pass1Cpu.toLocaleString("en-US") : "—"}
                </div>
                <div className="cpu-unit">CPU instructions</div>
                <div className="cpu-bar">
                  <div style={{ width: `${pass1Pct}%` }} />
                </div>
              </div>
              <div className="pass-card highlight">
                <div className="pass-label text-primary">PASS 02</div>
                <h3>+ CAP-87 verification</h3>
                <div className="cpu-value mono text-primary">
                  {pass2Cpu !== null ? pass2Cpu.toLocaleString("en-US") : "—"}
                </div>
                <div className="cpu-unit">CPU instructions</div>
                <div className="cpu-bar">
                  <div style={{ width: pass2Cpu !== null ? "100%" : "0%" }} />
                </div>
              </div>
            </div>

            <div className="delta">
              <ArrowUpRight size={12} />
              <span className="mono">
                {cpuDelta !== null ? `+${cpuDelta.toLocaleString("en-US")} insns` : "Run simulation to measure delta"}
              </span>
              <span className="text-muted-foreground">· Native ml_dsa_65_verify</span>
            </div>

            <div className="payload-title">
              <span>
                {simResult ? "Post-quantum auth payload" : "ML-DSA-65 auth payload spec"}
              </span>
              <span className="mono text-violet">{totalBytes.toLocaleString("en-US")} bytes</span>
            </div>
            <div className="payload-bar">
              <span />
              <span />
            </div>
            <div className="payload-legend">
              <span>
                <i className="legend-dot" />
                Public key <b className="mono font-normal">{pkBytes.toLocaleString("en-US")} B</b>
              </span>
              <span>
                <i className="legend-dot mint" />
                Signature <b className="mono font-normal">{sigBytes.toLocaleString("en-US")} B</b>
              </span>
            </div>

            {simResult ? (
              <div className="inset-panel mt-4 text-[10px] mono text-muted-foreground break-all">
                Digest: {truncateMid(simResult.pass1AuthPayloadHex, 16, 12)} · Nonce #
                {simResult.nonce}
              </div>
            ) : null}

            <div className="fee-row">
              <span>Simulated min resource fee</span>
              <strong className="mono">
                {feeXlm !== null && feeStroops !== null
                  ? `${feeXlm} XLM (${Number(feeStroops).toLocaleString("en-US")} stroops)`
                  : "—"}
              </strong>
            </div>

            <div className="fee-row">
              <span>Authorization contract</span>
              {pqContractId ? (
                <a
                  href={`https://lab.stellar.org/r/testnet/contract/${pqContractId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Badge tone="violet">
                    <ShieldCheck size={10} />
                    pq_controller · {truncateMid(pqContractId, 6, 4)}
                    <ArrowUpRight size={10} />
                  </Badge>
                </a>
              ) : (
                <span className="mono text-muted-foreground">—</span>
              )}
            </div>

            <div className="fee-row">
              <span>Omnibus vault contract</span>
              {vaultContractId ? (
                <a
                  href={`https://lab.stellar.org/r/testnet/contract/${vaultContractId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Badge>
                    vault_mux · {truncateMid(vaultContractId, 6, 4)}
                    <ArrowUpRight size={10} />
                  </Badge>
                </a>
              ) : (
                <span className="mono text-muted-foreground">—</span>
              )}
            </div>

            <div className="solvency-note !mt-5 !p-3">
              <ShieldCheck size={18} />
              <div>
                <h3>Not quantum-ready. Quantum-native.</h3>
                <p>
                  Verification executes directly inside Stellar&apos;s Protocol 30 host via{" "}
                  <span className="mono">env.crypto().ml_dsa_65_verify</span>. Zero software
                  fallbacks.
                </p>
              </div>
            </div>
          </div>
        </Panel>
      </div>

      <div className="feature-row">
        <div className="feature-card">
          <ShieldCheck />
          <div>
            <h3>Native verification</h3>
            <p>CAP-87 executes FIPS 204 ML-DSA-65 verification inside the Soroban host.</p>
          </div>
        </div>
        <div className="feature-card">
          <Zap />
          <div>
            <h3>Fault-isolated batching</h3>
            <p>Up to 10 recipients settle together while failed transfers quarantine cleanly.</p>
          </div>
        </div>
        <div className="feature-card">
          <Fingerprint />
          <div>
            <h3>Replay-resistant</h3>
            <p>Strict CAP-88 millisecond deadlines and sequential batch nonces protect payouts.</p>
          </div>
        </div>
      </div>
    </>
  );
}
