-- VaultMux Lean Free-Tier Schema (Supabase Postgres)
-- Strict scope: only essential tables (agents, indexed_transactions, indexer_state, known_facilitators).
-- No Supabase Storage, Edge Functions, or Realtime broadcasts required.

CREATE TABLE IF NOT EXISTS agents (
    sub_id BIGINT PRIMARY KEY,
    alias TEXT NOT NULL,
    muxed_address TEXT NOT NULL UNIQUE,
    base_contract_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE SEQUENCE IF NOT EXISTS agents_sub_id_seq START WITH 1004 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS indexer_state (
    cursor_key TEXT PRIMARY KEY,
    last_ledger BIGINT NOT NULL DEFAULT 0,
    last_cursor TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS indexed_transactions (
    id BIGSERIAL PRIMARY KEY,
    tx_hash TEXT NOT NULL,
    event_index INTEGER NOT NULL DEFAULT 0,
    ledger_sequence BIGINT NOT NULL,
    ledger_closed_at TIMESTAMPTZ NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('x402', 'MPP', 'VaultMux')),
    confidence TEXT NOT NULL CHECK (confidence IN ('verified', 'heuristic')),
    event_type TEXT NOT NULL,
    asset_symbol TEXT NOT NULL,
    asset_contract TEXT NOT NULL,
    amount_raw NUMERIC(38, 0) NOT NULL,
    amount_decimal NUMERIC(24, 7) NOT NULL,
    from_address TEXT,
    to_address TEXT,
    to_muxed_address TEXT,
    sub_id TEXT,
    fee_payer TEXT,
    batch_id TEXT,
    mldsa_verified BOOLEAN NOT NULL DEFAULT FALSE,
    raw_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tx_hash, event_index)
);

CREATE INDEX IF NOT EXISTS idx_tx_protocol ON indexed_transactions(protocol);
CREATE INDEX IF NOT EXISTS idx_tx_asset ON indexed_transactions(asset_symbol);
CREATE INDEX IF NOT EXISTS idx_tx_confidence ON indexed_transactions(confidence);
CREATE INDEX IF NOT EXISTS idx_tx_sub_id ON indexed_transactions(sub_id);
CREATE INDEX IF NOT EXISTS idx_tx_ledger ON indexed_transactions(ledger_sequence DESC);
CREATE INDEX IF NOT EXISTS idx_tx_closed_at ON indexed_transactions(ledger_closed_at DESC);

CREATE TABLE IF NOT EXISTS known_facilitators (
    address TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('x402', 'MPP', 'VaultMux')),
    source TEXT NOT NULL DEFAULT 'registry',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Real verified public x402.org (Coinbase) Stellar Testnet facilitator signing addresses
-- fetched directly from https://x402.org/facilitator/supported (2026-12-26).
INSERT INTO known_facilitators (address, label, protocol, source) VALUES
  ('GC6CSXBV4C6RL3HEDTW57KXYXSSXKAWKGYDEOSATXM3XNKXSR2VRYN3K', 'x402.org (Coinbase) Stellar Signer #1', 'x402', 'https://x402.org/facilitator/supported'),
  ('GC5OLUZ4WANPN6VT7YGTK2SRMZG762KOVKJXHWIO4K57UBASO2FMNRET', 'x402.org (Coinbase) Stellar Signer #2', 'x402', 'https://x402.org/facilitator/supported')
ON CONFLICT (address) DO UPDATE SET
  label = EXCLUDED.label,
  protocol = EXCLUDED.protocol,
  source = EXCLUDED.source;
