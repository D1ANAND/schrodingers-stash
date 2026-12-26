import pg from "pg";
import { config } from "../config.js";

const { Pool } = pg;

function shouldUseSsl(url: string): boolean {
  return url.includes("supabase.com") || url.includes("sslmode=require");
}

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 5, // Keep connections lean for Supabase Free Tier session pooler
  idleTimeoutMillis: 30_000,
  ssl: shouldUseSsl(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
});

export async function checkDbHealth(): Promise<boolean> {
  const res = await pool.query("SELECT 1 AS ok");
  return res.rows[0]?.ok === 1;
}
