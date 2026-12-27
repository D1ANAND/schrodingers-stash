import {
  Address,
  Contract,
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { config } from "../config.js";
import type { SupportedAsset } from "../types.js";

function formatStroops(raw: bigint, decimals = 7): string {
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const factor = 10n ** BigInt(decimals);
  return `${negative ? "-" : ""}${abs / factor}.${(abs % factor).toString().padStart(decimals, "0")}`;
}

async function simulateVaultRead(method: string, args: unknown[]): Promise<unknown | null> {
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) {
    return null;
  }
  const readSourcePub =
    (config.deployerSecretKey && StrKey.isValidEd25519SecretSeed(config.deployerSecretKey)
      ? Keypair.fromSecret(config.deployerSecretKey).publicKey()
      : "") ||
    (process.env.DEPLOYER_PUBLIC_KEY && StrKey.isValidEd25519PublicKey(process.env.DEPLOYER_PUBLIC_KEY)
      ? process.env.DEPLOYER_PUBLIC_KEY
      : Keypair.random().publicKey());

  const server = new rpc.Server(config.rpcUrl);
  const acc = await server.getAccount(readSourcePub);
  const vault = new Contract(config.vaultContractId);
  const tx = new TransactionBuilder(acc, {
    fee: "100",
    networkPassphrase: config.networkPassphrase,
  })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .addOperation(vault.call(method, ...(args as any[])))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    return null;
  }
  return scValToNative(sim.result.retval);
}

/**
 * Read real on-chain `vault_mux::get_balance(asset, sub_id)` via Soroban RPC simulation.
 */
export async function readOnChainAgentBalance(
  asset: SupportedAsset,
  subId: string
): Promise<string> {
  const contractId = config.assets[asset].contractId;
  if (!contractId || !StrKey.isValidContract(contractId)) return "0.0000000";
  try {
    const val = await simulateVaultRead("get_balance", [
      new Address(contractId).toScVal(),
      nativeToScVal(BigInt(subId), { type: "u64" }),
    ]);
    return formatStroops(BigInt((val as bigint | number | string | null) ?? 0));
  } catch {
    return "0.0000000";
  }
}

/**
 * Read real on-chain `vault_mux::get_total_liability(asset)` for EURC, USDT0, USDC.
 */
export async function readOnChainVaultLiabilities(): Promise<Record<SupportedAsset, string>> {
  const out: Record<SupportedAsset, string> = {
    EURC: "0.0000000",
    USDT0: "0.0000000",
    USDC: "0.0000000",
  };
  await Promise.all(
    (["EURC", "USDT0", "USDC"] as SupportedAsset[]).map(async (symbol) => {
      const contractId = config.assets[symbol].contractId;
      if (!contractId || !StrKey.isValidContract(contractId)) return;
      try {
        const val = await simulateVaultRead("get_total_liability", [
          new Address(contractId).toScVal(),
        ]);
        out[symbol] = formatStroops(BigInt((val as bigint | number | string | null) ?? 0));
      } catch {
        // leave 0.0000000 on RPC read failure
      }
    })
  );
  return out;
}

/**
 * Read real on-chain token contract balances held directly by `vault_mux`.
 */
export async function readOnChainVaultTokenBalances(): Promise<Record<SupportedAsset, string>> {
  const out: Record<SupportedAsset, string> = {
    EURC: "0.0000000",
    USDT0: "0.0000000",
    USDC: "0.0000000",
  };
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) return out;
  const server = new rpc.Server(config.rpcUrl);
  const sourcePub =
    process.env.DEPLOYER_PUBLIC_KEY && StrKey.isValidEd25519PublicKey(process.env.DEPLOYER_PUBLIC_KEY)
      ? process.env.DEPLOYER_PUBLIC_KEY
      : config.deployerSecretKey && StrKey.isValidEd25519SecretSeed(config.deployerSecretKey)
        ? Keypair.fromSecret(config.deployerSecretKey).publicKey()
        : "";
  if (!sourcePub) return out;

  const acc = await server.getAccount(sourcePub);
  await Promise.all(
    (["EURC", "USDT0", "USDC"] as SupportedAsset[]).map(async (symbol) => {
      const contractId = config.assets[symbol].contractId;
      if (!contractId || !StrKey.isValidContract(contractId)) return;
      try {
        const token = new Contract(contractId);
        const tx = new TransactionBuilder(acc, {
          fee: "100",
          networkPassphrase: config.networkPassphrase,
        })
          .addOperation(token.call("balance", new Address(config.vaultContractId).toScVal()))
          .setTimeout(30)
          .build();
        const sim = await server.simulateTransaction(tx);
        if (rpc.Api.isSimulationSuccess(sim) && sim.result?.retval) {
          out[symbol] = formatStroops(BigInt(scValToNative(sim.result.retval) ?? 0));
        }
      } catch {
        // leave default
      }
    })
  );
  return out;
}

