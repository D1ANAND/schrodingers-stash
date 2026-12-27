"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Box,
  ChevronDown,
  Code2,
  Layers,
  Loader2,
  LogOut,
  Plus,
  Radio,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { INDEXER_URL, truncateMid } from "@/lib/api";
import { WalletHealthBanner } from "./WalletHealthBanner";
import { useWallet } from "./WalletProvider";
import { BrandMark, CopyButton, Dot, Modal } from "./console/ui";

const NAVIGATION = [
  { path: "/", name: "Playground", icon: Code2 },
  { path: "/explorer", name: "Explorer", icon: Radio },
  { path: "/vault", name: "Omnibus Vault", icon: Layers },
  { path: "/payouts", name: "PQ Payouts", icon: ShieldCheck },
] as const;

export function NavShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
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
  } = useWallet();
  const [latestLedger, setLatestLedger] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${INDEXER_URL}/v1/stats`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && typeof data.latestLedger === "number" && data.latestLedger > 0) {
          setLatestLedger(data.latestLedger);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="app-shell">
      <header className="floating-header">
        <Link className="brand" href="/">
          <BrandMark />
          <span>
            Schrödinger&apos;s <strong>Stash</strong>
            <small>PAYMENTS, IN SUPERPOSITION.</small>
          </span>
        </Link>

        <nav aria-label="Main navigation">
          {NAVIGATION.map(({ path, name, icon: Icon }) => (
            <Link
              key={path}
              href={path}
              className={pathname === path ? "nav-link active" : "nav-link"}
            >
              <Icon size={14} />
              {name}
            </Link>
          ))}
        </nav>

        <button
          type="button"
          className={`wallet-button ${walletAddress ? "connected" : ""}`}
          onClick={() => {
            clearWalletError();
            setModalOpen(true);
          }}
        >
          {walletAddress ? <Dot /> : <Wallet size={14} />}
          <span className={walletAddress ? "mono" : ""}>
            {walletAddress ? truncateMid(walletAddress, 6, 4) : "Connect wallet"}
          </span>
          <ChevronDown size={13} />
        </button>
      </header>

      <div className="network-strip">
        <span>
          <Dot />
          Stellar Testnet <span className="separator">/</span> Protocol 30
        </span>
        <span className="network-right">
          <Box size={12} /> Ledger{" "}
          <span className="mono">
            {latestLedger ? latestLedger.toLocaleString("en-US") : "syncing…"}
          </span>
          <span className="separator">·</span>~5s finality
        </span>
      </div>

      <WalletHealthBanner />

      {faucetNotice ? (
        <div
          role="status"
          className={`mb-5 flex flex-wrap items-center justify-between gap-2 border border-border px-4 py-3 text-[11px] font-medium ${
            faucetNotice.tone === "mint"
              ? "bg-success text-foreground"
              : faucetNotice.tone === "error"
                ? "bg-accent text-destructive"
                : "bg-muted text-foreground"
          }`}
        >
          <span className="flex flex-wrap items-center gap-2">
            {faucetNotice.tone === "info" ? <Loader2 size={13} className="spinner" /> : <Dot />}
            {faucetNotice.message}
            {faucetNotice.explorerUrl ? (
              <a
                href={faucetNotice.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="underline font-semibold inline-flex items-center gap-1"
              >
                View on Horizon Testnet <ArrowUpRight size={11} />
              </a>
            ) : null}
          </span>
          <button
            type="button"
            className="underline text-[10px] font-semibold"
            onClick={clearFaucetNotice}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <main>{children}</main>

      <footer className="site-footer">
        <span>
          <BrandMark />
          Built for agents. Secured for the quantum era.
        </span>
        <div>
          <span className="footer-network">
            <Dot /> Stellar Testnet · Live
          </span>
          <a href="https://developers.stellar.org" target="_blank" rel="noreferrer">
            Stellar docs <ArrowUpRight size={12} />
          </a>
          <span>Protocol 30 · CAP-84 / CAP-87 / CAP-88</span>
        </div>
      </footer>

      <Modal
        open={modalOpen}
        title={walletAddress ? "Wallet connected" : "Connect your wallet"}
        description={
          walletAddress
            ? "Active Varial Stellar Testnet wallet."
            : "Connect Varial for x402 Soroban signAuthEntry on Stellar Testnet."
        }
        onClose={() => setModalOpen(false)}
      >
        {walletAddress ? (
          <div className="space-y-4">
            <div className="inset-panel mono text-[11px] break-all flex items-center justify-between gap-2">
              <span>{walletAddress}</span>
              <CopyButton value={walletAddress} label="Copy connected wallet address" />
            </div>
            <button
              type="button"
              className="button primary full"
              disabled={addingToken}
              onClick={() => void addUsdt0Token()}
            >
              {addingToken ? <Loader2 size={14} className="spinner" /> : <Plus size={14} />}
              {addingToken ? "Waiting for Varial…" : "Add USDT0 Token to Varial"}
            </button>
            {tokenNotice ? <p className="notice success">{tokenNotice}</p> : null}
            {walletError ? <p className="notice error">{walletError}</p> : null}
            <button type="button" className="button secondary full" onClick={disconnectWallet}>
              <LogOut size={14} />
              Disconnect wallet
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="wallet-options">
              <button
                type="button"
                className="button secondary full"
                disabled={connecting}
                onClick={() => void connectWallet()}
              >
                <span className="flex items-center gap-2">
                  {connecting ? (
                    <Loader2 size={16} className="spinner" />
                  ) : (
                    <Wallet size={16} className="text-primary" />
                  )}
                  Varial (x402 Soroban Auth)
                </span>
                <ArrowUpRight size={15} />
              </button>
            </div>
            {walletError ? <p className="notice error">{walletError}</p> : null}
          </div>
        )}
      </Modal>
    </div>
  );
}
