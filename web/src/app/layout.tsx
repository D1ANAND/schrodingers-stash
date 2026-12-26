import type { Metadata } from "next";
import "./globals.css";
import { NavShell } from "@/components/NavShell";
import { WalletProvider } from "@/components/WalletProvider";

export const metadata: Metadata = {
  title: "Schrödinger's Stash — Quantum-Safe Multi-Stablecoin Gateway (Protocol 30)",
  description:
    "CAP-84 shared muxed vault, CAP-87 ML-DSA-65 smart account payouts, x402/MPP HTTP 402 paywall, and chain-wide Stellar Testnet indexer.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Google+Sans+Flex:wght@400;500;600;700;800;900;1000&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="antialiased">
        <WalletProvider>
          <NavShell>{children}</NavShell>
        </WalletProvider>
      </body>
    </html>
  );
}
