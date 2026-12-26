"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { GATEWAY_URL } from "@/lib/api";

interface WalletHealthReport {
  checkedAt: string;
  healthy: boolean;
  alerts: string[];
  wallets: Array<{
    role: string;
    publicKey: string;
    warnings: string[];
    fundingHint: string;
  }>;
}

export function WalletHealthBanner() {
  const [report, setReport] = useState<WalletHealthReport | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${GATEWAY_URL}/api/v1/health/wallets`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setReport(data as WalletHealthReport);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!report || report.healthy || report.alerts.length === 0) {
    return null;
  }

  return (
    <div
      role="alert"
      className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs font-mono text-amber-200 space-y-2"
    >
      <div className="flex items-center gap-2 font-semibold text-amber-300">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>Testnet Wallet Health Warning ({report.alerts.length})</span>
      </div>
      <ul className="list-disc pl-5 space-y-1">
        {report.alerts.map((alert, i) => (
          <li key={i} className="break-all">
            {alert}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-4 pt-1 text-[11px] text-amber-300">
        <a
          href="https://faucet.circle.com/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 underline hover:text-white"
        >
          Circle Testnet Faucet <ExternalLink className="w-3 h-3" />
        </a>
        <a
          href="https://lab.stellar.org/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 underline hover:text-white"
        >
          Stellar Lab <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </div>
  );
}
