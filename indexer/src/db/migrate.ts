import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.js";
import { config } from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations(): Promise<void> {
  const distSchema = path.resolve(__dirname, "schema.sql");
  const srcSchema = path.resolve(__dirname, "../../src/db/schema.sql");
  const schemaPath = fs.existsSync(distSchema) ? distSchema : srcSchema;
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);

  if (config.facilitatorAddress) {
    await pool.query(
      `INSERT INTO known_facilitators (address, label, protocol, source)
       VALUES ($1, $2, 'x402', 'vaultmux-env')
       ON CONFLICT (address) DO UPDATE SET label = EXCLUDED.label, source = EXCLUDED.source`,
      [config.facilitatorAddress, "VaultMux x402 Facilitator"]
    );
  }
  if (config.vaultContractId) {
    await pool.query(
      `INSERT INTO known_facilitators (address, label, protocol, source)
       VALUES ($1, $2, 'VaultMux', 'vaultmux-env')
       ON CONFLICT (address) DO UPDATE SET label = EXCLUDED.label, source = EXCLUDED.source`,
      [config.vaultContractId, "VaultMux CAP-84 Omnibus Vault"]
    );
  }
}

if (process.argv[1] && process.argv[1].endsWith("migrate.ts")) {
  runMigrations()
    .then(() => {
      console.log("[indexer] migrations applied successfully");
      return pool.end();
    })
    .catch((err) => {
      console.error("[indexer] migration failed:", err);
      process.exit(1);
    });
}
