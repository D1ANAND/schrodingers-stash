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
const { Contract, Keypair, TransactionBuilder, rpc, xdr } = sdk;

const pqId = env.PQ_CONTROLLER_CONTRACT_ID;
const rpcUrl = env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const passphrase = env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET_KEY);
const pkBytes = Buffer.from(env.MLDSA65_PUBLIC_KEY_HEX, "hex");

if (pkBytes.length !== 1952) {
  throw new Error(`Expected 1952-byte ML-DSA-65 pubkey, got ${pkBytes.length}`);
}

const server = new rpc.Server(rpcUrl);
const account = await server.getAccount(deployer.publicKey());
const contract = new Contract(pqId);

const tx = new TransactionBuilder(account, {
  fee: "10000",
  networkPassphrase: passphrase,
})
  .addOperation(
    contract.call(
      "initialize",
      xdr.ScVal.scvBytes(pkBytes),
      xdr.ScVal.scvVoid(), // Option<BytesN<32>>::None (PqOnly mode)
      xdr.ScVal.scvBytes(Buffer.alloc(0)) // Empty FIPS 204 context
    )
  )
  .setTimeout(60)
  .build();

const prepared = await server.prepareTransaction(tx);
prepared.sign(deployer);

const sendRes = await server.sendTransaction(prepared);
if (sendRes.status === "ERROR") {
  throw new Error(`sendTransaction failed: ${JSON.stringify(sendRes.errorResult)}`);
}

let pollRes = await server.getTransaction(sendRes.hash);
for (let i = 0; i < 20 && pollRes.status === "NOT_FOUND"; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  pollRes = await server.getTransaction(sendRes.hash);
}

if (pollRes.status !== "SUCCESS") {
  throw new Error(`pq_controller initialize failed (${pollRes.status}): ${JSON.stringify(pollRes)}`);
}

console.log(
  `[init-pq-controller] SUCCESS txHash=${sendRes.hash} contract=${pqId} pkBytes=${pkBytes.length}`
);
