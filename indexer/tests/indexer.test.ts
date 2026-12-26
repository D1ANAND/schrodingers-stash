import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import request from "supertest";
import WebSocket from "ws";
import { Address, Keypair, StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import { pool } from "../src/db/pool.js";
import { runMigrations } from "../src/db/migrate.js";
import { upsertTransaction } from "../src/db/repository.js";
import { decodeAndClassifyEvent, type ClassifierContext } from "../src/decoder/classifier.js";
import { createApp } from "../src/app.js";
import { liveEvents } from "../src/ingest/poller.js";
import type { IndexedTransaction } from "../src/types.js";

function encodeMuxedContractId(contractId: string, subId: string): string {
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  new DataView(raw.buffer).setBigUint64(32, BigInt(subId), false);
  return StrKey.encodeMuxedContract(raw);
}

const TEST_VAULT_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 0x11));
const TEST_EURC_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 0x22));
const TEST_USDT0_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 0x33));
const TEST_FACILITATOR = Keypair.random().publicKey();
const TEST_SENDER = Keypair.random().publicKey();

const ctx: ClassifierContext = {
  vaultContractId: TEST_VAULT_CONTRACT,
  assets: [
    { symbol: "EURC", contractId: TEST_EURC_CONTRACT, decimals: 7 },
    { symbol: "USDT0", contractId: TEST_USDT0_CONTRACT, decimals: 7 },
  ],
  facilitators: [
    { address: TEST_FACILITATOR, label: "Test x402 Facilitator", protocol: "x402" },
  ],
};

