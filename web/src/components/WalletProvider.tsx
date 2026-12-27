"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import * as varialSdk from "@stellar/varial-sdk";
import { GATEWAY_URL } from "@/lib/api";

export interface FaucetNotice {
  tone: "info" | "mint" | "error";
  message: string;
  txHash?: string;
  explorerUrl?: string;
}

const USDT0_CONTRACT_ID =
  process.env.NEXT_PUBLIC_USDT0_CONTRACT_ID ||
  "CDU4OV5JPMHLH2EX6GRYBKZAI24H6Y4PYDKMQQTZZIWK7UAW423MH5C7";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

interface WalletContextValue {
  walletAddress: string | null;
  connecting: boolean;
  addingToken: boolean;
  walletError: string | null;
  tokenNotice: string | null;
  faucetNotice: FaucetNotice | null;
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  connectWallet: () => Promise<boolean>;
  addUsdt0Token: () => Promise<void>;
  disconnectWallet: () => void;
  clearWalletError: () => void;
  clearFaucetNotice: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [addingToken, setAddingToken] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [tokenNotice, setTokenNotice] = useState<string | null>(null);
  const [faucetNotice, setFaucetNotice] = useState<FaucetNotice | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const checkAndDripUsdt0 = useCallback(async (address: string) => {
    setFaucetNotice({
      tone: "info",
      message: "Checking Testnet USDT0 balance for your connected Varial wallet…",
    });
    try {
      const res = await fetch(`${GATEWAY_URL}/api/v1/faucet/usdt0`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `USDT0 faucet check failed (${res.status})`);
      }
      if (data.funded) {
        setFaucetNotice({
          tone: "mint",
          message: `Funded ${data.amount} Testnet USDT0 to your Varial wallet (previous balance: ${data.previousBalance}).`,
          txHash: data.txHash,
          explorerUrl: data.explorerUrl,
        });
      } else {
        setFaucetNotice(null);
      }
    } catch (err) {
      setFaucetNotice({
        tone: "error",
        message: `Testnet USDT0 auto-faucet skipped: ${(err as Error).message}`,
      });
    }
  }, []);

  const connectWallet = useCallback(async () => {
    setConnecting(true);
    setWalletError(null);
    try {
      const access = await varialSdk.requestAccess();
      if (access.error) {
        throw new Error(access.error.message || "Varial connection rejected");
      }
      if (!access.address) {
        throw new Error(
          "Varial extension did not return an address. Is it installed and unlocked?"
        );
      }
      setWalletAddress(access.address);
      setModalOpen(false);
      // Auto-drip Testnet USDT0 if the connected wallet holds < 0.1 USDT0.
      void checkAndDripUsdt0(access.address);
      return true;
    } catch (err) {
      setWalletError((err as Error).message);
      return false;
    } finally {
      setConnecting(false);
    }
  }, [checkAndDripUsdt0]);

  const addUsdt0Token = useCallback(async () => {
    setAddingToken(true);
    setWalletError(null);
    setTokenNotice(null);
    try {
      const res = await Promise.race([
        varialSdk.addToken({
          contractId: USDT0_CONTRACT_ID,
          networkPassphrase: TESTNET_PASSPHRASE,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("Varial did not respond within 15s — check the extension.")),
            15_000
          )
        ),
      ]);
      if (res.error) {
        const msg =
          typeof res.error === "string"
            ? res.error
            : res.error.message || "Failed to add USDT0 token in Varial";
        throw new Error(msg);
      }
      setTokenNotice("USDT0 registered in Varial (Testnet).");
    } catch (err) {
      setWalletError((err as Error).message);
    } finally {
      setAddingToken(false);
    }
  }, []);

  const disconnectWallet = useCallback(() => {
    setWalletAddress(null);
    setWalletError(null);
    setTokenNotice(null);
    setFaucetNotice(null);
    setModalOpen(false);
  }, []);

  const clearWalletError = useCallback(() => {
    setWalletError(null);
    setTokenNotice(null);
  }, []);
  const clearFaucetNotice = useCallback(() => setFaucetNotice(null), []);

  return (
    <WalletContext.Provider
      value={{
        walletAddress,
        connecting,
        addingToken,
        walletError,
        tokenNotice,
        faucetNotice,
        modalOpen,
        setModalOpen,
        connectWallet,
        addUsdt0Token,
        disconnectWallet,
        clearWalletError,
        clearFaucetNotice,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error("useWallet must be used inside WalletProvider");
  }
  return ctx;
}
