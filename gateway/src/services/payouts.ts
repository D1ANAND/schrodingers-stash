import crypto from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  Address,
  Contract,
  Keypair,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "../config.js";
import { readOnChainBatchNonce } from "./vault.js";
import type { PayoutRecipientInput, TwoPassSimulationResult } from "../types.js";

const MLDSA65_PUBKEY_BYTES = 1952;
const MLDSA65_SIGNATURE_BYTES = 3309;

function getMldsaKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array } {
  if (
    config.mldsaPublicKeyHex.length !== MLDSA65_PUBKEY_BYTES * 2 ||
    config.mldsaSecretKeyHex.length === 0
  ) {
    throw new Error(
      "MLDSA65_PUBLIC_KEY_HEX / MLDSA65_SECRET_KEY_HEX is missing or invalid in .env (expected 1,952-byte FIPS 204 pubkey)."
    );
  }
  return {
    publicKey: Buffer.from(config.mldsaPublicKeyHex, "hex"),
    secretKey: Buffer.from(config.mldsaSecretKeyHex, "hex"),
  };
}

function toStroops(decimalAmount: string): bigint {
  const num = Number(decimalAmount);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid payout amount: ${decimalAmount}`);
  }
  return BigInt(Math.round(num * 10_000_000));
}

function buildBatchScVal(payouts: PayoutRecipientInput[]) {
  return xdr.ScVal.scvVec(
    payouts.map((p) => {
      const assetContract = config.assets[p.asset].contractId;
      if (!assetContract || !StrKey.isValidContract(assetContract)) {
        throw new Error(`${p.asset}_CONTRACT_ID is not configured`);
      }
      return nativeToScVal(
        {
          amount: toStroops(p.amount),
          asset: new Address(assetContract).toScVal(),
          recipient: new Address(p.recipient).toScVal(),
          sub_id: BigInt(p.subId || "1001"),
        },
        {
          type: {
            amount: ["symbol", "i128"],
            asset: ["symbol", "address"],
            recipient: ["symbol", "address"],
            sub_id: ["symbol", "u64"],
          },
        }
      );
    })
  );
}

/**
 * Compute Soroban `signature_payload` (SHA-256 of HashIdPreimageSorobanAuthorization),
 * sign with FIPS 204 ML-DSA-65 (3,309 bytes), and attach `AccountSignature::MlDsa65(BytesN<3309>)`.
 */
function signPqAuthEntries(
  authEntries: xdr.SorobanAuthorizationEntry[],
  validUntilLedgerSeq: number,
  pqSecretKey: Uint8Array
): {
  signedEntries: xdr.SorobanAuthorizationEntry[];
  payloadDigestHex: string;
  mldsaSigBytes: number;
} {
  const networkId = hash(Buffer.from(config.networkPassphrase, "utf8"));
  let payloadDigestHex = "";
  let mldsaSigBytes = 0;

  const signedEntries = authEntries.map((entry) => {
    const creds = entry.credentials;
    if (
      creds.type !== "sorobanCredentialsAddress" &&
      creds.type !== "sorobanCredentialsAddressV2"
    ) {
      return entry;
    }

    const addrCreds =
      creds.type === "sorobanCredentialsAddress" ? creds.address : creds.addressV2;
    const signerAddr = Address.fromScAddress(addrCreds.address).toString();
    if (signerAddr !== config.pqControllerContractId) {
      return entry;
    }

    const preimage =
      creds.type === "sorobanCredentialsAddressV2"
        ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
            new xdr.HashIdPreimageSorobanAuthorizationWithAddress({
              networkId,
              nonce: addrCreds.nonce,
              invocation: entry.rootInvocation,
              address: addrCreds.address,
              signatureExpirationLedger: validUntilLedgerSeq,
            })
          )
        : xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
            new xdr.HashIdPreimageSorobanAuthorization({
              networkId,
              nonce: addrCreds.nonce,
              signatureExpirationLedger: validUntilLedgerSeq,
              invocation: entry.rootInvocation,
            })
          );

    const payloadDigest = hash(preimage.toXDR());
    const sig = ml_dsa65.sign(payloadDigest, pqSecretKey);
    if (sig.length !== MLDSA65_SIGNATURE_BYTES) {
      throw new Error(`Unexpected ML-DSA-65 signature length: ${sig.length}`);
    }

    // Rust enum: `AccountSignature::MlDsa65(BytesN<3309>)` -> scvVec([Symbol("MlDsa65"), Bytes(3309)])
    const sigScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("MlDsa65"),
      xdr.ScVal.scvBytes(Buffer.from(sig)),
    ]);

    const newAddrCreds = new xdr.SorobanAddressCredentials({
      address: addrCreds.address,
      nonce: addrCreds.nonce,
      signatureExpirationLedger: validUntilLedgerSeq,
      signature: sigScVal,
    });

    payloadDigestHex = Buffer.from(payloadDigest).toString("hex");
    mldsaSigBytes = sig.length;

    const newCredentials =
      creds.type === "sorobanCredentialsAddressV2"
        ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(newAddrCreds)
        : xdr.SorobanCredentials.sorobanCredentialsAddress(newAddrCreds);

    return new xdr.SorobanAuthorizationEntry({
      credentials: newCredentials,
      rootInvocation: entry.rootInvocation,
    });
  });

  return { signedEntries, payloadDigestHex, mldsaSigBytes };
}

function buildPreparedTxWithSignedAuth(
  feePayerAccount: Awaited<ReturnType<rpc.Server["getAccount"]>>,
  batchIdBuf: Buffer,
  payouts: PayoutRecipientInput[],
  deadlineMs: number,
  nonce: number,
  signedAuthEntries: xdr.SorobanAuthorizationEntry[]
) {
  const vault = new Contract(config.vaultContractId);
  const rawOp = vault.call(
    "execute_batch_payout",
    nativeToScVal(batchIdBuf, { type: "bytes" }),
    buildBatchScVal(payouts),
    nativeToScVal(BigInt(deadlineMs), { type: "u64" }),
    nativeToScVal(BigInt(nonce), { type: "u64" })
  );
  const opXdr = xdr.Operation.fromXDR(rawOp.toXDR());
  const finalOp =
    opXdr.body.type === "invokeHostFunction"
      ? new xdr.Operation({
          sourceAccount: opXdr.sourceAccount,
          body: xdr.OperationBody.invokeHostFunction(
            new xdr.InvokeHostFunctionOp({
              hostFunction: opXdr.body.invokeHostFunctionOp.hostFunction,
              auth: signedAuthEntries,
            })
          ),
        })
      : opXdr;

  return new TransactionBuilder(feePayerAccount, {
    fee: "100000",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(finalOp as unknown as Parameters<TransactionBuilder["addOperation"]>[0])
    .setTimeout(60)
    .build();
}

/**
 * Perform the mandatory Protocol 30 **real** two-pass Soroban simulation for ML-DSA-65 smart accounts.
 * ZERO local/mock fallback: if simulation fails (e.g., vault empty or RPC error), throws the real error.
 */
export async function simulateTwoPassMldsaBatch(
  payouts: PayoutRecipientInput[]
): Promise<{
  simulation: TwoPassSimulationResult;
  signedTxXdr: string;
  batchIdBuf: Buffer;
  nonce: number;
  deadlineMs: number;
}> {
  if (payouts.length === 0 || payouts.length > 10) {
    throw new Error("Batch size must be between 1 and 10 recipients");
  }
  if (!config.vaultContractId || !StrKey.isValidContract(config.vaultContractId)) {
    throw new Error("VAULT_MUX_CONTRACT_ID is not configured");
  }
  if (!config.pqControllerContractId || !StrKey.isValidContract(config.pqControllerContractId)) {
    throw new Error("PQ_CONTROLLER_CONTRACT_ID is not configured");
  }
  if (!config.deployerSecretKey || !StrKey.isValidEd25519SecretSeed(config.deployerSecretKey)) {
    throw new Error("DEPLOYER_SECRET_KEY is required as the Ed25519 outer fee-payer");
  }

  const pqKeys = getMldsaKeypair();
  const nonce = await readOnChainBatchNonce();
  const batchIdBuf = crypto.randomBytes(32);
  const batchIdHex = batchIdBuf.toString("hex");
  const deadlineMs = Date.now() + 120_000;

  const server = new rpc.Server(config.rpcUrl);
  const feePayer = Keypair.fromSecret(config.deployerSecretKey);
  const sourceAccount = await server.getAccount(feePayer.publicKey());
  const latestLedger = await server.getLatestLedger();
  const validUntilLedgerSeq = latestLedger.sequence + 30;
  const vault = new Contract(config.vaultContractId);

  // PASS 1: simulate without ML-DSA signature to discover auth entries & nonce
  const pass1Tx = new TransactionBuilder(sourceAccount, {
    fee: "100000",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      vault.call(
        "execute_batch_payout",
        nativeToScVal(batchIdBuf, { type: "bytes" }),
        buildBatchScVal(payouts),
        nativeToScVal(BigInt(deadlineMs), { type: "u64" }),
        nativeToScVal(BigInt(nonce), { type: "u64" })
      )
    )
    .setTimeout(60)
    .build();

  const pass1Sim = await server.simulateTransaction(pass1Tx);
  if (!rpc.Api.isSimulationSuccess(pass1Sim)) {
    throw new Error(
      `Pass 1 Soroban simulation failed: ${rpc.Api.isSimulationError(pass1Sim) ? pass1Sim.error : "RESTORE_REQUIRED"}`
    );
  }

  const pass1Res = pass1Sim.transactionData.build().resources;
  const pass1Cpu = Number(pass1Res.instructions);
  const pass1Mem = Number(pass1Res.diskReadBytes) + Number(pass1Res.writeBytes);

  const rawAuthEntries = pass1Sim.result?.auth ?? [];
  if (rawAuthEntries.length === 0) {
    throw new Error("Pass 1 simulation returned no auth entries for pq_controller");
  }

  // SIGN: Sign exact Soroban auth preimage digest with native FIPS 204 ML-DSA-65 (3,309 bytes)
  const { signedEntries, payloadDigestHex, mldsaSigBytes } = signPqAuthEntries(
    rawAuthEntries,
    validUntilLedgerSeq,
    pqKeys.secretKey
  );
  if (!payloadDigestHex || mldsaSigBytes !== MLDSA65_SIGNATURE_BYTES) {
    throw new Error(
      `Failed to sign pq_controller (${config.pqControllerContractId}) auth entry with ML-DSA-65`
    );
  }

  // PASS 2: re-simulate WITH the real 3,309-byte ML-DSA-65 signature attached
  // so Soroban includes the native CAP-87 ml_dsa_65_verify CPU/mem budget.
  const freshAccount = await server.getAccount(feePayer.publicKey());
  const pass2UnsignedTx = buildPreparedTxWithSignedAuth(
    freshAccount,
    batchIdBuf,
    payouts,
    deadlineMs,
    nonce,
    signedEntries
  );

  const pass2Sim = await server.simulateTransaction(pass2UnsignedTx);
  if (!rpc.Api.isSimulationSuccess(pass2Sim)) {
    throw new Error(
      `Pass 2 Soroban simulation (with CAP-87 ML-DSA-65 verification) failed: ${
        rpc.Api.isSimulationError(pass2Sim) ? pass2Sim.error : "RESTORE_REQUIRED"
      }`
    );
  }

  const pass2Res = pass2Sim.transactionData.build().resources;
  const pass2Cpu = Number(pass2Res.instructions);
  const pass2Mem = Number(pass2Res.diskReadBytes) + Number(pass2Res.writeBytes);

  // Add Soroban resource headroom so persistent quarantine writes / TTL bumps never trip
  // `resource_limit_exceeded` (e.g., tx 38ba2006 needed 2,204 writeBytes vs 1,980 simulated).
  const paddedWriteBytes = Number(pass2Res.writeBytes) + 2048;
  const paddedCpu = Number(pass2Res.instructions) + 500_000;
  const paddedResourceFee = BigInt(pass2Sim.minResourceFee) + 50_000n;
  const paddedData = new SorobanDataBuilder(pass2Sim.transactionData.build())
    .setResources(paddedCpu, Number(pass2Res.diskReadBytes), paddedWriteBytes)
    .setResourceFee(paddedResourceFee.toString());
  const paddedSim = {
    ...pass2Sim,
    transactionData: paddedData,
    minResourceFee: paddedResourceFee.toString(),
  };
  const assembledTx = rpc.assembleTransaction(pass2UnsignedTx, paddedSim).build();

  const totalPqBytes = pqKeys.publicKey.length + mldsaSigBytes;
  return {
    simulation: {
      batchId: batchIdHex,
      nonce,
      deadlineMs,
      pass1AuthPayloadHex: payloadDigestHex,
      pass1CpuInsns: pass1Cpu,
      pass1MemBytes: pass1Mem,
      pass2CpuInsns: pass2Cpu,
      pass2MemBytes: pass2Mem,
      mldsaPublicKeyBytes: pqKeys.publicKey.length,
      mldsaSignatureBytes: mldsaSigBytes,
      totalPqPayloadBytes: totalPqBytes,
      envelopeBase64: assembledTx.toXDR(),
      minResourceFee: pass2Sim.minResourceFee,
      recipientCount: payouts.length,
      liveSimulated: true,
    },
    signedTxXdr: assembledTx.toXDR(),
    batchIdBuf,
    nonce,
    deadlineMs,
  };
}

/**
 * Execute a real ML-DSA-65 authorized `execute_batch_payout` transaction on Stellar Testnet:
 *   1. Two-pass Soroban simulation (native CAP-87 ML-DSA-65 verification inside __check_auth).
 *   2. Sign outer transaction envelope with DEPLOYER_SECRET_KEY (Ed25519 fee-payer).
 *   3. Submit via `sendTransaction` and poll `getTransaction` until confirmed on-chain.
 */
export async function executeMldsaBatchOnChain(payouts: PayoutRecipientInput[]): Promise<{
  batchId: string;
  txHash: string;
  ledgerSequence: number;
  nonce: number;
  recipientCount: number;
  totalPqPayloadBytes: number;
  pass1CpuInsns: number;
  pass2CpuInsns: number;
  minResourceFee: string;
  mldsaVerified: true;
  status: "settled";
  explorerUrl: string;
}> {
  const { simulation, signedTxXdr } = await simulateTwoPassMldsaBatch(payouts);
  const server = new rpc.Server(config.rpcUrl);
  const feePayer = Keypair.fromSecret(config.deployerSecretKey);

  const tx = TransactionBuilder.fromXDR(signedTxXdr, config.networkPassphrase);
  tx.sign(feePayer);

  const sendRes = await server.sendTransaction(tx);
  if (sendRes.status === "ERROR") {
    throw new Error(`sendTransaction rejected: ${JSON.stringify(sendRes.errorResult)}`);
  }

  let pollRes = await server.getTransaction(sendRes.hash);
  for (let i = 0; i < 30 && pollRes.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    pollRes = await server.getTransaction(sendRes.hash);
  }
  if (pollRes.status !== "SUCCESS") {
    throw new Error(`execute_batch_payout tx ${sendRes.hash} ended with status ${pollRes.status}`);
  }

  return {
    batchId: simulation.batchId,
    txHash: sendRes.hash,
    ledgerSequence: pollRes.ledger,
    nonce: simulation.nonce,
    recipientCount: payouts.length,
    totalPqPayloadBytes: simulation.totalPqPayloadBytes,
    pass1CpuInsns: simulation.pass1CpuInsns,
    pass2CpuInsns: simulation.pass2CpuInsns,
    minResourceFee: simulation.minResourceFee,
    mldsaVerified: true,
    status: "settled",
    explorerUrl: `https://horizon-testnet.stellar.org/transactions/${sendRes.hash}`,
  };
}
