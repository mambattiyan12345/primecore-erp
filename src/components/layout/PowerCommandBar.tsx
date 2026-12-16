"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Calculator, ChevronDown, ChevronRight, HelpCircle, Printer, Search, Share2 } from "lucide-react";
import { useErp } from "@/components/layout/ErpContext";
import { PHASE1_NAV_ITEMS } from "@/components/layout/TopBar";
import {
  COMMON_REPORTS,
  GO_TO_QUICK_ACTIONS,
  PREDEFINED_SAVED_VIEWS,
  REPORT_CATEGORIES,
} from "@/lib/erp/report-catalog";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const POWER_SHORTCUTS = [
  { key: "F3", label: "Company", href: "#company-modal" },
  { key: "F4", label: "Contra", href: "/accounting/vouchers/new?type=CONTRA" },
  { key: "F5", label: "Payment", href: "/accounting/vouchers/new?type=PAYMENT" },
  { key: "F6", label: "Receipt", href: "/accounting/vouchers/new?type=RECEIPT" },
  { key: "F7", label: "Journal", href: "/accounting/vouchers/new?type=JOURNAL" },
  { key: "F8", label: "Sales", href: "/sales/invoices" },
  { key: "F9", label: "Purchase", href: "/purchases/bills" },
  { key: "F10", label: "POS", href: "/pos/register" },
];

interface CustomSavedView {
  id: string;
  label: string;
  href: string;
}

interface SearchHit {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  href: string;
  badge: string;
}

interface CompanyEntry {
  organizationId: string;
  name: string;
  baseCurrencyCode: string;
  activeTaxRegime: string;
  role: string;
  isCurrent: boolean;
}

function safeEvaluateCalc(expr: string): string {
  const cleaned = expr.replace(/[^0-9+\-*/().\s]/g, "").trim();
  if (!cleaned) return "0";
  let pos = 0;
  const parseExpr = (): number => {
    let val = parseTerm();
    while (pos < cleaned.length) {
      while (cleaned[pos] === " ") pos++;
      const ch = cleaned[pos];
      if (ch === "+" || ch === "-") {
        pos++;
        const rhs = parseTerm();
        val = ch === "+" ? val + rhs : val - rhs;
      } else break;
    }
    return val;
  };
  const parseTerm = (): number => {
    let val = parseFactor();
    while (pos < cleaned.length) {
      while (cleaned[pos] === " ") pos++;
      const ch = cleaned[pos];
      if (ch === "*" || ch === "/") {
        pos++;
        const rhs = parseFactor();
        val = ch === "*" ? val * rhs : rhs === 0 ? NaN : val / rhs;
      } else break;
    }
    return val;
  };
  const parseFactor = (): number => {
    while (cleaned[pos] === " ") pos++;
    if (cleaned[pos] === "(") {
      pos++;
      const inner = parseExpr();
      if (cleaned[pos] === ")") pos++;
      return inner;
    }
    if (cleaned[pos] === "-") {
      pos++;
      return -parseFactor();
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) pos++;
    const num = Number(cleaned.slice(start, pos));
    return Number.isFinite(num) ? num : NaN;
  };
  const res = parseExpr();
  return Number.isFinite(res) ? Number(res.toFixed(4)).toString() : "Invalid expression";
}

