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
const pgMod = await import(pathToFileURL(require.resolve("pg", { paths: [gatewayDir] })).href);
const Pool = pgMod.default?.Pool || pgMod.Pool;

const useSsl =
  (env.DATABASE_URL || "").includes("supabase.com") ||
  (env.DATABASE_URL || "").includes("sslmode=require");

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
});

const agentsJsonPath = path.join(rootDir, "gateway", ".data", "agents.json");
const KEEP_SUB_IDS = new Set(["1001", "1002", "1003", "1017"]);

if (!fs.existsSync(agentsJsonPath)) {
  console.log("[migrate-agents] gateway/.data/agents.json already removed; skipping file read.");
} else {
  const raw = JSON.parse(fs.readFileSync(agentsJsonPath, "utf8"));
  const toMigrate = (raw.agents || []).filter((a) => KEEP_SUB_IDS.has(String(a.subId)));

  for (const agent of toMigrate) {
    await pool.query(
      `INSERT INTO agents (sub_id, alias, muxed_address, base_contract_id, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (sub_id) DO UPDATE SET
         alias = EXCLUDED.alias,
         muxed_address = EXCLUDED.muxed_address,
         base_contract_id = EXCLUDED.base_contract_id`,
      [agent.subId, agent.alias, agent.muxedAddress, agent.baseContractId, agent.createdAt]
    );
    console.log(`[migrate-agents] migrated sub_id=${agent.subId} alias=${agent.alias}`);
  }

  // Advance sequence past highest migrated sub_id (1017 -> next is 1018).
  await pool.query(`SELECT setval('agents_sub_id_seq', GREATEST((SELECT COALESCE(MAX(sub_id), 1003) FROM agents), 1017) + 1, false)`);

  fs.unlinkSync(agentsJsonPath);
  const dataDir = path.dirname(agentsJsonPath);
  if (fs.existsSync(dataDir) && fs.readdirSync(dataDir).length === 0) {
    fs.rmdirSync(dataDir);
  }
  console.log("[migrate-agents] deleted gateway/.data/agents.json");
}

// Register our own facilitator & vault_mux contract in known_facilitators.
if (env.FACILITATOR_PUBLIC_KEY) {
  await pool.query(
    `INSERT INTO known_facilitators (address, label, protocol, source)
     VALUES ($1, 'VaultMux x402 Facilitator', 'x402', 'vaultmux-env')
     ON CONFLICT (address) DO UPDATE SET label = EXCLUDED.label, protocol = EXCLUDED.protocol, source = EXCLUDED.source`,
    [env.FACILITATOR_PUBLIC_KEY]
  );
}
if (env.VAULT_MUX_CONTRACT_ID) {
  await pool.query(
    `INSERT INTO known_facilitators (address, label, protocol, source)
     VALUES ($1, 'VaultMux CAP-84 Omnibus Vault', 'VaultMux', 'vaultmux-env')
     ON CONFLICT (address) DO UPDATE SET label = EXCLUDED.label, protocol = EXCLUDED.protocol, source = EXCLUDED.source`,
    [env.VAULT_MUX_CONTRACT_ID]
  );
}

const agentsCount = await pool.query("SELECT sub_id::text, alias FROM agents ORDER BY sub_id");
console.log("[migrate-agents] Supabase agents rows:", agentsCount.rows);
const facRows = await pool.query("SELECT address, label, protocol FROM known_facilitators ORDER BY protocol, label");
console.log("[migrate-agents] Supabase known_facilitators rows:", facRows.rows);
await pool.end();
