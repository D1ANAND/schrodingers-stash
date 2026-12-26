import { StrKey } from "@stellar/stellar-sdk";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { readOnChainAgentBalance } from "./vault.js";
import type { AgentRecord, SupportedAsset } from "../types.js";

function getVaultBaseContractId(): string {
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) {
    throw new Error("VAULT_MUX_CONTRACT_ID is not configured with a valid C... contract ID");
  }
  return config.vaultContractId;
}

export function encodeMuxedContractId(baseContractId: string, subId: string | bigint): string {
  const raw = new Uint8Array(40);
  raw.set(StrKey.decodeContract(baseContractId), 0);
  new DataView(raw.buffer).setBigUint64(32, BigInt(subId), false);
  return StrKey.encodeMuxedContract(raw);
}

export function decodeMuxedContractId(muxedAddress: string): { contractId: string; id: bigint } {
  const raw = StrKey.decodeMuxedContract(muxedAddress);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  return {
    contractId: StrKey.encodeContract(raw.slice(0, 32)),
    id: view.getBigUint64(32, false),
  };
}

export function deriveMuxedAddress(subId: string | bigint): string {
  return encodeMuxedContractId(getVaultBaseContractId(), subId);
}

export function getMasterMuxedAddress(): string {
  return deriveMuxedAddress(config.vaultMasterSubId);
}

interface AgentDbRow {
  sub_id: string;
  alias: string;
  muxed_address: string;
  base_contract_id: string;
  created_at: string;
}

function mapRow(
  row: AgentDbRow,
  balances: Record<SupportedAsset, string> = {
    EURC: "0.0000000",
    USDT0: "0.0000000",
    USDC: "0.0000000",
  }
): AgentRecord {
  return {
    alias: row.alias,
    subId: String(row.sub_id),
    muxedAddress: row.muxed_address,
    baseContractId: row.base_contract_id,
    createdAt: new Date(row.created_at).toISOString(),
    balances,
  };
}

/**
 * Register a new tenant/AI agent directly in Supabase Postgres `agents` table.
 * Allocates a unique uint64 `sub_id` from `agents_sub_id_seq` and derives its CAP-84 `W...` strkey.
 */
export async function registerAgent(alias: string): Promise<AgentRecord> {
  const cleanAlias = alias.trim();
  const baseContractId = getVaultBaseContractId();
  const seqRes = await pool.query<{ sub_id: string }>(`SELECT nextval('agents_sub_id_seq')::text AS sub_id`);
  const subId = seqRes.rows[0].sub_id;
  const muxedAddress = encodeMuxedContractId(baseContractId, subId);

  const insertRes = await pool.query<AgentDbRow>(
    `INSERT INTO agents (sub_id, alias, muxed_address, base_contract_id)
     VALUES ($1, $2, $3, $4)
     RETURNING sub_id::text, alias, muxed_address, base_contract_id, created_at`,
    [subId, cleanAlias, muxedAddress, baseContractId]
  );

  return mapRow(insertRes.rows[0]);
}

/**
 * List agents from Supabase Postgres, enriched with live on-chain `vault_mux::get_balance` reads.
 */
export async function listAgents(includeOnChainBalances = true): Promise<AgentRecord[]> {
  const res = await pool.query<AgentDbRow>(
    `SELECT sub_id::text, alias, muxed_address, base_contract_id, created_at
     FROM agents
     ORDER BY sub_id ASC`
  );

  if (!includeOnChainBalances) {
    return res.rows.map((r) => mapRow(r));
  }

  return Promise.all(
    res.rows.map(async (row) => {
      const subId = String(row.sub_id);
      const [EURC, USDT0, USDC] = await Promise.all([
        readOnChainAgentBalance("EURC", subId),
        readOnChainAgentBalance("USDT0", subId),
        readOnChainAgentBalance("USDC", subId),
      ]);
      return mapRow(row, { EURC, USDT0, USDC });
    })
  );
}

export async function getAgentBySubId(subId: string): Promise<AgentRecord | null> {
  const res = await pool.query<AgentDbRow>(
    `SELECT sub_id::text, alias, muxed_address, base_contract_id, created_at
     FROM agents
     WHERE sub_id = $1`,
    [subId]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  const [EURC, USDT0, USDC] = await Promise.all([
    readOnChainAgentBalance("EURC", subId),
    readOnChainAgentBalance("USDT0", subId),
    readOnChainAgentBalance("USDC", subId),
  ]);
  return mapRow(row, { EURC, USDT0, USDC });
}

export async function deleteAgentBySubId(subId: string): Promise<boolean> {
  const res = await pool.query(`DELETE FROM agents WHERE sub_id = $1`, [subId]);
  return (res.rowCount ?? 0) > 0;
}
