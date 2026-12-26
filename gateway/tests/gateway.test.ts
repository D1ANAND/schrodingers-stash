import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { createApp } from "../src/app.js";
import { decodeMuxedContractId, deleteAgentBySubId } from "../src/services/agents.js";
import { pool } from "../src/db/pool.js";

describe("VaultMux x402 / MPP Payment Gateway (Zero-Mock, Supabase-Backed)", () => {
  const app = createApp();
  const createdSubIds: string[] = [];

  afterAll(async () => {
    for (const subId of createdSubIds) {
      await deleteAgentBySubId(subId).catch(() => {});
    }
    await pool.end();
  });

  it("test_402_challenge", async () => {
    const res = await request(app)
      .post("/api/v1/ai-inference")
      .send({ prompt: "Check Protocol 30 paywall" });

    expect(res.status).toBe(402);

    const paymentRequired = res.headers["payment-required"];
    const wwwAuth = res.headers["www-authenticate"];
    expect(paymentRequired).toBeTruthy();
    expect(wwwAuth).toBeTruthy();
    expect(wwwAuth).toMatch(/^Payment /);

    const decoded = JSON.parse(Buffer.from(paymentRequired, "base64").toString("utf8"));
    expect(decoded.x402Version).toBe(2);
    expect(decoded.accepts.length).toBe(3);

    const codes = decoded.accepts.map((a: { assetCode: string }) => a.assetCode).sort();
    expect(codes).toEqual(["EURC", "USDC", "USDT0"]);

    for (const option of decoded.accepts) {
      expect(option.network).toBe("stellar:testnet");
      expect(option.payTo.startsWith("W")).toBe(true);
      expect(StrKey.isValidMuxedContract(option.payTo)).toBe(true);
      expect(option.extra.ledgerTtl).toBe(12);
      expect(option.extra.areFeesSponsored).toBe(true);
    }
  });

  it("test_agent_provisioning_strkey_supabase", async () => {
    const res = await request(app)
      .post("/api/v1/agents")
      .send({ alias: "vitest-agent-temp" })
      .expect(201);

    createdSubIds.push(res.body.subId);
    expect(res.body.alias).toBe("vitest-agent-temp");
    expect(/^\d+$/.test(res.body.subId)).toBe(true);
    expect(res.body.muxedAddress.startsWith("W")).toBe(true);
    expect(StrKey.isValidMuxedContract(res.body.muxedAddress)).toBe(true);

    const roundTrip = decodeMuxedContractId(res.body.muxedAddress);
    expect(roundTrip.id.toString()).toBe(res.body.subId);
    expect(roundTrip.contractId).toBe(res.body.baseContractId);
  });

  it("test_rejects_offchain_fallback_signature", async () => {
    const challengeRes = await request(app)
      .post("/api/v1/ai-inference")
      .send({ prompt: "Must reject off-chain signature" })
      .expect(402);

    const challenge = JSON.parse(
      Buffer.from(challengeRes.headers["payment-required"], "base64").toString("utf8")
    );
    const matching = challenge.accepts.find((a: { assetCode: string }) => a.assetCode === "USDC");

    const payer = Keypair.random();
    const fakeOffChainSig = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        scheme: "exact",
        network: "stellar:testnet",
        accepted: matching,
        payload: {
          asset: "USDC",
          amount: matching.amount,
          payTo: matching.payTo,
          payer: payer.publicKey(),
          digestHex: "00".repeat(32),
          signatureHex: "00".repeat(64),
        },
      }),
      "utf8"
    ).toString("base64");

    const res = await request(app)
      .post("/api/v1/ai-inference")
      .set("PAYMENT-SIGNATURE", fakeOffChainSig)
      .send({ prompt: "Must reject off-chain signature" })
      .expect(402);

    expect(res.body.error).toMatch(/Off-chain auth fallback is disabled/i);
  });

  it("test_wallet_health_endpoint", async () => {
    const res = await request(app).get("/api/v1/health/wallets").expect(200);
    expect(res.body.network).toBe("stellar:testnet");
    expect(Array.isArray(res.body.wallets)).toBe(true);
    expect(res.body.wallets.length).toBe(3);
  });
});
