import {
  Address,
  Asset,
  Contract,
  Keypair,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "../config.js";

export interface WalletAssetHealth {
  asset: "XLM" | "EURC" | "USDC" | "USDT0";
  balance: string;
  hasTrustline: boolean;
  threshold: string;
  lowBalance: boolean;
}

export interface WalletHealthEntry {
  role: "CLIENT" | "FACILITATOR" | "DEPLOYER";
  publicKey: string;
  secretConfigured: boolean;
  existsOnChain: boolean;
  assets: WalletAssetHealth[];
  warnings: string[];
  fundingHint: string;
}

export interface WalletHealthReport {
  checkedAt: string;
  network: string;
  healthy: boolean;
  wallets: WalletHealthEntry[];
  alerts: string[];
}

const THRESHOLDS = {
  XLM: 5.0,
  EURC: 1.0,
  USDC: 1.0,
  USDT0: 1.0,
};

function derivePublicKey(secret: string | undefined, explicitPub: string | undefined): string {
  if (secret && StrKey.isValidEd25519SecretSeed(secret)) {
    return Keypair.fromSecret(secret).publicKey();
  }
  if (explicitPub && StrKey.isValidEd25519PublicKey(explicitPub)) {
    return explicitPub;
  }
  return "";
}

function formatStroops(raw: bigint): string {
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  return `${neg ? "-" : ""}${abs / 10_000_000n}.${(abs % 10_000_000n).toString().padStart(7, "0")}`;
}

async function fetchContractBalance(contractId: string, publicKey: string): Promise<string> {
  if (!contractId || !StrKey.isValidContract(contractId) || !publicKey) return "0.0000000";
  try {
    const server = new rpc.Server(config.rpcUrl);
    const acc = await server.getAccount(publicKey);
    const token = new Contract(contractId);
    const tx = new TransactionBuilder(acc, {
      fee: "100",
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(token.call("balance", new Address(publicKey).toScVal()))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) return "0.0000000";
    return formatStroops(BigInt(scValToNative(sim.result.retval) ?? 0));
  } catch {
    return "0.0000000";
  }
}

/**
 * Direct Soroban RPC fallback used when `horizon-testnet.stellar.org` returns HTTP 500
 * or is temporarily unreachable. Reads live ledger state instead of reporting false 0.00 balances.
 */
async function inspectWalletViaRpc(publicKey: string): Promise<{
  existsOnChain: boolean;
  xlmBal: string;
  eurcBal: string;
  eurcHasTrustline: boolean;
  usdcBal: string;
  usdcHasTrustline: boolean;
  usdt0Bal: string;
} | null> {
  try {
    const server = new rpc.Server(config.rpcUrl);
    const accountId = Keypair.fromPublicKey(publicKey).xdrAccountId();
    const acctKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
    const eurcTlKey = xdr.LedgerKey.trustline(
      new xdr.LedgerKeyTrustLine({
        accountId,
        asset: new Asset("EURC", config.assets.EURC.issuer).toTrustLineXDRObject(),
      })
    );
    const usdcTlKey = xdr.LedgerKey.trustline(
      new xdr.LedgerKeyTrustLine({
        accountId,
        asset: new Asset("USDC", config.assets.USDC.issuer).toTrustLineXDRObject(),
      })
    );
    const res = await server.getLedgerEntries(acctKey, eurcTlKey, usdcTlKey);
    const entries = res.entries ?? [];
    const acctData = entries.find((e) => e.val?.type === "account")?.val;
    if (!acctData || acctData.type !== "account") {
      return {
        existsOnChain: false,
        xlmBal: "0.0000000",
        eurcBal: "0.0000000",
        eurcHasTrustline: false,
        usdcBal: "0.0000000",
        usdcHasTrustline: false,
        usdt0Bal: "0.0000000",
      };
    }
    const xlmBal = formatStroops(BigInt(String(acctData.account.balance ?? 0)));
    const tlEntries = entries.filter((e) => e.val?.type === "trustline");
    let eurcHasTrustline = false;
    let eurcBal = "0.0000000";
    let usdcHasTrustline = false;
    let usdcBal = "0.0000000";
    for (const entry of tlEntries) {
      if (entry.val?.type !== "trustline") continue;
      const tl = entry.val.trustLine;
      const assetObj = tl.asset as { assetCode?: () => Buffer; issuer?: unknown };
      const code =
        tl.asset.type === "assetTypeCreditAlphanum4"
          ? String(tl.asset.alphaNum4.assetCode).replace(/\0/g, "")
          : "";
      void assetObj;
      if (code === "EURC") {
        eurcHasTrustline = true;
        eurcBal = formatStroops(BigInt(String(tl.balance ?? 0)));
      } else if (code === "USDC") {
        usdcHasTrustline = true;
        usdcBal = formatStroops(BigInt(String(tl.balance ?? 0)));
      }
    }
    const usdt0Bal = await fetchContractBalance(config.assets.USDT0.contractId, publicKey);
    return {
      existsOnChain: true,
      xlmBal,
      eurcBal,
      eurcHasTrustline,
      usdcBal,
      usdcHasTrustline,
      usdt0Bal,
    };
  } catch {
    return null;
  }
}

async function inspectWallet(
  role: "CLIENT" | "FACILITATOR" | "DEPLOYER",
  secret: string | undefined,
  explicitPub: string | undefined
): Promise<WalletHealthEntry> {
  const publicKey = derivePublicKey(secret, explicitPub);
  const secretConfigured = Boolean(secret && StrKey.isValidEd25519SecretSeed(secret));
  const warnings: string[] = [];

  if (!publicKey) {
    return {
      role,
      publicKey: "NOT_CONFIGURED",
      secretConfigured: false,
      existsOnChain: false,
      assets: [],
      warnings: [`${role}_PUBLIC_KEY / ${role}_SECRET_KEY is not configured in .env.`],
      fundingHint: "Set valid Stellar Testnet keys in .env.",
    };
  }

  let existsOnChain = false;
  let horizonFailed = false;
  let xlmBal = "0.0000000";
  let eurcBal = "0.0000000";
  let usdcBal = "0.0000000";
  let usdt0Bal = "0.0000000";
  let eurcHasTrustline = false;
  let usdcHasTrustline = false;

  try {
    const resp = await fetch(`${config.horizonUrl}/accounts/${publicKey}`);
    if (resp.ok) {
      existsOnChain = true;
      const data = (await resp.json()) as {
        balances?: Array<{
          asset_type: string;
          asset_code?: string;
          asset_issuer?: string;
          balance: string;
        }>;
      };
      const balances = data.balances ?? [];
      const xlmEntry = balances.find((b) => b.asset_type === "native");
      const eurcEntry = balances.find(
        (b) => b.asset_code === "EURC" && b.asset_issuer === config.assets.EURC.issuer
      );
      const usdcEntry = balances.find(
        (b) => b.asset_code === "USDC" && b.asset_issuer === config.assets.USDC.issuer
      );
      xlmBal = xlmEntry?.balance ?? "0.0000000";
      eurcBal = eurcEntry?.balance ?? "0.0000000";
      eurcHasTrustline = Boolean(eurcEntry);
      usdcBal = usdcEntry?.balance ?? "0.0000000";
      usdcHasTrustline = Boolean(usdcEntry);
      usdt0Bal = await fetchContractBalance(config.assets.USDT0.contractId, publicKey);
    } else if (resp.status === 404) {
      warnings.push(`${role} account ${publicKey} is not funded on Stellar Testnet yet.`);
    } else {
      horizonFailed = true;
    }
  } catch {
    horizonFailed = true;
  }

  // Fallback to live Soroban RPC ledger state if Horizon returns 500 or times out.
  if (horizonFailed) {
    const rpcState = await inspectWalletViaRpc(publicKey);
    if (rpcState) {
      existsOnChain = rpcState.existsOnChain;
      xlmBal = rpcState.xlmBal;
      eurcBal = rpcState.eurcBal;
      eurcHasTrustline = rpcState.eurcHasTrustline;
      usdcBal = rpcState.usdcBal;
      usdcHasTrustline = rpcState.usdcHasTrustline;
      usdt0Bal = rpcState.usdt0Bal;
    } else {
      warnings.push(`Horizon Testnet and Soroban RPC temporarily unavailable for ${role}.`);
    }
  }

  const assets: WalletAssetHealth[] = [
    {
      asset: "XLM",
      balance: xlmBal,
      hasTrustline: true,
      threshold: THRESHOLDS.XLM.toFixed(7),
      lowBalance: Number(xlmBal) < THRESHOLDS.XLM,
    },
    {
      asset: "EURC",
      balance: eurcBal,
      hasTrustline: eurcHasTrustline,
      threshold: THRESHOLDS.EURC.toFixed(7),
      lowBalance: Number(eurcBal) < THRESHOLDS.EURC,
    },
    {
      asset: "USDC",
      balance: usdcBal,
      hasTrustline: usdcHasTrustline,
      threshold: THRESHOLDS.USDC.toFixed(7),
      lowBalance: Number(usdcBal) < THRESHOLDS.USDC,
    },
    {
      asset: "USDT0",
      balance: usdt0Bal,
      hasTrustline: true, // SEP-41 contract token does not require classic trustline
      threshold: THRESHOLDS.USDT0.toFixed(7),
      lowBalance: Number(usdt0Bal) < THRESHOLDS.USDT0,
    },
  ];

  // Skip false low-balance/trustline warnings if both Horizon and RPC were unreachable.
  const unreachable = horizonFailed && !existsOnChain && warnings.length > 0;
  if (!unreachable && Number(xlmBal) < THRESHOLDS.XLM) {
    warnings.push(
      `${role} (${publicKey}) XLM gas is low (${xlmBal} XLM < ${THRESHOLDS.XLM}). Fund via https://friendbot.stellar.org?addr=${publicKey}`
    );
  }

  // Only CLIENT needs EURC/USDC/USDT0 payment balances; DEPLOYER & FACILITATOR only sponsor XLM fees.
  if (!unreachable && role === "CLIENT") {
    if (!secretConfigured) {
      warnings.push(
        `CLIENT_SECRET_KEY is empty in .env — Agent-to-Agent Simulation mode is disabled until restored.`
      );
    }
    if (!eurcHasTrustline) {
      warnings.push(
        `CLIENT (${publicKey}) is missing EURC trustline. Add trustline for issuer ${config.assets.EURC.issuer} in Stellar Lab.`
      );
    } else if (Number(eurcBal) < THRESHOLDS.EURC) {
      warnings.push(
        `CLIENT (${publicKey}) EURC balance is low (${eurcBal} EURC). Fund via https://faucet.circle.com/ (Stellar Testnet).`
      );
    }
    if (!usdcHasTrustline) {
      warnings.push(
        `CLIENT (${publicKey}) is missing USDC trustline. Add trustline for issuer ${config.assets.USDC.issuer} in Stellar Lab.`
      );
    } else if (Number(usdcBal) < THRESHOLDS.USDC) {
      warnings.push(
        `CLIENT (${publicKey}) USDC balance is low (${usdcBal} USDC). Fund via https://faucet.circle.com/ (Stellar Testnet).`
      );
    }
    if (Number(usdt0Bal) < THRESHOLDS.USDT0) {
      warnings.push(
        `CLIENT (${publicKey}) Testnet USDT0 balance is low (${usdt0Bal} USDT0). Mint more using DEPLOYER_SECRET_KEY on ${config.assets.USDT0.contractId}.`
      );
    }
  }

  const fundingHint =
    role === "CLIENT"
      ? `XLM: https://friendbot.stellar.org?addr=${publicKey} | USDC & EURC: https://faucet.circle.com/ (Stellar Testnet)`
      : `XLM gas: https://friendbot.stellar.org?addr=${publicKey}`;

  return {
    role,
    publicKey,
    secretConfigured,
    existsOnChain,
    assets,
    warnings,
    fundingHint,
  };
}

export async function checkAllWalletsHealth(): Promise<WalletHealthReport> {
  const [client, facilitator, deployer] = await Promise.all([
    inspectWallet("CLIENT", config.clientSecretKey, process.env.CLIENT_PUBLIC_KEY),
    inspectWallet("FACILITATOR", config.facilitatorSecretKey, process.env.FACILITATOR_PUBLIC_KEY),
    inspectWallet("DEPLOYER", config.deployerSecretKey, process.env.DEPLOYER_PUBLIC_KEY),
  ]);

  const wallets = [client, facilitator, deployer];
  const alerts = wallets.flatMap((w) => w.warnings);

  return {
    checkedAt: new Date().toISOString(),
    network: config.caip2Network,
    healthy: alerts.length === 0,
    wallets,
    alerts,
  };
}

export async function logStartupWalletCheck(): Promise<void> {
  try {
    const report = await checkAllWalletsHealth();
    if (report.alerts.length > 0) {
      console.warn("\n==================== WALLET HEALTH ALERTS ====================");
      for (const alert of report.alerts) {
        console.warn(`  [WARN] ${alert}`);
      }
      console.warn("==============================================================\n");
    } else {
      console.log("[vaultmux-gateway] All Testnet wallets & trustlines healthy (XLM/EURC/USDC/USDT0).");
    }
  } catch (err) {
    console.warn("[vaultmux-gateway] startup wallet check failed:", (err as Error).message);
  }
}
