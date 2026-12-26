import path from "node:path";
import { pathToFileURL } from "node:url";

const rootDir = path.resolve(process.cwd());
const indexerDir = path.join(rootDir, "indexer");

const { rpc } = await import(
  pathToFileURL(path.join(indexerDir, "node_modules", "@stellar", "stellar-sdk", "lib", "esm", "index.js")).href
);
const { pool } = await import(pathToFileURL(path.join(indexerDir, "dist", "db", "pool.js")).href);
const { inspectTransactionEnvelope, classifyEvent } = await import(
  pathToFileURL(path.join(indexerDir, "dist", "decoder", "classifier.js")).href
);
const { buildClassifierContext } = await import(
  pathToFileURL(path.join(indexerDir, "dist", "ingest", "poller.js")).href
);

const ctx = await buildClassifierContext();
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const rows = (
  await pool.query(
    "SELECT id, tx_hash, event_type, asset_contract, sub_id, protocol, confidence FROM indexed_transactions ORDER BY ledger_sequence DESC"
  )
).rows;

const cache = new Map();
let ozMatches = 0;
let verifiedX402 = 0;

for (const r of rows) {
  let meta = cache.get(r.tx_hash);
  if (!meta) {
    const info = await server.getTransaction(r.tx_hash);
    if (info.status !== "SUCCESS" || !info.envelopeXdr) continue;
    meta = inspectTransactionEnvelope(info.envelopeXdr.toXDR("base64"));
    cache.set(r.tx_hash, meta);
  }
  const cls = classifyEvent({
    eventType: r.event_type,
    contractId: r.asset_contract,
    feePayer: meta.feePayer,
    memoText: meta.memoText,
    hasMuxedId: Boolean(r.sub_id),
    opFunctionName: meta.opFunctionName,
    ctx,
  });

  if (meta.feePayer === "GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN") {
    ozMatches++;
  }
  if (cls.protocol === "x402" && cls.confidence === "verified") {
    verifiedX402++;
  }

  await pool.query(
    "UPDATE indexed_transactions SET fee_payer = $1, protocol = $2, confidence = $3 WHERE id = $4",
    [meta.feePayer, cls.protocol, cls.confidence, r.id]
  );
  console.log(
    `${r.tx_hash.slice(0, 12)} ${r.event_type.padEnd(14)} feePayer=${meta.feePayer} => ${cls.protocol} (${cls.confidence})`
  );
}

console.log(
  `[reclassify] total=${rows.length} verified_x402=${verifiedX402} oz_channels_matches=${ozMatches}`
);
await pool.end();
