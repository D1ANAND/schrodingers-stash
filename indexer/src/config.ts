import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

export const config = {
  port: Number(process.env.INDEXER_PORT || process.env.PORT || 3002),
  databaseUrl:
    process.env.DATABASE_URL || "postgres://vaultmux:vaultmux@localhost:5432/vaultmux",
  rpcUrl: process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org",
  horizonUrl: process.env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org",
  networkPassphrase:
    process.env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015",
  vaultContractId: process.env.VAULT_MUX_CONTRACT_ID || "",
  pqControllerContractId: process.env.PQ_CONTROLLER_CONTRACT_ID || "",
  facilitatorAddress: process.env.FACILITATOR_PUBLIC_KEY || "",
  pollIntervalMs: Number(process.env.INDEXER_POLL_INTERVAL_MS || 5000),
  assets: {
    USDC: {
      symbol: "USDC",
      issuer:
        process.env.USDC_ISSUER || "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      contractId: process.env.USDC_CONTRACT_ID || "",
      decimals: 7,
    },
    EURC: {
      symbol: "EURC",
      issuer:
        process.env.EURC_ISSUER || "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
      contractId: process.env.EURC_CONTRACT_ID || "",
      decimals: 7,
    },
    USDT0: {
      symbol: "USDT0",
      issuer: "",
      contractId: process.env.USDT0_CONTRACT_ID || "",
      decimals: 7,
    },
  },
};
