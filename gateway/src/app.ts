import express, { type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import { StrKey, rpc } from "@stellar/stellar-sdk";
import { config } from "./config.js";
import { checkDbHealth } from "./db/pool.js";
import { getMasterMuxedAddress, listAgents, registerAgent } from "./services/agents.js";
import {
  prepareDepositMuxedTx,
  readOnChainBatchNonce,
  readOnChainVaultLiabilities,
  readOnChainVaultTokenBalances,
  submitSignedVaultTx,
} from "./services/vault.js";
import { checkAllWalletsHealth } from "./services/wallets.js";
import {
  buildMppWwwAuthenticateHeader,
  buildPaymentRequired,
  createAgentSimulationPaymentSignature,
  encodePaymentRequiredHeader,
  notifyIndexer,
  prepareUnsignedX402Tx,
  verifyAndSettlePayment,
} from "./services/x402.js";
import { executeMldsaBatchOnChain, simulateTwoPassMldsaBatch } from "./services/payouts.js";
import { maybeDripTestnetUsdt0 } from "./services/faucet.js";
import { generateGeminiResponse } from "./services/llm.js";
import {
  buildMppChannelChallenge,
  closeMppChannelOnChain,
  deployNewMppChannel,
  getMppChannelState,
  parseMppAuthorizationHeader,
  runMppStreamingDemo,
  tokenizeInferenceResponse,
  verifyMppCommitmentVoucher,
} from "./services/mpp.js";
import type { SupportedAsset } from "./types.js";

const inferSchema = z.object({
  prompt: z.string().min(1).max(2000).default("Hello VaultMux"),
  preferredAsset: z.enum(["EURC", "USDT0", "USDC"]).optional(),
});

const agentSchema = z.object({
  alias: z.string().min(2).max(64),
});

const faucetSchema = z.object({
  address: z.string().min(10),
});

const payoutSchema = z.object({
  payouts: z
    .array(
      z.object({
        recipient: z.string().min(10),
        asset: z.enum(["EURC", "USDT0", "USDC"]),
        amount: z.string().min(1),
        subId: z.string().optional(),
      })
    )
    .min(1)
    .max(10),
});

export function createApp() {
  const app = express();
  app.use(
    cors({
      exposedHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE", "WWW-Authenticate"],
    })
  );
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", async (_req: Request, res: Response) => {
    let dbOk = false;
    try {
      dbOk = await checkDbHealth();
    } catch {
      dbOk = false;
    }
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? "ok" : "degraded",
      db: dbOk,
      service: "vaultmux-gateway",
      network: config.caip2Network,
      protocolVersion: 30,
      masterMuxedAddress: config.vaultContractId ? getMasterMuxedAddress() : "",
    });
  });

  // Live Stellar Testnet wallet balance & trustline monitor with low-balance alerts.
  app.get("/api/v1/health/wallets", async (_req: Request, res: Response) => {
    try {
      const report = await checkAllWalletsHealth();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Dual-protocol x402 v2 + MPP HTTP 402 paywall endpoint (100% on-chain settlement, zero fallback).
  app.post("/api/v1/ai-inference", async (req: Request, res: Response) => {
    const parsed = inferSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request payload", details: parsed.error.flatten() });
      return;
    }

    const resourceUrl = `${req.protocol}://${req.get("host") || "localhost:3001"}/api/v1/ai-inference`;
    const paymentSig = req.header("PAYMENT-SIGNATURE");

    if (!paymentSig) {
      try {
        const challenge = buildPaymentRequired(resourceUrl);
        res
          .status(402)
          .setHeader("PAYMENT-REQUIRED", encodePaymentRequiredHeader(challenge))
          .setHeader("WWW-Authenticate", buildMppWwwAuthenticateHeader(challenge))
          .json(challenge);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
      return;
    }

    try {
      const receipt = await verifyAndSettlePayment(paymentSig, resourceUrl);
      void notifyIndexer(receipt);
      const llm = await generateGeminiResponse(parsed.data.prompt);
      const responseHeader = Buffer.from(JSON.stringify(receipt), "utf8").toString("base64");
      res
        .status(200)
        .setHeader("PAYMENT-RESPONSE", responseHeader)
        .json({
          model: llm.model,
          provider: llm.provider,
          prompt: parsed.data.prompt,
          output: llm.text,
          payment: receipt,
          unlockedAt: new Date().toISOString(),
        });
    } catch (err) {
      res.status(402).json({
        error: (err as Error).message,
        x402Version: 2,
      });
    }
  });

  // Testnet-only auto-faucet: mints 10 USDT0 if the connected wallet holds < 0.1 USDT0.
  app.post("/api/v1/faucet/usdt0", async (req: Request, res: Response) => {
    const parsed = faucetSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Valid Stellar G... address is required" });
      return;
    }
    try {
      const result = await maybeDripTestnetUsdt0(parsed.data.address.trim());
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // Stellar MPP One-Way Payment Channel & Pay-Per-Token Streaming Endpoints
  // ---------------------------------------------------------------------------

  app.get("/api/v1/mpp/channel", async (_req: Request, res: Response) => {
    try {
      const state = await getMppChannelState();
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/ai-inference/stream", async (req: Request, res: Response) => {
    const parsed = inferSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request payload", details: parsed.error.flatten() });
      return;
    }

    const authHeader = req.header("Authorization") || "";
    const realm = req.get("host") || "localhost:3001";

    if (!authHeader) {
      try {
        const { challenge, wwwAuthenticate } = await buildMppChannelChallenge(realm);
        res.status(402).setHeader("WWW-Authenticate", wwwAuthenticate).json(challenge);
      } catch (err) {
        res.status(500).json({ error: (err as Error).message });
      }
      return;
    }

    try {
      const cred = parseMppAuthorizationHeader(authHeader);
      const verified = await verifyMppCommitmentVoucher(cred);
      const tokens = tokenizeInferenceResponse(parsed.data.prompt);

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      res.write(
        `event: meta\ndata: ${JSON.stringify({
          verified: true,
          channelId: config.mppChannelContractId,
          cumulativeRaw: verified.cumulativeRaw,
          cumulativeDecimal: verified.cumulativeDecimal,
          commitmentSignatureHex: verified.signatureHex,
          onChainTxCount: 0,
        })}\n\n`
      );

      for (let i = 0; i < tokens.length; i++) {
        res.write(
          `event: token\ndata: ${JSON.stringify({ index: i, token: tokens[i] })}\n\n`
        );
      }
      res.write(`event: done\ndata: ${JSON.stringify({ tokensGenerated: tokens.length })}\n\n`);
      res.end();
    } catch (err) {
      res.status(402).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/mpp/stream-demo", async (req: Request, res: Response) => {
    const parsed = inferSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await runMppStreamingDemo(parsed.data.prompt);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/mpp/close", async (_req: Request, res: Response) => {
    try {
      const result = await closeMppChannelOnChain();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/mpp/channel/deploy", async (req: Request, res: Response) => {
    const schema = z.object({
      amountDecimal: z.string().optional(),
      refundWaitingPeriod: z.number().int().min(10).max(100_000).optional(),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid channel deploy payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await deployNewMppChannel(parsed.data);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Explicit Agent-to-Agent Simulation signer (backend CLIENT_SECRET_KEY, strictly on-chain).
  app.post("/api/v1/playground/sign", async (req: Request, res: Response) => {
    const asset = (req.body?.asset || "USDT0") as SupportedAsset;
    if (!["EURC", "USDT0", "USDC"].includes(asset)) {
      res.status(400).json({ error: "asset must be EURC, USDT0, or USDC" });
      return;
    }
    try {
      const resourceUrl = `${req.protocol}://${req.get("host") || "localhost:3001"}/api/v1/ai-inference`;
      const result = await createAgentSimulationPaymentSignature(asset, resourceUrl);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Prepare an unsigned simulated Soroban transfer tx for Varial / Freighter browser wallet signing.
  app.post("/api/v1/playground/prepare-tx", async (req: Request, res: Response) => {
    const asset = (req.body?.asset || "EURC") as SupportedAsset;
    const payer = String(req.body?.payer || "");
    if (!["EURC", "USDT0", "USDC"].includes(asset)) {
      res.status(400).json({ error: "asset must be EURC, USDT0, or USDC" });
      return;
    }
    try {
      const resourceUrl = `${req.protocol}://${req.get("host") || "localhost:3001"}/api/v1/ai-inference`;
      const prepared = await prepareUnsignedX402Tx(asset, payer, resourceUrl);
      res.json(prepared);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // CAP-84 Agent Provisioning API backed by Supabase Postgres `agents` table.
  app.post("/api/v1/agents", async (req: Request, res: Response) => {
    const parsed = agentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "alias is required (2..64 chars)" });
      return;
    }
    try {
      const agent = await registerAgent(parsed.data.alias);
      if (!StrKey.isValidMuxedContract(agent.muxedAddress)) {
        res.status(500).json({ error: "Derived W... strkey failed validation" });
        return;
      }
      res.status(201).json(agent);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/api/v1/agents", async (_req: Request, res: Response) => {
    try {
      const agents = await listAgents(true);
      res.json({ agents });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/vault/prepare-deposit", async (req: Request, res: Response) => {
    const schema = z.object({
      from: z.string().min(1),
      muxedAddress: z.string().min(1),
      asset: z.enum(["EURC", "USDT0", "USDC"]),
      amount: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid deposit payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const prepared = await prepareDepositMuxedTx(parsed.data);
      res.json(prepared);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post("/api/v1/vault/submit-deposit", async (req: Request, res: Response) => {
    const schema = z.object({
      signedXdr: z.string().min(1),
      muxedAddress: z.string().min(1),
      asset: z.enum(["EURC", "USDT0", "USDC"]),
      amount: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid submit-deposit payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await submitSignedVaultTx(parsed.data);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Real on-chain vault_mux summary (token balances, virtual liabilities, live batch nonce).
  app.get("/api/v1/vault/summary", async (_req: Request, res: Response) => {
    try {
      const [latestLedger, balances, liabilities, batchNonce] = await Promise.all([
        (async () => {
          try {
            const server = new rpc.Server(config.rpcUrl);
            const latest = await server.getLatestLedger();
            return latest.sequence;
          } catch {
            return 0;
          }
        })(),
        readOnChainVaultTokenBalances(),
        readOnChainVaultLiabilities(),
        readOnChainBatchNonce(),
      ]);

      res.json({
        vaultContractId: config.vaultContractId,
        pqControllerContractId: config.pqControllerContractId,
        masterMuxedAddress: config.vaultContractId ? getMasterMuxedAddress() : "",
        networkPassphrase: config.networkPassphrase,
        rpcUrl: config.rpcUrl,
        latestLedger,
        batchNonce,
        balances, // actual SAC/SEP-41 token balances held by vault_mux
        liabilities, // virtual_balances sum accounted via deposit_muxed
        assets: (["EURC", "USDT0", "USDC"] as const).map((symbol) => ({
          symbol,
          contractId: config.assets[symbol].contractId,
          issuer: config.assets[symbol].issuer,
          decimals: config.assets[symbol].decimals,
        })),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Real two-pass Soroban simulation for ML-DSA-65 batched payouts.
  app.post("/api/v1/payouts/simulate", async (req: Request, res: Response) => {
    const parsed = payoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payouts payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const { simulation } = await simulateTwoPassMldsaBatch(parsed.data.payouts);
      res.json(simulation);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Live on-chain ML-DSA-65 batch payout submission on Stellar Testnet.
  app.post("/api/v1/payouts/execute", async (req: Request, res: Response) => {
    const parsed = payoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payouts payload", details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await executeMldsaBatchOnChain(parsed.data.payouts);

      // Notify indexer immediately for live WS/SSE broadcast.
      void fetch(`${config.indexerUrl}/v1/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tx_hash: result.txHash,
          event_index: 0,
          ledger_sequence: result.ledgerSequence,
          protocol: "VaultMux",
          confidence: "verified",
          event_type: "batch_executed",
          asset_symbol: parsed.data.payouts[0].asset,
          asset_contract: config.assets[parsed.data.payouts[0].asset].contractId || "",
          amount_raw: String(
            parsed.data.payouts.reduce((sum, p) => sum + Math.round(Number(p.amount) * 1e7), 0)
          ),
          amount_decimal: parsed.data.payouts
            .reduce((sum, p) => sum + Number(p.amount), 0)
            .toFixed(7),
          from_address: config.vaultContractId || null,
          to_address: parsed.data.payouts[0].recipient,
          sub_id: parsed.data.payouts[0].subId || "1001",
          batch_id: result.batchId,
          mldsa_verified: true,
          raw_metadata: {
            recipientCount: result.recipientCount,
            totalPqPayloadBytes: result.totalPqPayloadBytes,
            liveOnChain: true,
          },
        }),
      }).catch(() => {});

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return app;
}
