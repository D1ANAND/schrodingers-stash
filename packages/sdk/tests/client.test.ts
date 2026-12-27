import { describe, expect, it, vi } from "vitest";
import { SchrodingersStashClient, SchrodingersStashError, type WebSocketLike } from "../src/index.js";

function jsonResponse(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("SchrodingersStashClient", () => {
  it("handles x402 challenge, prepareX402Tx, and agent-sim payAndInfer", async () => {
    const receipt = { success: true, transaction: "abc123", asset: "USDT0" };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/ai-inference") && !new Headers(init?.headers).get("PAYMENT-SIGNATURE")) {
        return jsonResponse(
          { x402Version: 2, accepts: [{ assetCode: "USDT0", amount: "1000000" }] },
          402,
          {
            "PAYMENT-REQUIRED": Buffer.from(
              JSON.stringify({ x402Version: 2, accepts: [{ assetCode: "USDT0", amount: "1000000" }] })
            ).toString("base64"),
            "WWW-Authenticate": "Payment scheme=mpp",
          }
        );
      }
      if (url.endsWith("/api/v1/playground/prepare-tx")) {
        return jsonResponse({
          unsignedTxXdr: "AAAA",
          validUntilLedgerSeq: 123,
          networkPassphrase: "Test SDF Network ; September 2015",
          accepted: { assetCode: "USDT0" },
        });
      }
      if (url.endsWith("/api/v1/playground/sign")) {
        return jsonResponse({ paymentSignature: "SIGNED_BASE64" });
      }
      if (url.endsWith("/api/v1/ai-inference")) {
        return jsonResponse(
          { output: "unlocked" },
          200,
          { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(receipt)).toString("base64") }
        );
      }
      return jsonResponse({ error: "unexpected" }, 404);
    });

    const client = new SchrodingersStashClient({
      gatewayUrl: "http://localhost:3001/",
      indexerUrl: "http://localhost:3002/",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const challenge = await client.getPaymentChallenge({ asset: "USDT0" });
    expect(challenge.status).toBe(402);
    expect(challenge.decoded.accepts?.[0].assetCode).toBe("USDT0");

    const prep = await client.prepareX402Tx({ asset: "USDT0", payer: "GAAA" });
    expect(prep.unsignedTxXdr).toBe("AAAA");

    const settled = await client.payAndInfer({ prompt: "hi", asset: "USDT0", mode: "agent-sim" });
    expect(settled.status).toBe(200);
    expect(settled.receipt?.transaction).toBe("abc123");
    expect(settled.payload.output).toBe("unlocked");
  });

  it("handles MPP channel state, streamInference callback, and closeChannel", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/mpp/channel")) {
        return jsonResponse({ channelId: "CCHAN1", balanceDecimal: "5.0000000", status: "open" });
      }
      if (url.endsWith("/api/v1/mpp/stream-demo")) {
        return jsonResponse({
          channelId: "CCHAN1",
          prompt: "test",
          fullText: "Hello world",
          tokensGenerated: 2,
          cumulativeRaw: "20000",
          cumulativeDecimal: "0.0020000",
          commitmentSignatureHex: "deadbeef",
          onChainTxCount: 0,
          chunks: [
            {
              index: 0,
              token: "Hello",
              textSoFar: "Hello",
              tokensGenerated: 1,
              chunkCostRaw: "10000",
              chunkCostDecimal: "0.0010000",
              cumulativeRaw: "10000",
              cumulativeDecimal: "0.0010000",
              commitmentSignatureHex: "aa",
              onChainTxCount: 0,
              verifiedVia: "@stellar/mpp/channel/server",
            },
            {
              index: 1,
              token: " world",
              textSoFar: "Hello world",
              tokensGenerated: 2,
              chunkCostRaw: "10000",
              chunkCostDecimal: "0.0010000",
              cumulativeRaw: "20000",
              cumulativeDecimal: "0.0020000",
              commitmentSignatureHex: "deadbeef",
              onChainTxCount: 0,
              verifiedVia: "@stellar/mpp/channel/server",
            },
          ],
        });
      }
      if (url.endsWith("/api/v1/mpp/close")) {
        return jsonResponse({ channelId: "CCHAN1", txHash: "CLOSE_TX", amountDecimal: "0.0020000" });
      }
      return jsonResponse({ error: "not found" }, 404);
    });

    const client = new SchrodingersStashClient({
      gatewayUrl: "http://gw.local",
      indexerUrl: "http://ix.local",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const state = await client.getChannelState();
    expect(state.channelId).toBe("CCHAN1");

    const seen: string[] = [];
    const stream = await client.streamInference({
      prompt: "test",
      onToken: (chunk) => seen.push(chunk.token),
    });
    expect(stream.onChainTxCount).toBe(0);
    expect(seen).toEqual(["Hello", " world"]);

    const closed = await client.closeChannel();
    expect(closed.txHash).toBe("CLOSE_TX");
  });

  it("handles vault, agents, ML-DSA payouts, indexer, and WebSocket subscription", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/vault/summary")) return jsonResponse({ batchNonce: 2 });
      if (url.endsWith("/api/v1/agents")) return jsonResponse({ agents: [{ subId: "1001", alias: "a" }] });
      if (url.endsWith("/api/v1/payouts/simulate")) return jsonResponse({ liveSimulated: true, totalPqPayloadBytes: 5261 });
      if (url.endsWith("/api/v1/payouts/execute")) return jsonResponse({ txHash: "PAY_TX", nonce: 2 });
      if (url.endsWith("/v1/stats")) return jsonResponse({ totalTransactions: 20 });
      if (url.includes("/v1/transactions?")) return jsonResponse({ items: [], total: 0 });
      if (url.endsWith("/v1/facilitators")) return jsonResponse({ facilitators: [{ address: "C1", protocol: "MPP" }] });
      if (url.endsWith("/api/v1/health/wallets")) return jsonResponse({ healthy: true, alerts: [], wallets: [] });
      if (url.endsWith("/api/v1/faucet/usdt0")) return jsonResponse({ funded: true, amount: "10.0000000" });
      return jsonResponse({ error: "boom" }, 500);
    });

    const client = new SchrodingersStashClient({
      gatewayUrl: "http://gw.local",
      indexerUrl: "https://ix.example.com",
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(client.indexerWsUrl).toBe("wss://ix.example.com/ws");
    expect((await client.getVaultSummary()).batchNonce).toBe(2);
    expect((await client.listAgents())[0].subId).toBe("1001");
    expect((await client.simulateBatchPayout([{ recipient: "G1", asset: "USDT0", amount: "1" }])).totalPqPayloadBytes).toBe(5261);
    expect((await client.executeBatchPayout([{ recipient: "G1", asset: "USDT0", amount: "1" }])).txHash).toBe("PAY_TX");
    expect((await client.getStats()).totalTransactions).toBe(20);
    expect((await client.listTransactions({ protocol: "MPP", asset: "USDT0" })).total).toBe(0);
    expect((await client.listFacilitators())[0].protocol).toBe("MPP");
    expect((await client.getWalletHealth()).healthy).toBe(true);
    expect((await client.dripTestnetUsdt0({ address: "G1" })).funded).toBe(true);
    await expect(client.getAgentActivity("999")).rejects.toBeInstanceOf(SchrodingersStashError);

    let lastInstance: FakeWs | null = null;
    class FakeWs implements WebSocketLike {
      onopen: ((event: unknown) => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onclose: ((event: unknown) => void) | null = null;
      closed = false;
      constructor(public url: string) {
        lastInstance = this;
      }
      close() {
        this.closed = true;
      }
    }

    const received: string[] = [];
    const sub = client.subscribeTransactions((tx) => received.push(tx.tx_hash), {
      WebSocketImpl: FakeWs,
    });
    expect(lastInstance!.url).toBe("wss://ix.example.com/ws");
    lastInstance!.onmessage?.({ data: JSON.stringify({ type: "tx", data: { tx_hash: "0xabc" } }) });
    expect(received).toEqual(["0xabc"]);
    sub.close();
    expect(lastInstance!.closed).toBe(true);
  });
});
