"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useErp } from "@/components/layout/ErpContext";
import { PHASE1_NAV_ITEMS } from "@/components/layout/TopBar";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const POWER_SHORTCUTS = [
  { key: "F3", label: "Company", href: "/settings/locking-audit" },
  { key: "F4", label: "Contra", href: "/accounting/vouchers/new?type=CONTRA" },
  { key: "F5", label: "Payment", href: "/accounting/vouchers/new?type=PAYMENT" },
  { key: "F6", label: "Receipt", href: "/accounting/vouchers/new?type=RECEIPT" },
  { key: "F7", label: "Journal", href: "/accounting/vouchers/new?type=JOURNAL" },
  { key: "F8", label: "Sales", href: "/sales/invoices" },
  { key: "F9", label: "Purchase", href: "/purchases/bills" },
  { key: "F10", label: "POS", href: "/pos/register" },
];

export function PowerCommandBar() {
  const { uxMode, goToOpen, setGoToOpen } = useErp();
  const [query, setQuery] = useState("");
  const [altCOpen, setAltCOpen] = useState(false);
  const [masterKind, setMasterKind] = useState<"PARTY" | "LEDGER">("PARTY");
  const [mCode, setMCode] = useState("");
  const [mName, setMName] = useState("");
  const [mPartyType, setMPartyType] = useState<"CUSTOMER" | "VENDOR">("CUSTOMER");
  const [mStatus, setMStatus] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.altKey && e.key.toLowerCase() === "g") || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setGoToOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setAltCOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key === "F7") {
        e.preventDefault();
        router.push("/manufacturing/production-orders");
        return;
      }
      if (e.altKey && e.key === "F2") {
        e.preventDefault();
        router.push("/settings/locking-audit");
        return;
      }
      if (e.ctrlKey && e.key === "F4") {
        e.preventDefault();
        router.push("/payroll/runs");
        return;
      }
      if (e.key === "Escape") {
        if (goToOpen) setGoToOpen(false);
        if (altCOpen) setAltCOpen(false);
        return;
      }

      if (uxMode === "POWER") {
        const match = POWER_SHORTCUTS.find((s) => s.key === e.key && !e.altKey && !e.ctrlKey);
        if (match) {
          e.preventDefault();
          router.push(match.href);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [uxMode, goToOpen, altCOpen, setGoToOpen, router]);

  async function handleInlineMasterCreate(e: React.FormEvent) {
    e.preventDefault();
    setMStatus(null);
    if (masterKind === "PARTY") {
      const res = await fetch("/api/sales/parties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: mCode, name: mName, partyType: mPartyType }),
      });
      if (res.ok) {
        setMCode("");
        setMName("");
        setMStatus("Party created inline without losing parent form state.");
      } else {
        const d = await res.json();
        setMStatus(d.error ?? "Failed");
      }
    } else {
      const accRes = await fetch("/api/accounting/accounts");
      const accData = await accRes.json();
      const firstGroupId = accData.groups?.[0]?.id;
      const res = await fetch("/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: mCode, name: mName, groupId: firstGroupId }),
      });
      if (res.ok) {
        setMCode("");
        setMName("");
        setMStatus("Ledger account created inline.");
      } else {
        const d = await res.json();
        setMStatus(d.error ?? "Failed");
      }
    }
  }

  const filtered = PHASE1_NAV_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(query.toLowerCase()) ||
      item.shortcut.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <>
      {uxMode === "POWER" && (
        <div className="no-print flex items-center justify-between border-b bg-[#0b4f6c] px-4 py-1.5 text-xs text-white">
          <div className="flex items-center gap-2.5 overflow-x-auto">
            <span className="font-semibold tracking-wide text-amber-300">GATEWAY</span>
            {POWER_SHORTCUTS.map((sc) => (
              <Link
                key={sc.key}
                href={sc.href}
                className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 hover:bg-white/20"
              >
                <span className="font-mono font-bold text-amber-200">{sc.key}</span>
                <span>{sc.label}</span>
              </Link>
            ))}
            <Link href="/manufacturing/production-orders" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
              <span className="font-mono font-bold text-amber-200">Alt+F7</span> Mfg
            </Link>
            <Link href="/payroll/runs" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
              <span className="font-mono font-bold text-amber-200">Ctrl+F4</span> Payroll
            </Link>
          </div>
          <span className="hidden font-mono text-[11px] text-amber-100 xl:inline">
            Alt+G/Cmd+K: Go To | Alt+C: Create Master | Ctrl+Enter: Accept
          </span>
        </div>
      )}

      {goToOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-20"
          onClick={() => setGoToOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border bg-card p-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Go To (Alt+G / Cmd+K) — PrimeCore Universal Command
              </span>
              <button type="button" onClick={() => setGoToOpen(false)} className="text-xs text-muted-foreground">
                Esc
              </button>
            </div>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Jump to Day Book, Trial Balance, POS, MRP, Payroll, Compliance..."
              className="mb-2 h-9 w-full rounded border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary"
              onKeyDown={(e) => {
                if (e.key === "Enter" && filtered[0]) {
                  router.push(filtered[0].href);
                  setGoToOpen(false);
                  setQuery("");
                }
              }}
            />
            <div className="max-h-72 overflow-y-auto divide-y">
              {filtered.map((item) => (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => {
                    router.push(item.href);
                    setGoToOpen(false);
                    setQuery("");
                  }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-accent"
                >
                  <span className="font-medium">{item.label}</span>
                  <kbd className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                    {item.shortcut}
                  </kbd>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {altCOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAltCOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-lg border bg-card p-4 shadow-xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Alt+C — Inline Master Creation
              </span>
              <button type="button" onClick={() => setAltCOpen(false)} className="text-xs text-muted-foreground">
                Esc
              </button>
            </div>
            <form onSubmit={handleInlineMasterCreate} className="space-y-3">
              <Select value={masterKind} onChange={(e) => setMasterKind(e.target.value as "PARTY" | "LEDGER")}>
                <option value="PARTY">Customer / Vendor Party</option>
                <option value="LEDGER">Ledger Account</option>
              </Select>
              {masterKind === "PARTY" && (
                <Select value={mPartyType} onChange={(e) => setMPartyType(e.target.value as "CUSTOMER" | "VENDOR")}>
                  <option value="CUSTOMER">Customer</option>
                  <option value="VENDOR">Vendor</option>
                </Select>
              )}
              <Input required placeholder="Code (e.g. CUST-99 or 6400)" value={mCode} onChange={(e) => setMCode(e.target.value)} />
              <Input required placeholder="Name" value={mName} onChange={(e) => setMName(e.target.value)} />
              {mStatus && <div className="text-xs text-primary">{mStatus}</div>}
              <Button type="submit" className="w-full">
                Create Master (Preserve Form)
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
