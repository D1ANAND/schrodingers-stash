import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(process.cwd());
const envPath = path.join(rootDir, ".env");

const content = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
const map = new Map();
for (const line of content.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eq = line.indexOf("=");
  if (eq === -1) continue;
  map.set(line.slice(0, eq).trim(), line.slice(eq + 1));
}

for (const arg of process.argv.slice(2)) {
  const eq = arg.indexOf("=");
  if (eq === -1) continue;
  map.set(arg.slice(0, eq), arg.slice(eq + 1));
}

// Compute VAULT_MASTER_MUXED_ADDRESS if VAULT_MUX_CONTRACT_ID is set.
const vaultId = map.get("VAULT_MUX_CONTRACT_ID");
if (vaultId && vaultId.startsWith("C")) {
  const gatewayPkg = path.join(rootDir, "gateway", "package.json");
  const sdk = await import(
    pathToFileURL(require.resolve("@stellar/stellar-sdk", { paths: [path.dirname(gatewayPkg)] })).href
  );
  const subId = map.get("VAULT_MASTER_SUB_ID") || "1000";
  const raw = new Uint8Array(40);
  raw.set(sdk.StrKey.decodeContract(vaultId), 0);
  new DataView(raw.buffer).setBigUint64(32, BigInt(subId), false);
  const muxed = sdk.StrKey.encodeMuxedContract(raw);
  map.set("VAULT_MASTER_MUXED_ADDRESS", muxed);
}

const out = Array.from(map.entries())
  .map(([k, v]) => `${k}=${v}`)
  .join("\n")
  .concat("\n");

fs.writeFileSync(envPath, out, "utf8");
console.log(
  `[update-env] updated .env (VAULT_MASTER_MUXED_ADDRESS=${map.get("VAULT_MASTER_MUXED_ADDRESS") || ""})`
);
