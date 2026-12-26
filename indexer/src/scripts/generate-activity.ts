import { runMigrations } from "../db/migrate.js";
import { pool } from "../db/pool.js";
import { getIndexerStats } from "../db/repository.js";
import { TestnetPoller } from "../ingest/poller.js";

/**
 * Zero-mock live sync script.
 * Replaces previous fake/sample seeding: polls ONLY real Stellar Testnet events
 * and reports honest counts (including 0 MPP rows when no live MPP traffic exists).
 */
async function main() {
  await runMigrations();

  // Safety cleanup: ensure zero legacy seeded fake rows remain in the database.
  const deleted = await pool.query(
    `DELETE FROM indexed_transactions
     WHERE raw_metadata->>'source' IN ('testnet-activity-seed', 'mpp-sample-seed', 'vaultmux-seed')`
  );
  if ((deleted.rowCount ?? 0) > 0) {
    console.log(`[live-sync] removed ${deleted.rowCount} legacy seeded fake rows`);
  }

  const poller = new TestnetPoller();
  const inserted = await poller.pollOnce();
  const stats = await getIndexerStats();

  console.log(
    `[live-sync] ingested ${inserted} real Stellar Testnet events | totals: all=${stats.totalTransactions} x402=${stats.byProtocol.x402?.count ?? 0} MPP=${stats.byProtocol.MPP?.count ?? 0} VaultMux=${stats.byProtocol.VaultMux?.count ?? 0}`
  );
  await pool.end();
}

main().catch((err) => {
  console.error("[live-sync] failed:", err);
  process.exit(1);
});
