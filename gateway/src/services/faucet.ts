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

const MIN_BALANCE_STROOPS = 1_000_000n; // 0.1000000 USDT0 (7 decimals)
const DRIP_AMOUNT_STROOPS = 100_000_000n; // 10.0000000 USDT0 (7 decimals)
const COOLDOWN_MS = 60_000;

const lastMintByAddress = new Map<string, number>();

export interface Usdt0FaucetResult {
  funded: boolean;
  reason?: "sufficient_balance" | "cooldown";
  address: string;
  previousBalance: string;
  amount: string;
  txHash?: string;
  explorerUrl?: string;
}

function formatStroops(raw: bigint): string {
  const unit = 10_000_000n;
  const whole = raw / unit;
  const frac = (raw % unit).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}

async function readUsdt0BalanceRaw(server: rpc.Server, address: string): Promise<bigint> {
  const usdt0Id = config.assets.USDT0.contractId;
  const deployerKp = Keypair.fromSecret(config.deployerSecretKey);
  const simAccount = await server.getAccount(deployerKp.publicKey());
  const token = new Contract(usdt0Id);
  const tx = new TransactionBuilder(simAccount, {
    fee: "100",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(token.call("balance", new Address(address).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error("Failed to simulate Testnet USDT0 balance check");
  }
  return BigInt(scValToNative(sim.result.retval) ?? 0);
}

/**
 * Testnet-only auto-faucet for SEP-41 USDT0.
 * Checks the caller's USDT0 balance; if it is strictly below 0.1 USDT0,
 * mints 10.0 USDT0 from DEPLOYER_SECRET_KEY (admin) on Stellar Testnet.
 */
export async function maybeDripTestnetUsdt0(address: string): Promise<Usdt0FaucetResult> {
  if (config.caip2Network !== "stellar:testnet") {
    throw new Error("Testnet USDT0 auto-faucet is disabled outside stellar:testnet.");
  }
  if (!StrKey.isValidEd25519PublicKey(address)) {
    throw new Error("Invalid Stellar G... public key address.");
  }
  if (!config.deployerSecretKey || !StrKey.isValidEd25519SecretSeed(config.deployerSecretKey)) {
    throw new Error("DEPLOYER_SECRET_KEY is not configured on the gateway.");
  }
  const usdt0Id = config.assets.USDT0.contractId;
  if (!usdt0Id || !StrKey.isValidContract(usdt0Id)) {
    throw new Error("USDT0_CONTRACT_ID is not configured on the gateway.");
  }

  const now = Date.now();
  const last = lastMintByAddress.get(address) ?? 0;
  if (now - last < COOLDOWN_MS) {
    return {
      funded: false,
      reason: "cooldown",
      address,
      previousBalance: "0.0000000",
      amount: "0.0000000",
    };
  }

  const server = new rpc.Server(config.rpcUrl);
  const currentRaw = await readUsdt0BalanceRaw(server, address);
  const previousBalance = formatStroops(currentRaw);

  if (currentRaw >= MIN_BALANCE_STROOPS) {
    return {
      funded: false,
      reason: "sufficient_balance",
      address,
      previousBalance,
      amount: "0.0000000",
    };
  }

  // Reserve cooldown slot before sending to avoid concurrent duplicate mints.
  lastMintByAddress.set(address, now);
  try {
    const deployerKp = Keypair.fromSecret(config.deployerSecretKey);
    const deployerAccount = await server.getAccount(deployerKp.publicKey());
    const token = new Contract(usdt0Id);

    const mintTx = new TransactionBuilder(deployerAccount, {
      fee: "10000",
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(
        token.call(
          "mint",
          new Address(address).toScVal(),
          nativeToScVal(DRIP_AMOUNT_STROOPS, { type: "i128" })
        )
      )
      .setTimeout(60)
      .build();

    const sim = await server.simulateTransaction(mintTx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`USDT0 mint simulation failed: ${sim.error}`);
    }

    const assembled = rpc.assembleTransaction(mintTx, sim).build();
    assembled.sign(deployerKp);

    const sent = await server.sendTransaction(assembled);
    if (sent.status === "ERROR") {
      throw new Error(`USDT0 mint rejected by Testnet RPC: ${sent.status}`);
    }

    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const status = await server.getTransaction(sent.hash);
      if (status.status === "SUCCESS") {
        return {
          funded: true,
          address,
          previousBalance,
          amount: formatStroops(DRIP_AMOUNT_STROOPS),
          txHash: sent.hash,
          explorerUrl: `https://horizon-testnet.stellar.org/transactions/${sent.hash}`,
        };
      }
      if (status.status === "FAILED") {
        throw new Error(`USDT0 mint transaction failed on-chain: ${sent.hash}`);
      }
    }

    return {
      funded: true,
      address,
      previousBalance,
      amount: formatStroops(DRIP_AMOUNT_STROOPS),
      txHash: sent.hash,
      explorerUrl: `https://horizon-testnet.stellar.org/transactions/${sent.hash}`,
    };
  } catch (err) {
    lastMintByAddress.delete(address);
    throw err;
  }
}