/**
 * Read real on-chain `vault_mux::get_batch_nonce()`.
 */
export async function readOnChainBatchNonce(): Promise<number> {
  try {
    const val = await simulateVaultRead("get_batch_nonce", []);
    if (val === null || val === undefined) return 1;
    return Number(val);
  } catch {
    return 1;
  }
}

function parseDecimalToStroops(decimalStr: string, decimals = 7): bigint {
  const cleaned = decimalStr.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid amount: ${decimalStr}`);
  }
  const [whole, frac = ""] = cleaned.split(".");
  if (frac.length > decimals) {
    throw new Error(`Amount exceeds ${decimals} decimal places`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0"));
}

/**
 * Build and simulate an unsigned **flat** `token.transfer(from, relay, amount)` transaction
 * for Varial browser wallet signing (`signAuthEntry`).
 *
 * Why a 2-step relay instead of asking Varial to sign `deposit_muxed` directly?
 * Varial's current extension XDR parser silently hangs (no popup, no error) on
 * CAP-84 `W...` (`SC_ADDRESS_TYPE_MUXED_CONTRACT`) / nested sub-invocation auth entries,
 * whereas a flat `token.transfer` pops up immediately (same XDR shape as `/`'s x402 flow).
 * After the user's transfer confirms on-chain, `submitSignedVaultTx()` immediately invokes
 * `vault_mux.deposit_muxed(relay, agent_W..., asset, amount)` so the real on-chain vault
 * balance and `virtual_balances[(asset, sub_id)]` are updated.
 */
function getRelayKeypairs(): Keypair[] {
  const kps: Keypair[] = [];
  if (config.facilitatorSecretKey && StrKey.isValidEd25519SecretSeed(config.facilitatorSecretKey)) {
    kps.push(Keypair.fromSecret(config.facilitatorSecretKey));
  }
  if (config.clientSecretKey && StrKey.isValidEd25519SecretSeed(config.clientSecretKey)) {
    kps.push(Keypair.fromSecret(config.clientSecretKey));
  }
  return kps;
}

export async function prepareDepositMuxedTx(params: {
  from: string;
  muxedAddress: string;
  asset: SupportedAsset;
  amount: string;
}): Promise<{
  unsignedTxXdr: string;
  validUntilLedgerSeq: number;
  networkPassphrase: string;
  relayAddress: string;
  mode: "varial-transfer-relay";
}> {
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) {
    throw new Error("VAULT_MUX_CONTRACT_ID is not configured");
  }
  const relayCandidates = getRelayKeypairs();
  if (relayCandidates.length === 0) {
    throw new Error("FACILITATOR_SECRET_KEY or CLIENT_SECRET_KEY is required as the vault relay");
  }
  if (!StrKey.isValidEd25519PublicKey(params.from)) {
    throw new Error("Valid Stellar G... sender address is required");
  }
  if (!StrKey.isValidMuxedContract(params.muxedAddress)) {
    throw new Error("Valid CAP-84 W... muxed address is required");
  }
  const assetContract = config.assets[params.asset]?.contractId;
  if (!assetContract || !StrKey.isValidContract(assetContract)) {
    throw new Error(`${params.asset} contract ID is not configured`);
  }

  const amountRaw = parseDecimalToStroops(params.amount, 7);
  if (amountRaw <= 0n) {
    throw new Error("Deposit amount must be greater than 0");
  }

  // Pick FACILITATOR first; fall back to CLIENT if the user connected FACILITATOR in Varial.
  const relayKp = relayCandidates.find((kp) => kp.publicKey() !== params.from);
  if (!relayKp) {
    throw new Error("Sender wallet cannot match the backend relay address");
  }

  const server = new rpc.Server(config.rpcUrl);
  const [account, latest] = await Promise.all([
    server.getAccount(relayKp.publicKey()),
    server.getLatestLedger(),
  ]);
  const tokenContract = new Contract(assetContract);

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      tokenContract.call(
        "transfer",
        new Address(params.from).toScVal(),
        new Address(relayKp.publicKey()).toScVal(),
        nativeToScVal(amountRaw, { type: "i128" })
      )
    )
    .setTimeout(180)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(
      `Deposit transfer simulation failed (ensure wallet has ${params.asset} trustline & balance): ${sim.error}`
    );
  }

  const prepared = rpc.assembleTransaction(tx, sim).build();
  return {
    unsignedTxXdr: prepared.toXDR(),
    validUntilLedgerSeq: latest.sequence + 36,
    networkPassphrase: config.networkPassphrase,
    relayAddress: relayKp.publicKey(),
    mode: "varial-transfer-relay",
  };
}

async function sendAndConfirm(
  server: rpc.Server,
  tx: Transaction,
  label: string
): Promise<{ hash: string; ledger: number }> {
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    throw new Error(
      `${label} broadcast rejected (${sent.status})${sent.errorResult ? `: ${sent.errorResult.toXDR("base64")}` : ""}`
    );
  }
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await server.getTransaction(sent.hash);
    if (status.status === "SUCCESS") {
      return { hash: sent.hash, ledger: status.ledger };
    }
    if (status.status === "FAILED") {
      throw new Error(`${label} failed on-chain: ${sent.hash}`);
    }
  }
  return { hash: sent.hash, ledger: 0 };
}

/**
 * 1. Verifies the Varial-signed `token.transfer(from, relay, amount)` matches the requested
 *    asset, amount, and relay address.
 * 2. Co-signs the outer envelope with `CLIENT_SECRET_KEY` and confirms the user transfer on-chain.
 * 3. Immediately invokes `vault_mux.deposit_muxed(relay, muxedAddress, asset, amount)` on-chain
 *    to credit the tenant's isolated `virtual_balances[(asset, sub_id)]`.
 */
export async function submitSignedVaultTx(params: {
  signedXdr: string;
  muxedAddress: string;
  asset: SupportedAsset;
  amount: string;
}): Promise<{
  txHash: string;
  transferTxHash: string;
  ledgerSequence: number;
  explorerUrl: string;
  transferExplorerUrl: string;
}> {
  const relayCandidates = getRelayKeypairs();
  if (relayCandidates.length === 0) {
    throw new Error("FACILITATOR_SECRET_KEY or CLIENT_SECRET_KEY is required to relay deposit_muxed");
  }
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) {
    throw new Error("VAULT_MUX_CONTRACT_ID is not configured");
  }
  if (!StrKey.isValidMuxedContract(params.muxedAddress)) {
    throw new Error("Valid CAP-84 W... muxed address is required");
  }
  const assetContract = config.assets[params.asset]?.contractId;
  if (!assetContract || !StrKey.isValidContract(assetContract)) {
    throw new Error(`${params.asset} contract ID is not configured`);
  }
  const amountRaw = parseDecimalToStroops(params.amount, 7);
  if (amountRaw <= 0n) {
    throw new Error("Deposit amount must be greater than 0");
  }

  const server = new rpc.Server(config.rpcUrl);
  const transferTx = new Transaction(params.signedXdr, config.networkPassphrase);

  // Strictly verify the signed transaction transfers the exact asset & amount to one of our relays.
  const op = transferTx.operations[0];
  if (!op || op.type !== "invokeHostFunction" || op.func?.type !== "hostFunctionTypeInvokeContract") {
    throw new Error("Signed transaction must be a single token.transfer invokeHostFunction call");
  }
  const invoke = op.func.invokeContract;
  const calledContract = Address.fromScAddress(invoke.contractAddress).toString();
  const calledFn = String(invoke.functionName);
  if (calledContract !== assetContract || calledFn !== "transfer") {
    throw new Error(`Unexpected contract call (${calledContract}.${calledFn})`);
  }
  const destAddr = String(scValToNative(invoke.args[1]));
  const transferAmount = BigInt(String(scValToNative(invoke.args[2])));
  const relayKp = relayCandidates.find((kp) => kp.publicKey() === destAddr);
  if (!relayKp || transferAmount !== amountRaw) {
    throw new Error("Signed transfer destination or amount does not match deposit request");
  }

  // Step 1: Confirm user's Varial-authorized token transfer to the relay on-chain.
  transferTx.sign(relayKp);
  const step1 = await sendAndConfirm(server, transferTx, "User token transfer");

  // Step 2: Immediately deposit those exact tokens into vault_mux via deposit_muxed.
  const relayAccount = await server.getAccount(relayKp.publicKey());
  const vault = new Contract(config.vaultContractId);
  const depositTx = new TransactionBuilder(relayAccount, {
    fee: "100000",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      vault.call(
        "deposit_muxed",
        new Address(relayKp.publicKey()).toScVal(),
        new Address(params.muxedAddress).toScVal(),
        new Address(assetContract).toScVal(),
        nativeToScVal(amountRaw, { type: "i128" })
      )
    )
    .setTimeout(180)
    .build();

  const sim = await server.simulateTransaction(depositTx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(
      `User transfer succeeded (${step1.hash}), but deposit_muxed simulation failed: ${sim.error}`
    );
  }
  const preparedDeposit = rpc.assembleTransaction(depositTx, sim).build();
  preparedDeposit.sign(relayKp);
  const step2 = await sendAndConfirm(server, preparedDeposit, "deposit_muxed");

  return {
    txHash: step2.hash,
    transferTxHash: step1.hash,
    ledgerSequence: step2.ledger || step1.ledger,
    explorerUrl: `https://horizon-testnet.stellar.org/transactions/${step2.hash}`,
    transferExplorerUrl: `https://horizon-testnet.stellar.org/transactions/${step1.hash}`,
  };
}
