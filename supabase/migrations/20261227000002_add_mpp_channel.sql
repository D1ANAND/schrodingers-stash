-- Register deployed Stellar MPP one-way-channel contract and persist latest cumulative commitments.
CREATE TABLE IF NOT EXISTS mpp_channel_commitments (
    channel_id TEXT PRIMARY KEY,
    cumulative_raw NUMERIC(38, 0) NOT NULL DEFAULT 0,
    signature_hex TEXT,
    closed_tx_hash TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO known_facilitators (address, label, protocol, source) VALUES
  (
    'CB26H2XSHK3ZIJXFGSIQ2SSVDDSUWGCNYEESUTJFRZJGOGEPH4CSSV3C',
    'Schrödinger''s Stash MPP One-Way Channel',
    'MPP',
    'https://stellar.expert/explorer/testnet/contract/CB26H2XSHK3ZIJXFGSIQ2SSVDDSUWGCNYEESUTJFRZJGOGEPH4CSSV3C'
  )
ON CONFLICT (address) DO UPDATE SET
  label = EXCLUDED.label,
  protocol = EXCLUDED.protocol,
  source = EXCLUDED.source;
