import type { Metadata } from "next";
import "./globals.css";
import { NavShell } from "@/components/NavShell";

export const metadata: Metadata = {
  title: "Schrodinger's Stash — Quantum-Safe Multi-Stablecoin Gateway (Protocol 30)",
  description:
    "CAP-84 shared muxed vault, CAP-87 ML-DSA-65 smart account payouts, x402/MPP HTTP 402 paywall, and chain-wide Stellar Testnet indexer.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#07090F] text-slate-100 antialiased">
        <NavShell>{children}</NavShell>
      </body>
    </html>
  );
}
