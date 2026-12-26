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
  const eq = t.indexOf("=");
  if (eq === -1) continue;
  env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
}

const gatewayDir = path.join(rootDir, "gateway");
const sdk = await import(
  pathToFileURL(require.resolve("@stellar/stellar-sdk", { paths: [gatewayDir] })).href
);
const { Address, Contract, Keypair, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative } = sdk;

function encodeMuxedBytes(contractId, subId) {
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(contractId), 0);
  new DataView(raw.buffer).setBigUint64(32, BigInt(subId), false);
  return raw;
}

const rpcUrl = env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const passphrase = env.STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
const vaultId = env.VAULT_MUX_CONTRACT_ID;
const usdt0Id = env.USDT0_CONTRACT_ID;
const client = Keypair.fromSecret(env.CLIENT_SECRET_KEY);

const server = new rpc.Server(rpcUrl);
const vault = new Contract(vaultId);

const deposits = [
  { subId: 1001n, amount: 1_000_000_000n, alias: "inference-router-alpha" }, // 100 USDT0
  { subId: 1002n, amount: 1_000_000_000n, alias: "research-agent-beta" },    // 100 USDT0
  { subId: 1003n, amount: 1_000_000_000n, alias: "settlement-bot-gamma" },   // 100 USDT0
];

for (const d of deposits) {
  const muxedBytes = encodeMuxedBytes(vaultId, d.subId);
  const muxedStr = StrKey.encodeMuxedContract(muxedBytes);
  const muxedScVal = Address.muxedContract(muxedBytes).toScVal();

  // Check current on-chain balance first so re-running is safe / informative.
  const sourceAcc = await server.getAccount(client.publicKey());
  const tx = new TransactionBuilder(sourceAcc, {
    fee: "100000",
    networkPassphrase: passphrase,
  })
    .addOperation(
      vault.call(
        "deposit_muxed",
        new Address(client.publicKey()).toScVal(),
        muxedScVal,
        new Address(usdt0Id).toScVal(),
        nativeToScVal(d.amount, { type: "i128" })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(client);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`deposit_muxed failed for sub_id=${d.subId}: ${JSON.stringify(sendRes.errorResult)}`);
  }

  let pollRes = await server.getTransaction(sendRes.hash);
  for (let i = 0; i < 30 && pollRes.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    pollRes = await server.getTransaction(sendRes.hash);
  }
  if (pollRes.status !== "SUCCESS") {
    throw new Error(`deposit_muxed tx ${sendRes.hash} ended with ${pollRes.status}`);
  }
  const newBal = pollRes.returnValue ? String(scValToNative(pollRes.returnValue)) : "ok";
  console.log(
    `[fund-vault] SUCCESS sub_id=${d.subId} (${d.alias}) muxed=${muxedStr} amount=100.0000000 USDT0 newBalStroops=${newBal} txHash=${sendRes.hash}`
  );
}