export function PowerCommandBar() {
  const {
    uxMode,
    goToOpen,
    setGoToOpen,
    findOpen,
    setFindOpen,
    altCOpen,
    setAltCOpen,
    helpOpen,
    setHelpOpen,
    calcOpen,
    setCalcOpen,
    companyModalOpen,
    setCompanyModalOpen,
  } = useErp();

  const [query, setQuery] = useState("");
  const [expandAll, setExpandAll] = useState(false);
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({});
  const [showMore, setShowMore] = useState(true);
  const [showInactive, setShowInactive] = useState(false);
  const [customViews, setCustomViews] = useState<CustomSavedView[]>([]);

  const [findQuery, setFindQuery] = useState("");
  const [findResults, setFindResults] = useState<SearchHit[]>([]);
  const [findLoading, setFindLoading] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);

  const [calcExpr, setCalcExpr] = useState("");
  const [calcHistory, setCalcHistory] = useState<Array<{ expr: string; ans: string }>>([]);

  const [companies, setCompanies] = useState<CompanyEntry[]>([]);
  const [newCompName, setNewCompName] = useState("");
  const [newCompCurrency, setNewCompCurrency] = useState("INR");
  const [newCompRegime, setNewCompRegime] = useState("INDIA_GST");
  const [compStatus, setCompStatus] = useState<string | null>(null);

  const [masterKind, setMasterKind] = useState<
    "PARTY" | "LEDGER" | "ITEM" | "GODOWN" | "UOM" | "COST_CENTRE"
  >("PARTY");
  const [mCode, setMCode] = useState("");
  const [mName, setMName] = useState("");
  const [mPartyType, setMPartyType] = useState<"CUSTOMER" | "VENDOR">("CUSTOMER");
  const [mPrice, setMPrice] = useState("100");
  const [mStatus, setMStatus] = useState<string | null>(null);
  const router = useRouter();

  const loadCustomViews = useCallback(() => {
    try {
      const raw = window.localStorage.getItem("primecore_saved_views");
      setCustomViews(raw ? JSON.parse(raw) : []);
    } catch {
      setCustomViews([]);
    }
  }, []);

  useEffect(() => {
    loadCustomViews();
    window.addEventListener("primecore:saved-views-updated", loadCustomViews);
    return () => window.removeEventListener("primecore:saved-views-updated", loadCustomViews);
  }, [loadCustomViews]);

  useEffect(() => {
    if (!companyModalOpen) return;
    fetch("/api/organization/companies")
      .then((r) => r.json())
      .then((d) => setCompanies(d.companies ?? []))
      .catch(() => null);
  }, [companyModalOpen]);

  const handleShare = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareToast("Link copied to clipboard for sharing.");
    } catch {
      setShareToast("Copy the browser URL bar to share this report.");
    }
    setTimeout(() => setShareToast(null), 2500);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.altKey && e.key.toLowerCase() === "g") || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setFindOpen(false);
        setGoToOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setGoToOpen(false);
        setFindOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setAltCOpen((prev) => !prev);
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setCalcOpen((prev) => !prev);
        return;
      }
      if (e.key === "F1") {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key === "F3") {
        e.preventDefault();
        setCompanyModalOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        router.push("/settings/locking-audit");
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        router.push("/settings/backup");
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        router.push("/accounting/forex");
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        router.push("/settings/importers");
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        router.push("/reports/suite?report=statistics");
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        handleShare();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        window.print();
        return;
      }
      if (e.altKey && e.key === "F5") {
        e.preventDefault();
        router.push("/accounting/vouchers/new?type=DEBIT_NOTE");
        return;
      }
      if (e.altKey && e.key === "F6") {
        e.preventDefault();
        router.push("/accounting/vouchers/new?type=CREDIT_NOTE");
        return;
      }
      if (e.altKey && e.key === "F7") {
        e.preventDefault();
        router.push("/manufacturing/production-orders");
        return;
      }
      if (e.ctrlKey && e.key === "F8") {
        e.preventDefault();
        router.push("/sales/invoices");
        return;
      }
      if (e.ctrlKey && e.key === "F9") {
        e.preventDefault();
        router.push("/purchases/bills");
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
        if (findOpen) setFindOpen(false);
        if (altCOpen) setAltCOpen(false);
        if (helpOpen) setHelpOpen(false);
        if (calcOpen) setCalcOpen(false);
        if (companyModalOpen) setCompanyModalOpen(false);
        return;
      }

      if (uxMode === "POWER") {
        const target = e.target as HTMLElement | null;
        const isTyping =
          target &&
          (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
        if (!isTyping) {
          const match = POWER_SHORTCUTS.find((s) => s.key === e.key && !e.altKey && !e.ctrlKey);
          if (match) {
            e.preventDefault();
            if (match.href === "#company-modal") {
              setCompanyModalOpen(true);
            } else {
              router.push(match.href);
            }
          }
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    uxMode,
    goToOpen,
    findOpen,
    altCOpen,
    helpOpen,
    calcOpen,
    companyModalOpen,
    setGoToOpen,
    setFindOpen,
    setAltCOpen,
    setHelpOpen,
    setCalcOpen,
    setCompanyModalOpen,
    router,
    handleShare,
  ]);

  useEffect(() => {
    if (!findOpen) return;
    const trimmed = findQuery.trim();
    if (!trimmed) {
      setFindResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setFindLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`);
        const data = await res.json();
        setFindResults(Array.isArray(data.results) ? data.results : []);
      } finally {
        setFindLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [findOpen, findQuery]);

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
    } else if (masterKind === "LEDGER") {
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
    } else if (masterKind === "UOM") {
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "UOM", code: mCode, name: mName }),
      });
      const d = await res.json();
      setMStatus(res.ok ? "Unit of Measure created inline." : d.error ?? "Failed");
      if (res.ok) {
        setMCode("");
        setMName("");
      }
    } else if (masterKind === "GODOWN") {
      const res = await fetch("/api/wms/godowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "GODOWN", code: mCode, name: mName }),
      });
      const d = await res.json();
      setMStatus(res.ok ? "Godown created inline." : d.error ?? "Failed");
      if (res.ok) {
        setMCode("");
        setMName("");
      }
    } else if (masterKind === "COST_CENTRE") {
      const ccRes = await fetch("/api/accounting/cost-centres");
      const ccData = await ccRes.json();
      let categoryId = ccData.categories?.[0]?.id;
      if (!categoryId) {
        const catRes = await fetch("/api/accounting/cost-centres", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "CATEGORY", name: "Primary Cost Category" }),
        });
        const catData = await catRes.json();
        categoryId = catData.category?.id;
      }
      const res = await fetch("/api/accounting/cost-centres", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "CENTRE", code: mCode, name: mName, categoryId }),
      });
      const d = await res.json();
      setMStatus(res.ok ? "Cost Centre created inline." : d.error ?? "Failed");
      if (res.ok) {
        setMCode("");
        setMName("");
      }
    } else if (masterKind === "ITEM") {
      const itemRes = await fetch("/api/wms/items");
      const itemData = await itemRes.json();
      let uomId = itemData.uoms?.[0]?.id;
      if (!uomId) {
        const uRes = await fetch("/api/wms/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "UOM", code: "PCS", name: "Pieces" }),
        });
        const uData = await uRes.json();
        uomId = uData.uom?.id;
      }
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ITEM",
          sku: mCode,
          name: mName,
          uomId,
          standardCost: mPrice,
          sellingPrice: mPrice,
        }),
      });
      const d = await res.json();
      setMStatus(res.ok ? "Stock Item created inline." : d.error ?? "Failed");
      if (res.ok) {
        setMCode("");
        setMName("");
      }
    }
  }

  async function handleSwitchCompany(orgId: string) {
    setCompStatus(null);
    const res = await fetch("/api/organization/companies", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SWITCH", organizationId: orgId }),
    });
    if (res.ok) {
      setCompanyModalOpen(false);
      window.location.reload();
    } else {
      const d = await res.json();
      setCompStatus(d.error ?? "Switch failed");
    }
  }

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setCompStatus(null);
    const res = await fetch("/api/organization/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE",
        name: newCompName,
        baseCurrencyCode: newCompCurrency,
        activeTaxRegime: newCompRegime,
        switchImmediately: true,
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setNewCompName("");
      setCompanyModalOpen(false);
      window.location.reload();
    } else {
      setCompStatus(d.error ?? "Failed to create company");
    }
  }

  const q = query.trim().toLowerCase();

  const filteredSavedViews = useMemo(() => {
    const combined = [
      ...PREDEFINED_SAVED_VIEWS,
      ...customViews.map((v) => ({
        id: v.id,
        label: v.label,
        tag: "(Custom)",
        scope: "Saved View",
        href: v.href,
      })),
    ];
    if (!q) return combined;
    return combined.filter((v) => v.label.toLowerCase().includes(q));
  }, [customViews, q]);

  const filteredCommon = useMemo(() => {
    if (!q) return COMMON_REPORTS;
    return COMMON_REPORTS.filter(
      (r) =>
        r.label.toLowerCase().includes(q) ||
        (r.description ?? "").toLowerCase().includes(q)
    );
  }, [q]);

  const filteredCategories = useMemo(() => {
    const base = showMore ? REPORT_CATEGORIES : REPORT_CATEGORIES.slice(0, 8);
    if (!q) return base;
    return base
      .map((cat) => ({
        ...cat,
        items: cat.items.filter(
          (item) =>
            (showInactive || !item.inactive) &&
            (item.label.toLowerCase().includes(q) || cat.label.toLowerCase().includes(q))
        ),
      }))
      .filter((cat) => cat.items.length > 0 || cat.label.toLowerCase().includes(q));
  }, [q, showMore, showInactive]);

  const filteredModules = useMemo(() => {
    if (!q) return [];
    return PHASE1_NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.shortcut.toLowerCase().includes(q)
    );
  }, [q]);

  const firstEnterHref = useMemo(() => {
    if (filteredCommon[0]) return filteredCommon[0].href;
    if (filteredSavedViews[0]) return filteredSavedViews[0].href;
    if (filteredCategories[0]?.items[0]) return filteredCategories[0].items[0].href;
    if (filteredModules[0]) return filteredModules[0].href;
    return null;
  }, [filteredCommon, filteredSavedViews, filteredCategories, filteredModules]);

  function navigateGoTo(href: string) {
    router.push(href);
    setGoToOpen(false);
    setQuery("");
  }

  return (
    <>
      {shareToast && (
        <div className="no-print fixed bottom-4 right-4 z-50 rounded border bg-card px-3 py-2 text-xs shadow-lg">
          {shareToast}
        </div>
      )}

      {uxMode === "POWER" && (
        <div className="no-print border-b bg-[#0b4f6c] text-xs text-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 px-4 py-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCompanyModalOpen(true)}
                className="rounded px-2 py-0.5 hover:bg-white/15"
                title="Alt+F3 / F3: Switch or Create Company"
              >
                <span className="font-mono font-bold text-amber-200 underline">K</span>: Company
              </button>
              <Link href="/settings/backup" className="rounded px-2 py-0.5 hover:bg-white/15" title="Alt+Y">
                <span className="font-mono font-bold text-amber-200 underline">Y</span>: Data
              </Link>
              <Link href="/accounting/forex" className="rounded px-2 py-0.5 hover:bg-white/15" title="Alt+Z">
                <span className="font-mono font-bold text-amber-200 underline">Z</span>: Exchange
              </Link>
              <button
                type="button"
                onClick={() => setGoToOpen(true)}
                className="rounded bg-white/95 px-2.5 py-0.5 font-semibold text-[#0b4f6c] hover:bg-white"
                title="Alt+G"
              >
                <span className="underline">G</span>: Go To
              </button>
              <button
                type="button"
                onClick={() => setFindOpen(true)}
                className="flex items-center gap-1.5 rounded bg-white/15 px-2.5 py-0.5 text-amber-50 hover:bg-white/25"
                title="Alt+F"
              >
                <Search className="h-3 w-3 text-amber-200" />
                <span>Find details entered in masters and transactions (Alt+F)</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Link href="/settings/importers" className="rounded px-2 py-0.5 hover:bg-white/15" title="Alt+O">
                <span className="font-mono font-bold text-amber-200 underline">O</span>: Import
              </Link>
              <Link href="/reports/suite?report=statistics" className="rounded px-2 py-0.5 hover:bg-white/15" title="Alt+E">
                <span className="font-mono font-bold text-amber-200 underline">E</span>: Export
              </Link>
              <button
                type="button"
                onClick={handleShare}
                className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white/15"
                title="Alt+M"
              >
                <Share2 className="h-3 w-3 text-amber-200" />
                <span><span className="font-mono font-bold text-amber-200 underline">M</span>: Share</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white/15"
                title="Alt+P"
              >
                <Printer className="h-3 w-3 text-amber-200" />
                <span><span className="font-mono font-bold text-amber-200 underline">P</span>: Print</span>
              </button>
              <button
                type="button"
                onClick={() => setCalcOpen((p) => !p)}
                className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white/15"
                title="Ctrl+N: Calculator"
              >
                <Calculator className="h-3 w-3 text-amber-200" />
                <span>Ctrl+N</span>
              </button>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-white/15"
                title="F1"
              >
                <HelpCircle className="h-3 w-3 text-amber-200" />
                <span>F1: Help</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between px-4 py-1.5">
            <div className="flex items-center gap-2 overflow-x-auto">
              <span className="font-semibold tracking-wide text-amber-300">GATEWAY</span>
              {POWER_SHORTCUTS.map((sc) =>
                sc.href === "#company-modal" ? (
                  <button
                    key={sc.key}
                    type="button"
                    onClick={() => setCompanyModalOpen(true)}
                    className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 hover:bg-white/20"
                  >
                    <span className="font-mono font-bold text-amber-200">{sc.key}</span>
                    <span>{sc.label}</span>
                  </button>
                ) : (
                  <Link
                    key={sc.key}
                    href={sc.href}
                    className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 hover:bg-white/20"
                  >
                    <span className="font-mono font-bold text-amber-200">{sc.key}</span>
                    <span>{sc.label}</span>
                  </Link>
                )
              )}
              <Link href="/accounting/vouchers/new?type=CREDIT_NOTE" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
                <span className="font-mono font-bold text-amber-200">Alt+F6</span> CN
              </Link>
              <Link href="/accounting/vouchers/new?type=DEBIT_NOTE" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
                <span className="font-mono font-bold text-amber-200">Alt+F5</span> DN
              </Link>
              <Link href="/manufacturing/production-orders" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
                <span className="font-mono font-bold text-amber-200">Alt+F7</span> Mfg
              </Link>
              <Link href="/payroll/runs" className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">
                <span className="font-mono font-bold text-amber-200">Ctrl+F4</span> Payroll
              </Link>
            </div>
            <span className="hidden font-mono text-[11px] text-amber-100 xl:inline">
              Alt+G: Go To | Alt+F: Find | Alt+C: Master | Ctrl+N: Calc
            </span>
          </div>
        </div>
      )}

      {/* Rich List of Reports Go To Dialog */}
      {goToOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-10 p-4"
          onClick={() => setGoToOpen(false)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between bg-[#0b4f6c] px-4 py-2 text-xs font-semibold text-white">
              <span>Go To — List of Reports (Alt+G / Cmd+K)</span>
              <button type="button" onClick={() => setGoToOpen(false)} className="text-amber-200 hover:text-white">
                Esc
              </button>
            </div>

            <div className="border-b bg-muted/30 p-3 space-y-2">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Type report, register, stock query, statistics, dashboard, or module..."
                className="h-9 w-full rounded border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && firstEnterHref) {
                    navigateGoTo(firstEnterHref);
                  }
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {GO_TO_QUICK_ACTIONS.map((act) =>
                    "action" in act ? (
                      <Button
                        key={act.id}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => {
                          setGoToOpen(false);
                          setAltCOpen(true);
                        }}
                      >
                        {act.label} ({act.shortcut})
                      </Button>
                    ) : (
                      <Button
                        key={act.id}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => navigateGoTo(act.href)}
                      >
                        {act.label} ({act.shortcut})
                      </Button>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={expandAll ? "default" : "outline"}
                    className="h-7 text-xs"
                    onClick={() => setExpandAll((p) => !p)}
                  >
                    {expandAll ? "Collapse All" : "Expand All"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => setShowMore((p) => !p)}
                  >
                    {showMore ? "Show Less" : "Show More"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={showInactive ? "default" : "outline"}
                    className="h-7 text-xs"
                    onClick={() => setShowInactive((p) => !p)}
                  >
                    {showInactive ? "Hide Inactive" : "Show Inactive"}
                  </Button>
                </div>
              </div>
            </div>

            <div className="max-h-[68vh] overflow-y-auto divide-y text-xs">
              {filteredSavedViews.length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[11px] font-bold text-foreground">Saved Views</div>
                  {filteredSavedViews.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => navigateGoTo(v.href)}
                      className="flex w-full items-center justify-between rounded px-3 py-1.5 text-left hover:bg-amber-400/20"
                    >
                      <span className="font-medium">{v.label}</span>
                      <span className="flex gap-4 text-[11px] italic text-muted-foreground">
                        <span>{v.tag}</span>
                        <span>{v.scope}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {filteredCommon.length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[11px] font-bold text-foreground">Common Reports</div>
                  <div className="grid gap-0.5 sm:grid-cols-2">
                    {filteredCommon.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => navigateGoTo(r.href)}
                        className="flex w-full items-center justify-between rounded px-3 py-1.5 text-left hover:bg-amber-400/20"
                      >
                        <span className="font-medium">{r.label}</span>
                        <span className="text-[10px] text-muted-foreground">Open</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-2">
                <div className="px-2 py-1 text-[11px] font-bold text-foreground">
                  Report Categories ({filteredCategories.length})
                </div>
                <div className="space-y-0.5">
                  {filteredCategories.map((cat) => {
                    const isOpen = expandAll || Boolean(expandedCats[cat.id]) || Boolean(q);
                    return (
                      <div key={cat.id} className="rounded">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                          }
                          className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left font-semibold hover:bg-accent"
                        >
                          <span className="flex items-center gap-1.5">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 text-primary" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                            )}
                            {cat.label}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {cat.items.length} reports
                          </span>
                        </button>
                        {isOpen && (
                          <div className="ml-6 space-y-0.5 border-l pl-2 pb-1">
                            {cat.items.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => navigateGoTo(sub.href)}
                                className="flex w-full items-center justify-between rounded px-2.5 py-1 text-left hover:bg-amber-400/20"
                              >
                                <span>{sub.label}</span>
                                <span className="text-[10px] text-muted-foreground">Go</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {filteredModules.length > 0 && (
                <div className="p-2">
                  <div className="px-2 py-1 text-[11px] font-bold text-foreground">
                    All ERP Consoles & Modules
                  </div>
                  {filteredModules.map((item) => (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => navigateGoTo(item.href)}
                      className="flex w-full items-center justify-between rounded px-3 py-1.5 text-left hover:bg-accent"
                    >
                      <span>{item.label}</span>
                      <kbd className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                        {item.shortcut}
                      </kbd>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Global Find (Alt+F) */}
      {findOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-14 p-4"
          onClick={() => setFindOpen(false)}
        >
          <div
            className="w-full max-w-2xl overflow-hidden rounded-lg border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between bg-[#0b4f6c] px-4 py-2 text-xs font-semibold text-white">
              <span>Find Details Entered in Masters and Transactions (Alt+F)</span>
              <button type="button" onClick={() => setFindOpen(false)} className="text-amber-200 hover:text-white">
                Esc
              </button>
            </div>
            <div className="p-3 space-y-2">
              <input
                autoFocus
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Search ledger names, GSTIN/Tax IDs, SKU codes, voucher numbers, invoice/bill numbers, employees..."
                className="h-9 w-full rounded border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && findResults[0]) {
                    router.push(findResults[0].href);
                    setFindOpen(false);
                  }
                }}
              />
              <div className="max-h-80 overflow-y-auto divide-y text-xs">
                {findLoading && (
                  <div className="py-4 text-center text-muted-foreground">Searching database...</div>
                )}
                {!findLoading && findQuery.trim() && findResults.length === 0 && (
                  <div className="py-4 text-center text-muted-foreground">No matching masters or transactions found.</div>
                )}
                {findResults.map((hit) => (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onClick={() => {
                      router.push(hit.href);
                      setFindOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent"
                  >
                    <div>
                      <div className="font-semibold">{hit.title}</div>
                      <div className="text-[11px] text-muted-foreground">{hit.subtitle}</div>
                    </div>
                    <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-[10px] font-medium">
                      {hit.badge}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Company Switcher & Creator Modal (F3 / Alt+F3) */}
      {companyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setCompanyModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border bg-card p-4 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                F3 / Alt+F3 — Select or Create Company
              </span>
              <button type="button" onClick={() => setCompanyModalOpen(false)} className="text-xs text-muted-foreground">
                Esc
              </button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold">Your Companies</div>
              {companies.map((c) => (
                <div key={c.organizationId} className="flex items-center justify-between rounded border px-3 py-2">
                  <div>
                    <div className="font-semibold">{c.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {c.baseCurrencyCode} • {c.activeTaxRegime} • Role: {c.role}
                    </div>
                  </div>
                  {c.isCurrent ? (
                    <span className="rounded bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                      ACTIVE
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => handleSwitchCompany(c.organizationId)}>
                      Switch
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={handleCreateCompany} className="space-y-2 border-t pt-3">
              <div className="text-xs font-semibold">Create New Company</div>
              <Input
                required
                placeholder="Company Name (e.g. Zenith Exports Pvt. Ltd.)"
                value={newCompName}
                onChange={(e) => setNewCompName(e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <Select value={newCompCurrency} onChange={(e) => setNewCompCurrency(e.target.value)}>
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="AED">AED</option>
                  <option value="SAR">SAR</option>
                </Select>
                <Select value={newCompRegime} onChange={(e) => setNewCompRegime(e.target.value)}>
                  <option value="INDIA_GST">India GST + TDS</option>
                  <option value="US_SALES_TAX">US Sales Tax</option>
                  <option value="UK_EU_VAT">UK / EU VAT</option>
                  <option value="GLOBAL_CUSTOM">Global / Custom</option>
                </Select>
              </div>
              {compStatus && <div className="text-xs text-destructive">{compStatus}</div>}
              <Button type="submit" className="w-full" size="sm">
                Create Company & Switch
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Alt+C Expanded Inline Master Creation */}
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
              <Select
                value={masterKind}
                onChange={(e) => setMasterKind(e.target.value as typeof masterKind)}
              >
                <option value="PARTY">Customer / Vendor Party</option>
                <option value="LEDGER">Ledger Account</option>
                <option value="ITEM">Stock Item (SKU)</option>
                <option value="GODOWN">Godown / Warehouse</option>
                <option value="UOM">Unit of Measure (UoM)</option>
                <option value="COST_CENTRE">Cost Centre</option>
              </Select>
              {masterKind === "PARTY" && (
                <Select value={mPartyType} onChange={(e) => setMPartyType(e.target.value as "CUSTOMER" | "VENDOR")}>
                  <option value="CUSTOMER">Customer</option>
                  <option value="VENDOR">Vendor</option>
                </Select>
              )}
              <Input
                required
                placeholder={masterKind === "ITEM" ? "SKU (e.g. FG-009)" : "Code (e.g. CUST-99 or 6400)"}
                value={mCode}
                onChange={(e) => setMCode(e.target.value)}
              />
              <Input required placeholder="Name" value={mName} onChange={(e) => setMName(e.target.value)} />
              {masterKind === "ITEM" && (
                <Input placeholder="Standard Price" value={mPrice} onChange={(e) => setMPrice(e.target.value)} />
              )}
              {mStatus && <div className="text-xs text-primary">{mStatus}</div>}
              <Button type="submit" className="w-full">
                Create Master (Preserve Form)
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Ctrl+N Inline Calculator Panel */}
      {calcOpen && (
        <div className="no-print fixed bottom-0 left-0 right-0 z-40 border-t bg-card px-4 py-2.5 shadow-2xl">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-primary">
              <Calculator className="h-4 w-4" />
              <span>Calculator (Ctrl+N)</span>
            </div>
            <form
              className="flex flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!calcExpr.trim()) return;
                const ans = safeEvaluateCalc(calcExpr);
                setCalcHistory((prev) => [{ expr: calcExpr, ans }, ...prev].slice(0, 5));
              }}
            >
              <Input
                autoFocus
                placeholder="Type math e.g. (12500 * 1.18) - 500 and press Enter"
                value={calcExpr}
                onChange={(e) => setCalcExpr(e.target.value)}
                className="h-8 font-mono text-xs"
              />
              <Button type="submit" size="sm">
                =
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setCalcOpen(false)}>
                Close
              </Button>
            </form>
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              {calcHistory.map((h, i) => (
                <span key={i} className="rounded bg-muted px-2 py-0.5">
                  {h.expr} = <strong>{h.ans}</strong>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* F1 Help Reference Modal */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border bg-card p-4 shadow-xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                F1 — PrimeCore ERP Keyboard Shortcuts & Navigation
              </span>
              <button type="button" onClick={() => setHelpOpen(false)} className="text-xs text-muted-foreground">
                Esc
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Alt+G / Cmd+K</kbd> Go To Reports</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Alt+F</kbd> Find Masters & Txns</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Alt+C</kbd> Inline Create Master</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">F3 / Alt+F3</kbd> Switch/Create Co.</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">F4 / F5 / F6 / F7</kbd> Contra/Pay/Rcpt/Jrnl</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">F8 / F9 / F10</kbd> Sales / Purchase / POS</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Alt+F5 / Alt+F6</kbd> Debit / Credit Note</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Ctrl+F8 / Ctrl+F9</kbd> Orders (SO / PO)</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Alt+F7 / Ctrl+F4</kbd> Mfg / Payroll Run</div>
              <div><kbd className="rounded bg-muted px-1.5 py-0.5 font-mono">Ctrl+N / Ctrl+A</kbd> Calc / Accept Form</div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
