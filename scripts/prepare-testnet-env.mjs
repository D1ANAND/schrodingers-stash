import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(process.cwd());
const envPath = path.join(rootDir, ".env");

// Load @stellar/stellar-sdk and @noble/post-quantum from gateway/node_modules.
const gatewayDir = path.join(rootDir, "gateway");
const { Keypair } = await import(
  pathToFileURL(require.resolve("@stellar/stellar-sdk", { paths: [gatewayDir] })).href
);
const { ml_dsa65 } = await import(
  pathToFileURL(require.resolve("@noble/post-quantum/ml-dsa.js", { paths: [gatewayDir] })).href
);

function parseEnv(content) {
  const map = new Map();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    map.set(line.slice(0, eq).trim(), line.slice(eq + 1));
  }
  return map;
}

const existing = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, "utf8")) : new Map();

function ensureKeypair(secretKeyName, publicKeyName) {
  const secret = existing.get(secretKeyName);
  if (secret && secret.startsWith("S")) {
    const kp = Keypair.fromSecret(secret);
    existing.set(publicKeyName, kp.publicKey());
    return kp;
  }
  const kp = Keypair.random();
  existing.set(secretKeyName, kp.secret());
  existing.set(publicKeyName, kp.publicKey());
  return kp;
}

ensureKeypair("DEPLOYER_SECRET_KEY", "DEPLOYER_PUBLIC_KEY");
ensureKeypair("FACILITATOR_SECRET_KEY", "FACILITATOR_PUBLIC_KEY");
ensureKeypair("CLIENT_SECRET_KEY", "CLIENT_PUBLIC_KEY");

if (!existing.get("MLDSA65_PUBLIC_KEY_HEX") || !existing.get("MLDSA65_SECRET_KEY_HEX")) {
  const keys = ml_dsa65.keygen();
  existing.set("MLDSA65_PUBLIC_KEY_HEX", Buffer.from(keys.publicKey).toString("hex"));
  existing.set("MLDSA65_SECRET_KEY_HEX", Buffer.from(keys.secretKey).toString("hex"));
}

const defaults = {
  STELLAR_NETWORK: "testnet",
  STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
  STELLAR_HORIZON_URL: "https://horizon-testnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  STELLAR_FRIENDBOT_URL: "https://friendbot.stellar.org",
  USDC_ISSUER: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  EURC_ISSUER: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
  GATEWAY_PORT: "3001",
  INDEXER_PORT: "3002",
  WEB_PORT: "3000",
  GATEWAY_URL: "http://localhost:3001",
  INDEXER_URL: "http://localhost:3002",
  DATABASE_URL: "postgres://vaultmux:vaultmux@localhost:5432/vaultmux",
  NEXT_PUBLIC_GATEWAY_URL: "http://localhost:3001",
  NEXT_PUBLIC_INDEXER_URL: "http://localhost:3002",
  NEXT_PUBLIC_INDEXER_WS_URL: "ws://localhost:3002/ws",
};

for (const [k, v] of Object.entries(defaults)) {
  if (!existing.has(k) || !existing.get(k)) existing.set(k, v);
}

const out = Array.from(existing.entries())
  .map(([k, v]) => `${k}=${v}`)
  .join("\n")
  .concat("\n");

fs.writeFileSync(envPath, out, "utf8");
console.log(
  `[prepare-testnet-env] wrote ${envPath} (deployer=${existing.get("DEPLOYER_PUBLIC_KEY")}, mldsa_pk_bytes=${
    existing.get("MLDSA65_PUBLIC_KEY_HEX").length / 2
  })`
);
