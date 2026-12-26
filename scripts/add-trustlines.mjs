import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(process.cwd());
const envPath = path.join(rootDir, ".env");

const env = {};
for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith("#")) continue;
  const eq = line.indexOf("=");
  if (eq === -1) continue;
  env[line.slice(0, eq).trim()] = line.slice(eq + 1);
}

const gatewayDir = path.join(rootDir, "gateway");
const sdk = await import(
  pathToFileURL(require.resolve("@stellar/stellar-sdk", { paths: [gatewayDir] })).href
);
const { Asset, Horizon, Keypair, Operation, TransactionBuilder } = sdk;

const horizon = new Horizon.Server(env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org");
const passphrase = env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
const client = Keypair.fromSecret(env.CLIENT_SECRET_KEY);

const usdc = new Asset("USDC", env.USDC_ISSUER);
const eurc = new Asset("EURC", env.EURC_ISSUER);

const account = await horizon.loadAccount(client.publicKey());
const tx = new TransactionBuilder(account, {
  fee: "10000",
  networkPassphrase: passphrase,
})
  .addOperation(Operation.changeTrust({ asset: usdc }))
  .addOperation(Operation.changeTrust({ asset: eurc }))
  .setTimeout(60)
  .build();

tx.sign(client);
const res = await horizon.submitTransaction(tx);
console.log(
  `[add-trustlines] SUCCESS txHash=${res.hash} account=${client.publicKey()} trustlines=[USDC, EURC]`
);
