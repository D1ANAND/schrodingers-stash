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

interface WalletContextValue {
  walletAddress: string | null;
  connecting: boolean;
  walletError: string | null;
  faucetNotice: FaucetNotice | null;
  modalOpen: boolean;
  setModalOpen: (open: boolean) => void;
  connectWallet: () => Promise<boolean>;
  disconnectWallet: () => void;
  clearWalletError: () => void;
  clearFaucetNotice: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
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

  const disconnectWallet = useCallback(() => {
    setWalletAddress(null);
    setWalletError(null);
    setFaucetNotice(null);
    setModalOpen(false);
  }, []);

  const clearWalletError = useCallback(() => setWalletError(null), []);
  const clearFaucetNotice = useCallback(() => setFaucetNotice(null), []);

  return (
    <WalletContext.Provider
      value={{
        walletAddress,
        connecting,
        walletError,
        faucetNotice,
        modalOpen,
        setModalOpen,
        connectWallet,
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
