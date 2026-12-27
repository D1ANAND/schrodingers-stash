import { pool } from "./pool.js";
import type { ConfidenceTier, IndexedTransaction, ProtocolType } from "../types.js";

export interface TransactionFilter {
  protocol?: ProtocolType;
  asset?: string;
  confidence?: ConfidenceTier;
  subId?: string;
  limit?: number;
  offset?: number;
}

/**
 * Idempotent insert keyed by (tx_hash, event_index).
 * Returns true if a new row was inserted, false if it was a duplicate.
 */
export async function upsertTransaction(tx: IndexedTransaction): Promise<boolean> {
  const result = await pool.query(
    `INSERT INTO indexed_transactions (
      tx_hash, event_index, ledger_sequence, ledger_closed_at,
      protocol, confidence, event_type, asset_symbol, asset_contract,
      amount_raw, amount_decimal, from_address, to_address,
      to_muxed_address, sub_id, fee_payer, batch_id, mldsa_verified, raw_metadata
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb
    )
    ON CONFLICT (tx_hash, event_index) DO NOTHING
    RETURNING id`,
    [
      tx.tx_hash,
      tx.event_index,
      tx.ledger_sequence,
      tx.ledger_closed_at,
      tx.protocol,
      tx.confidence,
      tx.event_type,
      tx.asset_symbol,
      tx.asset_contract,
      tx.amount_raw,
      tx.amount_decimal,
      tx.from_address,
      tx.to_address,
      tx.to_muxed_address,
      tx.sub_id,
      tx.fee_payer,
      tx.batch_id,
      tx.mldsa_verified,
      JSON.stringify(tx.raw_metadata ?? {}).replace(/\\u0000/g, ""),
    ]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function queryTransactions(filter: TransactionFilter): Promise<{
  items: IndexedTransaction[];
  total: number;
}> {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filter.protocol) {
    params.push(filter.protocol);
    clauses.push(`protocol = $${params.length}`);
  }
  if (filter.asset) {
    params.push(filter.asset.toUpperCase());
    clauses.push(`UPPER(asset_symbol) = $${params.length}`);
  }
  if (filter.confidence) {
    params.push(filter.confidence);
    clauses.push(`confidence = $${params.length}`);
  }
  if (filter.subId) {
    params.push(filter.subId);
    clauses.push(`sub_id = $${params.length}`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS total FROM indexed_transactions ${whereSql}`,
    params
  );

  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const offset = Math.max(filter.offset ?? 0, 0);
  params.push(limit, offset);

  const rowsRes = await pool.query(
    `SELECT
       id::text, tx_hash, event_index, ledger_sequence::int, ledger_closed_at,
       protocol, confidence, event_type, asset_symbol, asset_contract,
       amount_raw::text, amount_decimal::text, from_address, to_address,
       to_muxed_address, sub_id, fee_payer, batch_id, mldsa_verified, raw_metadata
     FROM indexed_transactions
     ${whereSql}
     ORDER BY ledger_sequence DESC, event_index DESC, id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return {
    items: rowsRes.rows as IndexedTransaction[],
    total: countRes.rows[0]?.total ?? 0,
  };
}

export async function getIndexerStats(): Promise<{
  totalTransactions: number;
  totalVolumeDecimal: string;
  byProtocol: Record<string, { count: number; volume: string }>;
  byAsset: Record<string, { count: number; volume: string }>;
  byConfidence: Record<string, number>;
  mldsaVerifiedCount: number;
  latestLedger: number;
}> {
  const [totals, byProtocolRows, byAssetRows, byConfidenceRows] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_txs,
        COALESCE(SUM(amount_decimal), 0)::text AS total_volume,
        COALESCE(SUM(CASE WHEN mldsa_verified THEN 1 ELSE 0 END), 0)::int AS mldsa_count,
        COALESCE(MAX(ledger_sequence), 0)::int AS latest_ledger
      FROM indexed_transactions
    `),
    pool.query(`
      SELECT protocol, COUNT(*)::int AS cnt, COALESCE(SUM(amount_decimal), 0)::text AS vol
      FROM indexed_transactions
      GROUP BY protocol
    `),
    pool.query(`
      SELECT asset_symbol, COUNT(*)::int AS cnt, COALESCE(SUM(amount_decimal), 0)::text AS vol
      FROM indexed_transactions
      WHERE asset_symbol <> 'MULTI'
      GROUP BY asset_symbol
    `),
    pool.query(`
      SELECT confidence, COUNT(*)::int AS cnt
      FROM indexed_transactions
      GROUP BY confidence
    `),
  ]);

  const byProtocol: Record<string, { count: number; volume: string }> = {};
  for (const r of byProtocolRows.rows) {
    byProtocol[r.protocol] = { count: r.cnt, volume: r.vol };
  }
  const byAsset: Record<string, { count: number; volume: string }> = {};
  for (const r of byAssetRows.rows) {
    byAsset[r.asset_symbol] = { count: r.cnt, volume: r.vol };
  }
  const byConfidence: Record<string, number> = {};
  for (const r of byConfidenceRows.rows) {
    byConfidence[r.confidence] = r.cnt;
  }

  const t = totals.rows[0];
  return {
    totalTransactions: t.total_txs,
    totalVolumeDecimal: t.total_volume,
    byProtocol,
    byAsset,
    byConfidence,
    mldsaVerifiedCount: t.mldsa_count,
    latestLedger: t.latest_ledger,
  };
}

export async function getAgentActivity(subId: string): Promise<{
  subId: string;
  txCount: number;
  balancesByAsset: Record<string, string>;
  transactions: IndexedTransaction[];
}> {
  const txRes = await queryTransactions({ subId, limit: 100 });
  const balMap: Record<string, bigint> = {};
  for (const tx of txRes.items) {
    if (tx.asset_symbol === "MULTI") continue;
    const prev = balMap[tx.asset_symbol] ?? 0n;
    const amt = BigInt(tx.amount_raw);
    if (tx.event_type === "vault_payout") {
      balMap[tx.asset_symbol] = prev - amt;
    } else if (tx.event_type === "vault_deposit" || tx.event_type === "transfer") {
      balMap[tx.asset_symbol] = prev + amt;
    }
  }
  const balancesByAsset: Record<string, string> = {};
  for (const [asset, raw] of Object.entries(balMap)) {
    const neg = raw < 0n;
    const abs = neg ? -raw : raw;
    balancesByAsset[asset] = `${neg ? "-" : ""}${abs / 10_000_000n}.${(abs % 10_000_000n)
      .toString()
      .padStart(7, "0")}`;
  }
  return {
    subId,
    txCount: txRes.total,
    balancesByAsset,
    transactions: txRes.items,
  };
}

export async function getCursor(key: string): Promise<{ lastLedger: number; lastCursor: string | null }> {
  const res = await pool.query(
    `SELECT last_ledger::int, last_cursor FROM indexer_state WHERE cursor_key = $1`,
    [key]
  );
  if (res.rowCount === 0) return { lastLedger: 0, lastCursor: null };
  return { lastLedger: res.rows[0].last_ledger, lastCursor: res.rows[0].last_cursor };
}

export async function saveCursor(key: string, lastLedger: number, lastCursor: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO indexer_state (cursor_key, last_ledger, last_cursor, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (cursor_key) DO UPDATE
     SET last_ledger = EXCLUDED.last_ledger,
         last_cursor = EXCLUDED.last_cursor,
         updated_at = NOW()`,
    [key, lastLedger, lastCursor]
  );
}

/**
 * Enforce free-tier database limits on `indexed_transactions`:
 *  1. Delete `heuristic` rows older than `retentionDays` (keeps verified VaultMux/MPP/x402 longer).
 *  2. If total rows still exceed `maxRows`, delete oldest `heuristic` rows first,
 *     then oldest rows overall until strictly at or below `maxRows`.
 */
export async function pruneIndexedTransactions(opts: {
  maxRows: number;
  retentionDays: number;
}): Promise<number> {
  let deleted = 0;

  // 1. Age-based cleanup for heuristic (noisy) transfers only.
  const aged = await pool.query(
    `DELETE FROM indexed_transactions
     WHERE confidence = 'heuristic'
       AND ledger_closed_at < NOW() - ($1::int * INTERVAL '1 day')`,
    [opts.retentionDays]
  );
  deleted += aged.rowCount ?? 0;

  // 2. Hard row cap so Supabase Free Tier (500 MB) can never be exceeded.
  const countRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM indexed_transactions`);
  let overflow = (countRes.rows[0]?.cnt ?? 0) - opts.maxRows;
  if (overflow > 0) {
    const pruneHeu = await pool.query(
      `DELETE FROM indexed_transactions
       WHERE id IN (
         SELECT id FROM indexed_transactions
         WHERE confidence = 'heuristic'
         ORDER BY ledger_sequence ASC, id ASC
         LIMIT $1
       )`,
      [overflow]
    );
    const removedHeu = pruneHeu.rowCount ?? 0;
    deleted += removedHeu;
    overflow -= removedHeu;
  }
  if (overflow > 0) {
    const pruneOldest = await pool.query(
      `DELETE FROM indexed_transactions
       WHERE id IN (
         SELECT id FROM indexed_transactions
         ORDER BY ledger_sequence ASC, id ASC
         LIMIT $1
       )`,
      [overflow]
    );
    deleted += pruneOldest.rowCount ?? 0;
  }

  return deleted;
}
