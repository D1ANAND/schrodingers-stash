-- Add OpenZeppelin Channels official Stellar Testnet x402 signer to known_facilitators.
INSERT INTO known_facilitators (address, label, protocol, source) VALUES
  ('GCNJB6V5YIODDSSCWXZ2VOKMRPRVZ2V723RRQS6STXE6NWTGVOJY35CN', 'OpenZeppelin Channels Testnet', 'x402', 'https://channels.openzeppelin.com/x402/testnet')
ON CONFLICT (address) DO UPDATE SET
  label = EXCLUDED.label,
  protocol = EXCLUDED.protocol,
  source = EXCLUDED.source;