describe("VaultMux Chain-Wide Indexer", () => {
  let server: http.Server;
  let baseUrl: string;
  let wsUrl: string;

  const TEST_HASHES = [
    "aa".repeat(32),
    "bb".repeat(32),
    "cc".repeat(32),
    "dd".repeat(32),
    "11".repeat(32),
    "22".repeat(32),
  ];

  beforeAll(async () => {
    await runMigrations();
    await pool.query("DELETE FROM indexed_transactions WHERE tx_hash = ANY($1::text[])", [
      TEST_HASHES,
    ]);

    const app = createApp();
    server = http.createServer(app);
    const { WebSocketServer } = await import("ws");
    const wss = new WebSocketServer({ server, path: "/ws" });
    liveEvents.on("tx", (tx: IndexedTransaction) => {
      const payload = JSON.stringify({ type: "tx", data: tx });
      for (const client of wss.clients) {
        if (client.readyState === client.OPEN) client.send(payload);
      }
    });

    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterAll(async () => {
    await pool.query("DELETE FROM indexed_transactions WHERE tx_hash = ANY($1::text[])", [
      TEST_HASHES,
    ]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  });

  it("test_decode_muxed_and_classify", () => {
    // 1. SAC transfer with to_muxed_id + known x402 facilitator fee-payer -> verified x402
    const sacTransfer = decodeAndClassifyEvent(
      {
        txHash: "aa".repeat(32),
        eventIndex: 0,
        ledgerSequence: 6441700,
        ledgerClosedAt: new Date().toISOString(),
        contractId: TEST_EURC_CONTRACT,
        topic: [
          nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
          Address.fromString(TEST_SENDER).toScVal().toXDR("base64"),
          Address.fromString(TEST_VAULT_CONTRACT).toScVal().toXDR("base64"),
        ],
        value: nativeToScVal(
          {
            amount: 15_0000000n,
            to_muxed_id: 1001n,
          },
          { type: { amount: ["symbol", "i128"], to_muxed_id: ["symbol", "u64"] } }
        ).toXDR("base64"),
        feePayer: TEST_FACILITATOR,
      },
      ctx
    );

    expect(sacTransfer).not.toBeNull();
    expect(sacTransfer!.protocol).toBe("x402");
    expect(sacTransfer!.confidence).toBe("verified");
    expect(sacTransfer!.asset_symbol).toBe("EURC");
    expect(sacTransfer!.sub_id).toBe("1001");
    expect(sacTransfer!.to_muxed_address?.startsWith("W")).toBe(true);
    expect(StrKey.isValidMuxedContract(sacTransfer!.to_muxed_address!)).toBe(true);

    // 2. MPP transfer identified by memo marker
    const mppTransfer = decodeAndClassifyEvent(
      {
        txHash: "bb".repeat(32),
        eventIndex: 0,
        ledgerSequence: 6441701,
        ledgerClosedAt: new Date().toISOString(),
        contractId: TEST_USDT0_CONTRACT,
        topic: [
          nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
          Address.fromString(TEST_SENDER).toScVal().toXDR("base64"),
          Address.fromString(TEST_VAULT_CONTRACT).toScVal().toXDR("base64"),
        ],
        value: nativeToScVal(25_0000000n, { type: "i128" }).toXDR("base64"),
        memoText: "MPP-payment-v1",
      },
      ctx
    );
    expect(mppTransfer).not.toBeNull();
    expect(mppTransfer!.protocol).toBe("MPP");
    expect(mppTransfer!.confidence).toBe("verified");
    expect(mppTransfer!.asset_symbol).toBe("USDT0");

    // 3. VaultMux vault_deposit event
    const vaultDeposit = decodeAndClassifyEvent(
      {
        txHash: "cc".repeat(32),
        eventIndex: 1,
        ledgerSequence: 6441702,
        ledgerClosedAt: new Date().toISOString(),
        contractId: TEST_VAULT_CONTRACT,
        topic: [
          nativeToScVal("vault_deposit", { type: "symbol" }).toXDR("base64"),
          Address.fromString(TEST_EURC_CONTRACT).toScVal().toXDR("base64"),
          nativeToScVal(1001n, { type: "u64" }).toXDR("base64"),
        ],
        value: nativeToScVal({
          from: Address.fromString(TEST_SENDER).toScVal(),
          amount: 100_0000000n,
        }).toXDR("base64"),
      },
      ctx
    );
    expect(vaultDeposit).not.toBeNull();
    expect(vaultDeposit!.protocol).toBe("VaultMux");
    expect(vaultDeposit!.confidence).toBe("verified");
    expect(vaultDeposit!.sub_id).toBe("1001");
    expect(vaultDeposit!.amount_decimal).toBe("100.0000000");

    // 4. Heuristic muxed transfer without known facilitator
    const heuristicTransfer = decodeAndClassifyEvent(
      {
        txHash: "dd".repeat(32),
        eventIndex: 0,
        ledgerSequence: 6441703,
        ledgerClosedAt: new Date().toISOString(),
        contractId: TEST_EURC_CONTRACT,
        topic: [
          nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
          Address.fromString(TEST_SENDER).toScVal().toXDR("base64"),
          Address.fromString(TEST_VAULT_CONTRACT).toScVal().toXDR("base64"),
        ],
        value: nativeToScVal({
          amount: 5_0000000n,
          to_muxed_id: 2025n,
        }).toXDR("base64"),
      },
      ctx
    );
    expect(heuristicTransfer).not.toBeNull();
    expect(heuristicTransfer!.confidence).toBe("heuristic");
    expect(heuristicTransfer!.sub_id).toBe("2025");
  });

  it("test_duplicate_ledger_ingestion", async () => {
    const tx: IndexedTransaction = {
      tx_hash: "11".repeat(32),
      event_index: 0,
      ledger_sequence: 6441710,
      ledger_closed_at: new Date().toISOString(),
      protocol: "x402",
      confidence: "verified",
      event_type: "transfer",
      asset_symbol: "EURC",
      asset_contract: TEST_EURC_CONTRACT,
      amount_raw: "150000000",
      amount_decimal: "15.0000000",
      from_address: TEST_SENDER,
      to_address: TEST_VAULT_CONTRACT,
      to_muxed_address: encodeMuxedContractId(TEST_VAULT_CONTRACT, "1001"),
      sub_id: "1001",
      fee_payer: TEST_FACILITATOR,
      batch_id: null,
      mldsa_verified: false,
      raw_metadata: { test: true },
    };

    const first = await upsertTransaction(tx);
    const second = await upsertTransaction(tx);

    expect(first).toBe(true);
    expect(second).toBe(false);

    const statsRes = await request(baseUrl).get("/v1/stats").expect(200);
    expect(statsRes.body.totalTransactions).toBeGreaterThanOrEqual(1);
    const rowCheck = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM indexed_transactions WHERE tx_hash = $1",
      ["11".repeat(32)]
    );
    expect(rowCheck.rows[0].cnt).toBe(1);
  });

  it("test_indexer_api_and_ws", async () => {
    // Verify REST filters
    const txRes = await request(baseUrl)
      .get("/v1/transactions?protocol=x402&asset=EURC")
      .expect(200);
    expect(txRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(txRes.body.items[0].protocol).toBe("x402");
    expect(txRes.body.items[0].asset_symbol).toBe("EURC");

    const statsRes = await request(baseUrl).get("/v1/stats").expect(200);
    expect(statsRes.body.byProtocol.x402.count).toBeGreaterThanOrEqual(1);

    const agentRes = await request(baseUrl).get("/v1/agents/1001").expect(200);
    expect(agentRes.body.subId).toBe("1001");
    expect(agentRes.body.txCount).toBeGreaterThanOrEqual(1);

    // Verify WebSocket live delivery within 2 seconds of ingestion
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    const receivedPromise = new Promise<IndexedTransaction>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS delivery timed out (>2s)")), 2000);
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString());
        if (msg.type === "tx" && msg.data?.tx_hash === "22".repeat(32)) {
          clearTimeout(timer);
          resolve(msg.data);
        }
      });
    });

    await request(baseUrl)
      .post("/v1/ingest")
      .send({
        tx_hash: "22".repeat(32),
        event_index: 0,
        ledger_sequence: 6441711,
        protocol: "VaultMux",
        confidence: "verified",
        event_type: "vault_payout",
        asset_symbol: "USDT0",
        asset_contract: TEST_USDT0_CONTRACT,
        amount_raw: "50000000",
        amount_decimal: "5.0000000",
        from_address: TEST_VAULT_CONTRACT,
        to_address: TEST_SENDER,
        sub_id: "1001",
        mldsa_verified: true,
      })
      .expect(201);

    const delivered = await receivedPromise;
    expect(delivered.tx_hash).toBe("22".repeat(32));
    expect(delivered.mldsa_verified).toBe(true);
    ws.close();
  });
});
