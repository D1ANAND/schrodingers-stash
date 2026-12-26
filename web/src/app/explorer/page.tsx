"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Database,
  Layers,
  Loader2,
  Pause,
  Play,
  Radio,
  Search,
  ShieldCheck,
  Unplug,
  Zap,
} from "lucide-react";
import {
  INDEXER_URL,
  INDEXER_WS_URL,
  type IndexedTransaction,
  type IndexerStats,
  truncateMid,
} from "@/lib/api";
import {
  Badge,
  CopyButton,
  DEFAULT_VAULT_CONTRACT_ID,
  Dot,
  Drawer,
  PageHeading,
  Panel,
  PanelHeading,
  ReceiptLinks,
} from "@/components/console/ui";

export default function ExplorerPage() {
  const [txs, setTxs] = useState<IndexedTransaction[]>([]);
  const [stats, setStats] = useState<IndexerStats | null>(null);
  const [x402Breakdown, setX402Breakdown] = useState<{ verified: number; heuristic: number }>({
    verified: 0,
    heuristic: 0,
  });
  const [facilitators, setFacilitators] = useState<
    Array<{ address: string; label: string; protocol: string; source: string }>
  >([]);
  const [protocol, setProtocol] = useState<string>("");
  const [asset, setAsset] = useState<string>("");
  const [confidence, setConfidence] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [wsConnected, setWsConnected] = useState(false);
  const [live, setLive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<IndexedTransaction | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (protocol) params.set("protocol", protocol);
    if (asset) params.set("asset", asset);
    if (confidence) params.set("confidence", confidence);

    try {
      const [txRes, statsRes, facRes, x402VerRes, x402HeuRes] = await Promise.all([
        fetch(`${INDEXER_URL}/v1/transactions?${params.toString()}`),
        fetch(`${INDEXER_URL}/v1/stats`),
        fetch(`${INDEXER_URL}/v1/facilitators`),
        fetch(`${INDEXER_URL}/v1/transactions?protocol=x402&confidence=verified&limit=1`),
        fetch(`${INDEXER_URL}/v1/transactions?protocol=x402&confidence=heuristic&limit=1`),
      ]);

      const failures: string[] = [];
      if (!txRes.ok) failures.push(`/v1/transactions (${txRes.status})`);
      if (!statsRes.ok) failures.push(`/v1/stats (${statsRes.status})`);
      if (!facRes.ok) failures.push(`/v1/facilitators (${facRes.status})`);
      if (!x402VerRes.ok || !x402HeuRes.ok) {
        failures.push(`x402 breakdown (${x402VerRes.status}/${x402HeuRes.status})`);
      }

      if (txRes.ok) {
        const data = await txRes.json();
        setTxs(data.items || []);
      }
      if (statsRes.ok) {
        setStats(await statsRes.json());
      }
      if (facRes.ok) {
        const facData = await facRes.json();
        setFacilitators(facData.facilitators || []);
      }
      if (x402VerRes.ok && x402HeuRes.ok) {
        const [verData, heuData] = await Promise.all([x402VerRes.json(), x402HeuRes.json()]);
        setX402Breakdown({
          verified: Number(verData.total ?? 0),
          heuristic: Number(heuData.total ?? 0),
        });
      }

      if (failures.length > 0) {
        setError(
          `Indexer returned errors for: ${failures.join(", ")}. If hosted on Render Free Tier, wait ~30s for cold start and refresh.`
        );
      }
    } catch (err) {
      setError(
        `Unable to reach indexer (${(err as Error).message}). If hosted on Render Free Tier, the service may still be waking up.`
      );
    } finally {
      setLoading(false);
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
        if (!liveRef.current) return;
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

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return txs;
    return txs.filter(
      (tx) =>
        tx.tx_hash.toLowerCase().includes(q) ||
        (tx.sub_id || "").toLowerCase().includes(q) ||
        (tx.asset_symbol || "").toLowerCase().includes(q)
    );
  }, [txs, query]);

  const vaultCount = stats?.byProtocol?.VaultMux?.count ?? 0;
  const x402Count = stats?.byProtocol?.x402?.count ?? 0;
  const mppCount = stats?.byProtocol?.MPP?.count ?? 0;

  return (
    <>
      <PageHeading
        eyebrow="CHAIN-WIDE PAYMENT INTELLIGENCE"
        title="Chain-Wide x402 /"
        accent="MPP Explorer"
        description="Live Stellar Testnet index of x402, MPP, and VaultMux transactions across Protocol 30 ledgers."
      >
        <Badge tone={wsConnected ? "mint" : "muted"}>
          <Dot /> {wsConnected ? "WebSocket Live" : "Polling Mode"}
        </Badge>
      </PageHeading>

      {error ? (
        <div role="alert" className="wallet-banner flex items-start gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{error}</div>
            <button
              type="button"
              className="underline font-semibold text-[10px]"
              onClick={() => void loadData()}
            >
              Retry indexer sync
            </button>
          </div>
        </div>
      ) : null}

      {loading && !stats ? (
        <div className="inset-panel mb-5 flex items-center gap-2 text-[11px] mono text-muted-foreground">
          <Loader2 size={14} className="spinner" />
          Loading live indexed transactions from Stellar Testnet…
        </div>
      ) : null}

      <div className="stats-grid">
        <Panel className="stat-card">
          <div className="stat-top">
            Total Indexed Events
            <Database />
          </div>
          <div className="stat-value">{stats?.totalTransactions ?? 0}</div>
          <div className="stat-foot">
            <Dot />
            {stats?.latestLedger
              ? `Latest ledger #${stats.latestLedger.toLocaleString("en-US")}`
              : "Awaiting ledger sync"}
          </div>
        </Panel>

        <Panel className="stat-card">
          <div className="stat-top">
            Verified VaultMux
            <ShieldCheck />
          </div>
          <div className="stat-value">
            {vaultCount}
            <span className="text-primary text-xs ml-2">✓</span>
          </div>
          <div className="stat-foot">
            <Dot />
            {stats?.mldsaVerifiedCount ?? 0} ML-DSA-65 verified
          </div>
        </Panel>

        <Panel className="stat-card">
          <div className="stat-top">
            x402 Traffic
            <Zap />
          </div>
          <div className="stat-value">{x402Count}</div>
          <div className="stat-foot">
            <Dot />
            {x402Breakdown.verified} verified · {x402Breakdown.heuristic} heuristic
          </div>
        </Panel>

        <Panel className="stat-card">
          <div className="stat-top">
            MPP Traffic
            <Activity />
          </div>
          <div className="stat-value">{mppCount}</div>
          <div className="stat-foot">
            {mppCount === 0 ? <Badge>Awaiting traffic</Badge> : <Dot />}
            {mppCount === 0
              ? "No live MPP traffic on Testnet yet"
              : "Live MPP transactions indexed"}
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeading
          icon={<Radio />}
          title="Agent payment feed"
          detail={`Total indexed volume: ${stats ? Number(stats.totalVolumeDecimal).toFixed(2) : "0.00"}`}
        >
          <button
            type="button"
            className="button secondary small"
            onClick={() => setLive((prev) => !prev)}
            aria-label={live ? "Pause live feed" : "Resume live feed"}
          >
            {live ? (
              <>
                <Dot />
                WS Live
                <Pause size={11} />
              </>
            ) : (
              <>
                <Play size={11} />
                Paused
              </>
            )}
          </button>
        </PanelHeading>

        <div className="feed-controls">
          <div className="flex flex-wrap items-center gap-3">
            <div className="filter-pills" role="group" aria-label="Filter by protocol">
              {[
                { value: "", label: "All" },
                { value: "VaultMux", label: "VaultMux" },
                { value: "x402", label: "x402" },
                { value: "MPP", label: "MPP" },
              ].map((item) => (
                <button
                  type="button"
                  key={item.label}
                  className={protocol === item.value ? "selected" : ""}
                  aria-pressed={protocol === item.value}
                  onClick={() => setProtocol(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by asset"
              value={asset}
              onChange={(e) => setAsset(e.target.value)}
              className="console-select mono"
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
              className="console-select mono"
            >
              <option value="">All Tiers</option>
              <option value="verified">verified</option>
              <option value="heuristic">heuristic</option>
            </select>
          </div>

          <label className="search-box">
            <Search />
            <input
              aria-label="Search transaction hash or sub_id"
              placeholder="Search tx hash or sub_id…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        <details className="registry" open>
          <summary>
            <Layers size={12} />
            <span>Verified x402 / VaultMux Facilitator Registry</span>
            <Badge tone="mint">{facilitators.length} Registered</Badge>
            <ChevronDown size={12} />
          </summary>
          {facilitators.length > 0 ? (
            <div className="registry-grid">
              {facilitators.map((f) => (
                <div key={f.address} className="inset-panel space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-foreground flex items-center gap-1.5">
                      <CheckCircle2 size={12} className="text-primary shrink-0" />
                      {f.label}
                    </span>
                    <Badge tone={f.protocol === "VaultMux" ? "violet" : "mint"}>{f.protocol}</Badge>
                  </div>
                  <div className="mono text-[10px] text-violet break-all">{f.address}</div>
                  <div className="mono text-[9px] text-muted-foreground">source: {f.source}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="helper">
              {error ? "Facilitator registry unavailable." : "Loading registered facilitators from indexer…"}
            </p>
          )}
        </details>

        {filteredRows.length > 0 ? (
          <div className="table-scroll">
            <table className="console-table">
              <thead>
                <tr>
                  <th>Protocol</th>
                  <th>Confidence</th>
                  <th>Auth</th>
                  <th>Amount / Asset</th>
                  <th>sub_id</th>
                  <th>Ledger</th>
                  <th>Transaction</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((tx) => (
                  <tr
                    key={`${tx.tx_hash}-${tx.event_index}`}
                    onClick={() => setDetail(tx)}
                    className="cursor-pointer"
                  >
                    <td>
                      <Badge
                        tone={
                          tx.protocol === "VaultMux"
                            ? "violet"
                            : tx.protocol === "x402"
                              ? "mint"
                              : "pearl"
                        }
                      >
                        {tx.protocol === "VaultMux" ? <Layers size={10} /> : <Zap size={10} />}{" "}
                        {tx.protocol}
                      </Badge>
                    </td>
                    <td>
                      <span
                        className={tx.confidence === "verified" ? "text-primary" : "text-pearl"}
                      >
                        {tx.confidence === "verified" ? "✓" : "◈"} {tx.confidence}
                      </span>
                    </td>
                    <td>
                      {tx.mldsa_verified ? (
                        <Badge tone="mint">
                          <ShieldCheck size={10} />
                          ML-DSA-65
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">Ed25519</span>
                      )}
                    </td>
                    <td className="mono">
                      {tx.amount_decimal}{" "}
                      <span className="text-muted-foreground text-[9px]">{tx.asset_symbol}</span>
                    </td>
                    <td className="mono text-muted-foreground">
                      {tx.sub_id ? `#${tx.sub_id}` : "—"}
                    </td>
                    <td className="mono text-muted-foreground">
                      {tx.ledger_sequence.toLocaleString("en-US")}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="mono text-violet flex gap-1.5 items-center bg-transparent border-0 p-0"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setDetail(tx);
                        }}
                      >
                        {truncateMid(tx.tx_hash, 8, 6)}
                        <ArrowUpRight size={11} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <Unplug size={30} />
            <h3>
              {protocol === "MPP"
                ? "0 MPP transactions — No live MPP traffic detected on Stellar Testnet yet."
                : loading
                  ? "Loading indexed transactions…"
                  : "No indexed transactions match these filters."}
            </h3>
            <p>
              {protocol === "MPP"
                ? "The indexer listener is active and ready to classify live MPP traffic automatically."
                : "Try another transaction hash, sub_id, asset, or protocol filter."}
            </p>
          </div>
        )}

        <div className="table-bottom">
          <span>
            Showing {filteredRows.length} of {stats?.totalTransactions ?? filteredRows.length}{" "}
            indexed events
          </span>
          <span className="flex items-center gap-2">
            {live ? (
              <>
                <Dot />
                Listening for new ledgers
              </>
            ) : (
              "Feed paused"
            )}
          </span>
        </div>
      </Panel>

      <p className="under-note">
        Verified means direct on-chain evidence or registered signer match. Heuristic reflects
        behavioral facilitator patterns.
      </p>

      <Drawer
        open={detail !== null}
        title="Payment details"
        description="On-chain protocol evidence and decoded settlement metadata."
        onClose={() => setDetail(null)}
      >
        {detail ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Badge tone={detail.protocol === "VaultMux" ? "violet" : "mint"}>
                {detail.protocol}
              </Badge>
              <Badge tone={detail.confidence === "verified" ? "mint" : "pearl"}>
                {detail.confidence}
              </Badge>
              {detail.mldsa_verified ? (
                <Badge tone="mint">
                  <ShieldCheck size={10} /> ML-DSA-65
                </Badge>
              ) : null}
            </div>

            <dl className="detail-fields">
              <div>
                <dt>Transaction hash</dt>
                <dd className="flex items-start justify-between gap-2">
                  <span>{detail.tx_hash}</span>
                  <CopyButton value={detail.tx_hash} label="Copy transaction hash" />
                </dd>
              </div>
              <div>
                <dt>Event type</dt>
                <dd>{detail.event_type}</dd>
              </div>
              <div>
                <dt>Amount</dt>
                <dd>
                  {detail.amount_decimal} {detail.asset_symbol}
                </dd>
              </div>
              <div>
                <dt>Sub-account (sub_id)</dt>
                <dd>{detail.sub_id ? `#${detail.sub_id}` : "—"}</dd>
              </div>
              <div>
                <dt>Ledger sequence</dt>
                <dd>{detail.ledger_sequence.toLocaleString("en-US")}</dd>
              </div>
              <div>
                <dt>Closed at</dt>
                <dd>{detail.ledger_closed_at}</dd>
              </div>
              <div>
                <dt>Fee payer</dt>
                <dd>{detail.fee_payer || "—"}</dd>
              </div>
              {detail.from_address ? (
                <div>
                  <dt>From</dt>
                  <dd>{detail.from_address}</dd>
                </div>
              ) : null}
              {detail.to_muxed_address ? (
                <div>
                  <dt>To muxed (W...)</dt>
                  <dd>{detail.to_muxed_address}</dd>
                </div>
              ) : null}
              {detail.batch_id ? (
                <div>
                  <dt>Batch ID</dt>
                  <dd>{detail.batch_id}</dd>
                </div>
              ) : null}
            </dl>

            <ReceiptLinks
              txHash={detail.tx_hash}
              contractId={DEFAULT_VAULT_CONTRACT_ID}
              lab
            />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
