import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

export const config = {
  port: Number(process.env.GATEWAY_PORT || process.env.PORT || 3001),
  rpcUrl: process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org",
  horizonUrl: process.env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org",
  networkPassphrase:
    process.env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015",
  caip2Network: "stellar:testnet" as const,
  ledgerTtl: 12, // ~60s at 5s Testnet ledgers
  indexerUrl: process.env.INDEXER_URL || "http://localhost:3002",
  databaseUrl:
    process.env.DATABASE_URL || "postgres://vaultmux:vaultmux@localhost:5432/vaultmux",

  vaultContractId: process.env.VAULT_MUX_CONTRACT_ID || "",
  pqControllerContractId: process.env.PQ_CONTROLLER_CONTRACT_ID || "",
  vaultMasterSubId: process.env.VAULT_MASTER_SUB_ID || "1000",

  mppChannelContractId: process.env.MPP_CHANNEL_CONTRACT_ID || "",
  mppCommitmentPublicKey: process.env.MPP_COMMITMENT_PUBLIC_KEY || "",
  mppCommitmentSecretKey: process.env.MPP_COMMITMENT_SECRET_KEY || "",
  mppSecretKey: process.env.MPP_SECRET_KEY || "",
  mppChunkPriceRaw: process.env.MPP_CHUNK_PRICE_RAW || "10000", // 0.0010000 USDT0 per token chunk
  mppChunkPriceDecimal: process.env.MPP_CHUNK_PRICE_DECIMAL || "0.0010000",

  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",

  deployerSecretKey: process.env.DEPLOYER_SECRET_KEY || "",
  facilitatorSecretKey: process.env.FACILITATOR_SECRET_KEY || "",
  clientSecretKey: process.env.CLIENT_SECRET_KEY || "",
  mldsaPublicKeyHex: process.env.MLDSA65_PUBLIC_KEY_HEX || "",
  mldsaSecretKeyHex: process.env.MLDSA65_SECRET_KEY_HEX || "",

  assets: {
    EURC: {
      symbol: "EURC" as const,
      issuer:
        process.env.EURC_ISSUER || "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
      contractId: process.env.EURC_CONTRACT_ID || "",
      decimals: 7,
      priceAmountRaw: "1000000", // 0.10 EURC
      priceDisplay: "0.10",
    },
    USDT0: {
      symbol: "USDT0" as const,
      issuer: "",
      contractId: process.env.USDT0_CONTRACT_ID || "",
      decimals: 7,
      priceAmountRaw: "1000000", // 0.10 USDT0
      priceDisplay: "0.10",
    },
    USDC: {
      symbol: "USDC" as const,
      issuer:
        process.env.USDC_ISSUER || "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      contractId: process.env.USDC_CONTRACT_ID || "",
      decimals: 7,
      priceAmountRaw: "1000000", // 0.10 USDC
      priceDisplay: "0.10",
    },
  },
};
