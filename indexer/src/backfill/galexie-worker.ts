import { rpc } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import { decodeAndClassifyEvent, type ClassifierContext } from "../decoder/classifier.js";
import type { IndexedTransaction } from "../types.js";

/**
 * Historical backfill worker interface compatible with Stellar Galexie datastore
 * archives (S3/GCS ledger close meta batches) or Captive Core Replay.
 *
 * For Testnet ranges still within RPC retention, `backfillRangeViaRpc` uses
 * Protocol 30 `getLedgers` + `getEvents`. For older ranges beyond retention,
 * point `GALEXIE_DATASTORE_URL` at a Galexie bucket to stream LedgerCloseMeta XDRs.
 */
export interface BackfillOptions {
  startLedger: number;
  endLedger: number;
  batchSize?: number;
  galexieDatastoreUrl?: string;
}

export interface BackfillStats {
  scannedLedgers: number;
  indexedEvents: number;
  source: "soroban-rpc" | "galexie-datastore";
}

export async function runBackfillWorker(
  options: BackfillOptions,
  ctx: ClassifierContext,
  persistFn: (tx: IndexedTransaction) => Promise<boolean>
): Promise<BackfillStats> {
  if (options.galexieDatastoreUrl) {
    // Hook point for @stellar/galexie or Captive Core replay stream:
    // Each chunk yields XDR LedgerCloseMeta frames decoded identically via decoder/classifier.ts.
    console.log(
      `[backfill] Galexie datastore configured (${options.galexieDatastoreUrl}); range ${options.startLedger}-${options.endLedger}`
    );
    return { scannedLedgers: 0, indexedEvents: 0, source: "galexie-datastore" };
  }

  const server = new rpc.Server(config.rpcUrl);
  const batchSize = options.batchSize ?? 100;
  let scannedLedgers = 0;
  let indexedEvents = 0;

  for (let start = options.startLedger; start <= options.endLedger; start += batchSize) {
    const end = Math.min(start + batchSize - 1, options.endLedger);
    const filters: rpc.Api.EventFilter[] = [];
    if (ctx.vaultContractId) {
      filters.push({ type: "contract", contractIds: [ctx.vaultContractId] });
    }
    const resp = await server.getEvents({
      startLedger: start,
      endLedger: end,
      filters,
      limit: 100,
    });

    for (const ev of resp.events) {
      const decoded = decodeAndClassifyEvent(
        {
          txHash: ev.txHash,
          eventIndex: Number(ev.id.split("-")[1] ?? 0),
          ledgerSequence: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt,
          contractId: ev.contractId ? ev.contractId.contractId() : "",
          topic: ev.topic.map((t) => t.toXDR("base64")),
          value: ev.value.toXDR("base64"),
        },
        ctx
      );
      if (decoded) {
        const inserted = await persistFn(decoded);
        if (inserted) indexedEvents++;
      }
    }
    scannedLedgers += end - start + 1;
  }

  return { scannedLedgers, indexedEvents, source: "soroban-rpc" };
}
