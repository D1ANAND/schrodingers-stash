"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldCheck, Zap, Layers, Globe, Lock } from "lucide-react";
import { WalletHealthBanner } from "./WalletHealthBanner";

const NAV_ITEMS = [
  { href: "/", label: "Paywall Playground", sub: "x402 / MPP", icon: Zap },
  { href: "/vault", label: "Muxed Vault", sub: "CAP-84 W...", icon: Layers },
  { href: "/payouts", label: "Batch Payouts", sub: "ML-DSA-65", icon: Lock },
  { href: "/explorer", label: "Chain Explorer", sub: "Live Indexer", icon: Globe },
];

export function NavShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100 flex">
      <aside className="w-64 shrink-0 border-r border-[#1F2A44] bg-[#0B0F1A] flex flex-col">
        <div className="p-5 border-b border-[#1F2A44]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#7C5CFF] to-[#22D3EE] flex items-center justify-center shadow-lg shadow-[#7C5CFF]/25">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">Schrodinger&apos;s Stash</h1>
              <p className="text-[11px] font-mono text-cyan-400">Protocol 30 · Bell</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ href, label, sub, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                  active
                    ? "bg-[#7C5CFF]/15 text-white border border-[#7C5CFF]/40"
                    : "text-slate-400 hover:text-white hover:bg-[#12192A] border border-transparent"
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? "text-[#7C5CFF]" : "text-slate-500"}`} />
                <div className="min-w-0">
                  <div className="font-medium leading-tight truncate">{label}</div>
                  <div className="text-[10px] font-mono text-slate-500">{sub}</div>
                </div>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1F2A44] space-y-2 text-[11px] font-mono">
          <div className="flex items-center gap-2 text-emerald-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Stellar Testnet
          </div>
          <div className="text-slate-500 truncate">CAP-84 · CAP-87 · CAP-88</div>
          <div className="text-slate-500 truncate">No chargebacks / final</div>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-x-hidden">
        <div className="max-w-7xl mx-auto p-6 md:p-8">
          <WalletHealthBanner />
          {children}
        </div>
      </main>
    </div>
  );
}
