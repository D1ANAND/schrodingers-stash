import express, { type Request, type Response } from "express";
import cors from "cors";
import { checkDbHealth, pool } from "./db/pool.js";
import { getAgentActivity, getIndexerStats, queryTransactions } from "./db/repository.js";
import { ingestTransaction, liveEvents } from "./ingest/poller.js";
import type { ConfidenceTier, IndexedTransaction, ProtocolType } from "./types.js";

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", async (_req: Request, res: Response) => {
    try {
      const dbOk = await checkDbHealth();
      res.json({ status: dbOk ? "ok" : "degraded", db: dbOk, service: "vaultmux-indexer" });
    } catch (err) {
      res.status(503).json({ status: "error", db: false, error: (err as Error).message });
    }
  });

  app.get("/v1/transactions", async (req: Request, res: Response) => {
    try {
      const protocol = req.query.protocol as ProtocolType | undefined;
      const asset = req.query.asset as string | undefined;
      const confidence = req.query.confidence as ConfidenceTier | undefined;
      const subId = req.query.subId as string | undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const offset = req.query.offset ? Number(req.query.offset) : 0;

      const result = await queryTransactions({
        protocol: protocol && ["x402", "MPP", "VaultMux"].includes(protocol) ? protocol : undefined,
        asset,
        confidence: confidence && ["verified", "heuristic"].includes(confidence) ? confidence : undefined,
        subId,
        limit,
        offset,
      });

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/v1/stats", async (_req: Request, res: Response) => {
    try {
      const stats = await getIndexerStats();
      res.json(stats);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/v1/facilitators", async (_req: Request, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT address, label, protocol, source FROM known_facilitators ORDER BY protocol, label`
      );
      res.json({ facilitators: result.rows });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/v1/agents/:subId", async (req: Request, res: Response) => {
    try {
      const subId = req.params.subId;
      if (!/^\d+$/.test(subId)) {
        res.status(400).json({ error: "subId must be an unsigned integer" });
        return;
      }
      const data = await getAgentActivity(subId);
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Internal ingestion webhook used by the gateway/activity generator for immediate WS/SSE fan-out.
  app.post("/v1/ingest", async (req: Request, res: Response) => {
    try {
      const payload = req.body as IndexedTransaction;
      if (!payload?.tx_hash || !payload?.protocol) {
        res.status(400).json({ error: "tx_hash and protocol are required" });
        return;
      }
      const inserted = await ingestTransaction({
        ...payload,
        event_index: payload.event_index ?? 0,
        ledger_sequence: payload.ledger_sequence ?? 0,
        ledger_closed_at: payload.ledger_closed_at ?? new Date().toISOString(),
        confidence: payload.confidence ?? "verified",
        event_type: payload.event_type ?? "transfer",
        asset_symbol: payload.asset_symbol ?? "USDC",
        asset_contract: payload.asset_contract ?? "",
        amount_raw: String(payload.amount_raw ?? "0"),
        amount_decimal: String(payload.amount_decimal ?? "0.0000000"),
        from_address: payload.from_address ?? null,
        to_address: payload.to_address ?? null,
        to_muxed_address: payload.to_muxed_address ?? null,
        sub_id: payload.sub_id ?? null,
        fee_payer: payload.fee_payer ?? null,
        batch_id: payload.batch_id ?? null,
        mldsa_verified: Boolean(payload.mldsa_verified),
        raw_metadata: payload.raw_metadata ?? {},
      });
      res.status(inserted ? 201 : 200).json({ inserted, tx_hash: payload.tx_hash });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Server-Sent Events (SSE) live stream.
  app.get("/v1/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(`event: connected\ndata: ${JSON.stringify({ status: "ok" })}\n\n`);

    const onTx = (tx: IndexedTransaction) => {
      res.write(`event: tx\ndata: ${JSON.stringify(tx)}\n\n`);
    };
    liveEvents.on("tx", onTx);

    req.on("close", () => {
      liveEvents.off("tx", onTx);
    });
  });

  return app;
}
