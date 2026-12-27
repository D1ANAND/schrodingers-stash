import { EventEmitter } from "node:events";
import { rpc } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import {
  decodeAndClassifyEvent,
  inspectTransactionEnvelope,
  type ClassifierContext,
} from "../decoder/classifier.js";
import { getCursor, pruneIndexedTransactions, saveCursor, upsertTransaction } from "../db/repository.js";
import { pool } from "../db/pool.js";
import type { FacilitatorRegistryEntry, IndexedTransaction } from "../types.js";

export const liveEvents = new EventEmitter();
liveEvents.setMaxListeners(100);

export async function buildClassifierContext(): Promise<ClassifierContext> {
  const res = await pool.query(`SELECT address, label, protocol FROM known_facilitators`);
  const facilitators = res.rows as FacilitatorRegistryEntry[];
  const assets = Object.values(config.assets)
    .filter((a) => Boolean(a.contractId))
    .map((a) => ({ symbol: a.symbol, contractId: a.contractId, decimals: a.decimals }));

  return {
    vaultContractId: config.vaultContractId || undefined,
    assets,
    facilitators,
  };
}

export async function ingestTransaction(tx: IndexedTransaction): Promise<boolean> {
  const inserted = await upsertTransaction(tx);
  if (inserted) {
    liveEvents.emit("tx", tx);
  }
  return inserted;
}

export class TestnetPoller {
  private server: rpc.Server;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastPrunedAt = 0;

  constructor() {
    this.server = new rpc.Server(config.rpcUrl);
  }

  start(): void {
    if (this.timer) return;
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.pollOnce();
      } catch (err) {
        console.warn("[indexer:poller] poll warning:", (err as Error).message);
      } finally {
        this.running = false;
      }
    };
    void tick();
    this.timer = setInterval(() => void tick(), config.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async pollOnce(): Promise<number> {
    const latest = await this.server.getLatestLedger();
    const cursor = await getCursor("soroban-testnet-events");
    const startLedger =
      cursor.lastLedger > 0
        ? Math.max(cursor.lastLedger, latest.sequence - 200)
        : Math.max(1, latest.sequence - 20);

    const ctx = await buildClassifierContext();
    const assetContractIds = [
      config.assets.USDC.contractId,
      config.assets.EURC.contractId,
      config.assets.USDT0.contractId,
    ].filter(Boolean);

    // Query vault_mux separately so high-volume Testnet USDC traffic never starves VaultMux events.
    const eventBatches: rpc.Api.EventResponse[] = [];
    let lastCursor: string | null = null;

    if (config.vaultContractId) {
      const vaultResp = await this.server.getEvents({
        startLedger,
        filters: [{ type: "contract", contractIds: [config.vaultContractId] }],
        limit: 100,
      });
      eventBatches.push(...vaultResp.events);
      if (vaultResp.cursor) lastCursor = vaultResp.cursor;
    }

    if (assetContractIds.length > 0) {
      const assetResp = await this.server.getEvents({
        startLedger,
        filters: [{ type: "contract", contractIds: assetContractIds }],
        limit: 50,
      });
      eventBatches.push(...assetResp.events);
      if (!lastCursor && assetResp.cursor) lastCursor = assetResp.cursor;
    }

    // Small per-poll cache so multiple events from the same tx only fetch envelope once.
    const txMetaCache = new Map<
      string,
      {
        feePayer: string | null;
        opFunctionName: string | null;
        hasMuxedContractCall: boolean;
        memoText: string | null;
      }
    >();

    let insertedCount = 0;
    for (const ev of eventBatches) {
      let txMeta = txMetaCache.get(ev.txHash);
      if (!txMeta) {
        txMeta = {
          feePayer: null,
          opFunctionName: null,
          hasMuxedContractCall: false,
          memoText: null,
        };
        try {
          const txInfo = await this.server.getTransaction(ev.txHash);
          if (txInfo.status === "SUCCESS" && txInfo.envelopeXdr) {
            txMeta = inspectTransactionEnvelope(txInfo.envelopeXdr.toXDR("base64"));
          }
        } catch {
          // Leave default metadata if tx lookup fails
        }
        txMetaCache.set(ev.txHash, txMeta);
      }

      const eventIdx = Number(ev.id.split("-")[1] ?? 0);
      const decoded = decodeAndClassifyEvent(
        {
          txHash: ev.txHash,
          eventIndex: Number.isFinite(eventIdx) ? eventIdx : 0,
          ledgerSequence: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt,
          contractId: ev.contractId ? ev.contractId.contractId() : "",
          topic: ev.topic.map((t) => t.toXDR("base64")),
          value: ev.value.toXDR("base64"),
          feePayer: txMeta.feePayer,
          memoText: txMeta.memoText,
          opFunctionName: txMeta.opFunctionName,
          hasMuxedContractCall: txMeta.hasMuxedContractCall,
        },
        ctx
      );
      if (decoded) {
        // Optional free-tier filter: skip noisy heuristic transfers when INDEXER_VERIFIED_ONLY=true.
        if (config.verifiedOnly && decoded.confidence === "heuristic") {
          continue;
        }
        const inserted = await ingestTransaction(decoded);
        if (inserted) insertedCount++;
      }
    }

    await saveCursor("soroban-testnet-events", latest.sequence, lastCursor);

    // Periodically prune old heuristic/overflow rows to stay strictly under free-tier limits.
    if (Date.now() - this.lastPrunedAt >= config.pruneIntervalMs) {
      this.lastPrunedAt = Date.now();
      const deleted = await pruneIndexedTransactions({
        maxRows: config.maxRows,
        retentionDays: config.retentionDays,
      });
      if (deleted > 0) {
        console.log(
          `[indexer:poller] pruned ${deleted} old/overflow row(s) (cap=${config.maxRows}, heuristic_retention=${config.retentionDays}d)`
        );
      }
    }
    return insertedCount;
  }
}
