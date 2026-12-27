"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Atom, Check, Copy, ShieldCheck, X } from "lucide-react";
import type { SupportedAsset } from "@/lib/api";

export const SUPPORTED_ASSETS: SupportedAsset[] = ["EURC", "USDT0", "USDC"];
export const DEFAULT_VAULT_CONTRACT_ID =
  "CDYA7674ZFUVOA3TAOJTBK5A3QHILLTM2UDPWKGEA75KIMA25KR2DNBA";
export const DEFAULT_PQ_CONTROLLER_ID =
  "CBQS25P4GFZQLLTFJURMATCIGG7PGQ3VLS65JVZPUEGQCPKFKCWAIMDC";

export function BrandMark() {
  return (
    <span className="brand-mark">
      <Atom aria-hidden="true" />
    </span>
  );
}

export function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={`glass-panel ${className}`}>{children}</section>;
}

export function Badge({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "mint" | "violet" | "muted" | "pearl" | "warn";
}) {
  return <span className={`status-badge ${tone}`}>{children}</span>;
}

export function Dot() {
  return <span className="live-dot" />;
}

export function PageHeading({
  eyebrow,
  title,
  accent,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  accent: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">
          <span className="tiny-square" />
          {eyebrow}
        </div>
        <h1>
          {title} <span>{accent}</span>
        </h1>
        <p>{description}</p>
      </div>
      {children ? <div className="heading-side">{children}</div> : null}
    </div>
  );
}

export function PanelHeading({
  icon,
  title,
  detail,
  children,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="panel-heading">
      <div className="panel-title">
        <span className="panel-icon">{icon}</span>
        <div>
          <h2>{title}</h2>
          {detail ? <p>{detail}</p> : null}
        </div>
      </div>
      {children}
    </div>
  );
}

export function AssetSelector({
  value,
  onChange,
}: {
  value: SupportedAsset;
  onChange: (a: SupportedAsset) => void;
}) {
  return (
    <div className="asset-pills">
      {SUPPORTED_ASSETS.map((a) => (
        <button
          type="button"
          key={a}
          aria-pressed={a === value}
          className={a === value ? "selected" : ""}
          onClick={() => onChange(a)}
        >
          <span className={`coin ${a.toLowerCase()}`}>
            {a === "USDT0" ? "₮" : a === "USDC" ? "$" : "€"}
          </span>
          {a}
          {a === value ? <Check size={13} /> : null}
        </button>
      ))}
    </div>
  );
}

export function CopyButton({
  value,
  label = "Copy identifier",
}: {
  value: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // clipboard unavailable
        }
      }}
    >
      {copied ? <Check size={14} className="text-primary" /> : <Copy size={14} />}
    </button>
  );
}

export function ReceiptLinks({
  txHash,
  contractId,
  lab = false,
}: {
  txHash?: string;
  contractId?: string;
  lab?: boolean;
}) {
  const horizonUrl = txHash
    ? `https://horizon-testnet.stellar.org/transactions/${txHash}`
    : null;
  const labUrl = contractId
    ? `https://lab.stellar.org/r/testnet/contract/${contractId}`
    : `https://lab.stellar.org/r/testnet/contract/${DEFAULT_PQ_CONTROLLER_ID}`;

  return (
    <div className="receipt-links">
      {horizonUrl ? (
        <a href={horizonUrl} target="_blank" rel="noreferrer" className="button secondary small">
          View on Horizon Testnet <ArrowUpRight size={13} />
        </a>
      ) : null}
      {lab ? (
        <a href={labUrl} target="_blank" rel="noreferrer" className="button secondary small">
          Inspect Contract on Stellar Lab <ArrowUpRight size={13} />
        </a>
      ) : null}
    </div>
  );
}

export function SecurityNote({ text = "Quantum-resistant by design" }: { text?: string }) {
  return (
    <span className="security-note">
      <ShieldCheck size={14} /> {text}
    </span>
  );
}

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="overlay-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="console-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[15px] font-medium text-foreground">{title}</h2>
            {description ? (
              <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">{description}</p>
            ) : null}
          </div>
          <button type="button" className="icon-button" aria-label="Close modal" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="overlay-backdrop sheet"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div className="console-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-border">
          <div>
            <h2 className="text-[15px] font-medium text-foreground">{title}</h2>
            {description ? (
              <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{description}</p>
            ) : null}
          </div>
          <button type="button" className="icon-button" aria-label="Close drawer" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 pt-4">{children}</div>
      </div>
    </div>
  );
}
