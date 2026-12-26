import {
  Address,
  Contract,
  Keypair,
  StrKey,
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
