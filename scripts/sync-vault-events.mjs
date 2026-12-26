import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const rootDir = path.resolve(process.cwd());
const indexerDir = path.join(rootDir, "indexer");
const require = createRequire(path.join(indexerDir, "package.json"));

const { pool } = await import(pathToFileURL(path.join(indexerDir, "dist", "db", "pool.js")).href);
const { getIndexerStats } = await import(
  pathToFileURL(path.join(indexerDir, "dist", "db", "repository.js")).href
);
const { TestnetPoller } = await import(
  pathToFileURL(path.join(indexerDir, "dist", "ingest", "poller.js")).href
);

const startLedger = Number(process.argv[2] || 6456200);
await pool.query(
  `INSERT INTO indexer_state (cursor_key, last_ledger, updated_at)
   VALUES ('soroban-testnet-events', $1, NOW())
   ON CONFLICT (cursor_key) DO UPDATE SET last_ledger = $1, updated_at = NOW()`,
  [startLedger]
);

const poller = new TestnetPoller();
const inserted = await poller.pollOnce();
const stats = await getIndexerStats();
const rows = await pool.query(
  `SELECT protocol, event_type, asset_symbol, amount_decimal::text, sub_id, mldsa_verified, ledger_sequence::int, tx_hash
   FROM indexed_transactions
   ORDER BY ledger_sequence DESC, event_index ASC
   LIMIT 15`
);

console.log(`[sync-vault-events] ingested=${inserted} from ledger>=${startLedger}`);
console.log("[sync-vault-events] stats:", JSON.stringify(stats));
console.log("[sync-vault-events] rows:", JSON.stringify(rows.rows, null, 2));
await pool.end();
void require;
