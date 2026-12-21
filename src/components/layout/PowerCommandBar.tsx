"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Calculator,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Printer,
  Search,
  Share2,
  X,
} from "lucide-react";
import { useErp } from "@/components/layout/ErpContext";
import { ERP_NAV_ITEMS } from "@/components/layout/TopBar";
import {
  COMMON_REPORTS,
  GO_TO_QUICK_ACTIONS,
  PREDEFINED_SAVED_VIEWS,
  REPORT_CATEGORIES,
} from "@/lib/erp/report-catalog";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { isAltKeyShortcut } from "@/lib/ui/nav-utils";
import { useEscapeStack } from "@/lib/ui/escape-stack";
import { humanizeEnum } from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";
import type { SupportedTaxRegime } from "@/types/tax";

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
    botDrawerOpen,
    setBotDrawerOpen,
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
  const [mItemType, setMItemType] = useState<
    "FINISHED_GOOD" | "RAW_MATERIAL" | "SUB_ASSEMBLY" | "CONSUMABLE" | "SERVICE"
  >("FINISHED_GOOD");
  const [mCategoryName, setMCategoryName] = useState("Departments");
  const [mPrice, setMPrice] = useState("100");
  const [mStatus, setMStatus] = useState<string | null>(null);
  const router = useRouter();

  // Register overlays on global LIFO Escape stack (higher priority dismisses first)
  useEscapeStack(botDrawerOpen, () => setBotDrawerOpen(false), 40);
  useEscapeStack(calcOpen, () => setCalcOpen(false), 45);
  useEscapeStack(goToOpen, () => setGoToOpen(false), 50);
  useEscapeStack(findOpen, () => setFindOpen(false), 50);
  useEscapeStack(companyModalOpen, () => setCompanyModalOpen(false), 50);
  useEscapeStack(helpOpen, () => setHelpOpen(false), 50);
  useEscapeStack(altCOpen, () => setAltCOpen(false), 60);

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
      setShareToast("Link copied to clipboard.");
    } catch {
      setShareToast("Copy the browser URL bar to share this view.");
    }
    setTimeout(() => setShareToast(null), 2500);
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isAltKeyShortcut(e, "a")) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        setGoToOpen(false);
        setFindOpen(false);
        setBotDrawerOpen((prev) => !prev);
        return;
      }
      if (isAltKeyShortcut(e, "g") || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setFindOpen(false);
        setGoToOpen((prev) => !prev);
        return;
      }
      if (isAltKeyShortcut(e, "f")) {
        e.preventDefault();
        setGoToOpen(false);
        setFindOpen((prev) => !prev);
        return;
      }
      if (isAltKeyShortcut(e, "c")) {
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
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    uxMode,
    setGoToOpen,
    setFindOpen,
    setAltCOpen,
    setHelpOpen,
    setCalcOpen,
    setCompanyModalOpen,
    setBotDrawerOpen,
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
    const code = mCode.trim();
    const name = mName.trim();

    if (masterKind === "PARTY") {
      const res = await fetch("/api/sales/parties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name, partyType: mPartyType }),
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
      if (!firstGroupId) {
        setMStatus("Create an Account Group first in Chart of Accounts.");
        return;
      }
      const res = await fetch("/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name, groupId: firstGroupId }),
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
        body: JSON.stringify({ kind: "UOM", code, name }),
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
        body: JSON.stringify({ code, name }),
      });
      const d = await res.json();
      setMStatus(res.ok ? "Godown created inline." : d.error ?? "Failed");
      if (res.ok) {
        setMCode("");
        setMName("");
      }
    } else if (masterKind === "COST_CENTRE") {
      const res = await fetch("/api/accounting/cost-centres", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryName: mCategoryName.trim() || "Departments",
          code,
          name,
        }),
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
      if (!uomId) {
        setMStatus("Failed to initialize a default Unit of Measure.");
        return;
      }
      const res = await fetch("/api/wms/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: code,
          name,
          itemType: mItemType,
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
        tag: "Custom",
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
    return ERP_NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q) ||
        (item.shortcut ?? "").toLowerCase().includes(q)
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
        <div
          role="status"
          className="no-print fixed bottom-10 right-4 z-50 rounded-md border border-border bg-popover px-3.5 py-2 text-xs font-medium text-popover-foreground shadow-lg"
        >
          {shareToast}
        </div>
      )}

      {/* Unobtrusive Single-Row Keyboard Footer Bar in Power Mode (Zero Stacked Topbars) */}
      {uxMode === "POWER" && (
        <footer className="no-print flex h-8 shrink-0 items-center justify-between gap-3 border-t border-border bg-card px-3 text-[11px] text-muted-foreground">
          <div className="erp-scroll flex items-center gap-1 overflow-x-auto whitespace-nowrap">
            {POWER_SHORTCUTS.map((sc) =>
              sc.href === "#company-modal" ? (
                <button
                  key={sc.key}
                  type="button"
                  onClick={() => setCompanyModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] font-semibold text-primary dark:text-indigo-300">
                    {sc.key}
                  </kbd>
                  <span>{sc.label}</span>
                </button>
              ) : (
                <Link
                  key={sc.key}
                  href={sc.href}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] font-semibold text-primary dark:text-indigo-300">
                    {sc.key}
                  </kbd>
                  <span>{sc.label}</span>
                </Link>
              )
            )}
            <span className="mx-1 h-3.5 w-px bg-border" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setAltCOpen(true)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
            >
              <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] text-foreground">
                Alt+C
              </kbd>
              <span>Master</span>
            </button>
            <button
              type="button"
              onClick={() => setBotDrawerOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
            >
              <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] font-semibold text-primary dark:text-indigo-300">
                Alt+A
              </kbd>
              <span>PrimeBot</span>
            </button>
          </div>

          <div className="hidden shrink-0 items-center gap-1 whitespace-nowrap md:flex">
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
              title="Copy current page URL (Alt+M)"
            >
              <Share2 className="h-3 w-3" />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
              title="Print current view (Alt+P)"
            >
              <Printer className="h-3 w-3" />
              <span>Print</span>
            </button>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
              title="Keyboard Shortcuts Reference (F1)"
            >
              <HelpCircle className="h-3 w-3" />
              <span>F1 Help</span>
            </button>
          </div>
        </footer>
      )}

      {/* Command Palette / Go To Dialog (Alt+G / Cmd+K) */}
      {goToOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-12 backdrop-blur-[2px]"
          onClick={() => setGoToOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Go To Command Palette"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Search className="h-3.5 w-3.5 text-primary" />
                <span>Go To — Reports &amp; Modules</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+G / ⌘K
                </kbd>
              </div>
              <button
                type="button"
                onClick={() => setGoToOpen(false)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <kbd className="font-mono text-[10px]">Esc</kbd>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-2.5 border-b border-border bg-muted/25 p-3.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Type a report, register, stock query, statistics, dashboard, or module..."
                  className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/25"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && firstEnterHref) {
                      navigateGoTo(firstEnterHref);
                    }
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {GO_TO_QUICK_ACTIONS.map((act) =>
                    "action" in act ? (
                      <Button
                        key={act.id}
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setGoToOpen(false);
                          setAltCOpen(true);
                        }}
                      >
                        {act.label}
                        <kbd className="ml-1 font-mono text-[10px] text-muted-foreground">
                          {act.shortcut}
                        </kbd>
                      </Button>
                    ) : (
                      <Button
                        key={act.id}
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => navigateGoTo(act.href)}
                      >
                        {act.label}
                        <kbd className="ml-1 font-mono text-[10px] text-muted-foreground">
                          {act.shortcut}
                        </kbd>
                      </Button>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={expandAll ? "default" : "ghost"}
                    onClick={() => setExpandAll((p) => !p)}
                  >
                    {expandAll ? "Collapse All" : "Expand All"}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowMore((p) => !p)}
                  >
                    {showMore ? "Show Less" : "Show More"}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={showInactive ? "default" : "ghost"}
                    onClick={() => setShowInactive((p) => !p)}
                  >
                    {showInactive ? "Hide Inactive" : "Show Inactive"}
                  </Button>
                </div>
              </div>
            </div>

            <div className="erp-scroll max-h-[62vh] divide-y divide-border/70 overflow-y-auto text-xs">
              {filteredSavedViews.length > 0 && (
                <div className="p-2.5">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Saved Views
                  </div>
                  {filteredSavedViews.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => navigateGoTo(v.href)}
                      className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-accent"
                    >
                      <span className="font-medium text-foreground">{v.label}</span>
                      <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Badge variant="secondary">{v.tag}</Badge>
                        <span>{v.scope}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {filteredCommon.length > 0 && (
                <div className="p-2.5">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Common Reports
                  </div>
                  <div className="grid gap-0.5 sm:grid-cols-2">
                    {filteredCommon.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => navigateGoTo(r.href)}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-accent"
                      >
                        <span className="font-medium text-foreground">{r.label}</span>
                        <span className="text-[10px] text-muted-foreground">Open →</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="p-2.5">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Report Categories ({filteredCategories.length})
                </div>
                <div className="space-y-0.5">
                  {filteredCategories.map((cat) => {
                    const isOpen = expandAll || Boolean(expandedCats[cat.id]) || Boolean(q);
                    return (
                      <div key={cat.id} className="rounded-md">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                          }
                          className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          <span className="flex items-center gap-1.5">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 text-primary" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                            )}
                            {cat.label}
                          </span>
                          <span className="tabular-nums text-[10px] text-muted-foreground">
                            {cat.items.length} reports
                          </span>
                        </button>
                        {isOpen && (
                          <div className="ml-5 space-y-0.5 border-l border-border pb-1 pl-2.5">
                            {cat.items.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => navigateGoTo(sub.href)}
                                className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                <span>{sub.label}</span>
                                <span className="text-[10px]">Open →</span>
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
                <div className="p-2.5">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    ERP Modules
                  </div>
                  {filteredModules.map((item) => (
                    <button
                      key={item.href}
                      type="button"
                      onClick={() => navigateGoTo(item.href)}
                      className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-accent"
                    >
                      <span className="font-medium text-foreground">{item.label}</span>
                      <span className="flex items-center gap-2">
                        <span className="text-[10px] text-muted-foreground">{item.section}</span>
                        {item.shortcut && (
                          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {item.shortcut}
                          </kbd>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Global Find Dialog (Alt+F) */}
      {findOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-14 backdrop-blur-[2px]"
          onClick={() => setFindOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Global Find"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Search className="h-3.5 w-3.5 text-primary" />
                <span>Find in Masters &amp; Transactions</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+F
                </kbd>
              </div>
              <button
                type="button"
                onClick={() => setFindOpen(false)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <kbd className="font-mono text-[10px]">Esc</kbd>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-3 p-3.5">
              <input
                autoFocus
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Search ledger names, Tax IDs, SKU codes, voucher numbers, invoices, employees..."
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/25"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && findResults[0]) {
                    router.push(findResults[0].href);
                    setFindOpen(false);
                  }
                }}
              />
              <div className="erp-scroll max-h-80 divide-y divide-border/70 overflow-y-auto text-xs">
                {findLoading && (
                  <div className="py-6 text-center text-muted-foreground">Searching records...</div>
                )}
                {!findLoading && findQuery.trim() && findResults.length === 0 && (
                  <div className="py-6 text-center text-muted-foreground">
                    No matching masters or transactions found.
                  </div>
                )}
                {!findLoading && !findQuery.trim() && (
                  <div className="py-6 text-center text-muted-foreground">
                    Start typing to search across ledgers, parties, vouchers, invoices, and SKUs.
                  </div>
                )}
                {findResults.map((hit) => (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onClick={() => {
                      router.push(hit.href);
                      setFindOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-accent"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{hit.title}</div>
                      <div className="truncate text-[11px] text-muted-foreground">{hit.subtitle}</div>
                    </div>
                    <Badge variant="secondary" className="shrink-0">
                      {hit.badge}
                    </Badge>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setCompanyModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Select or Create Company"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span>Switch or Create Company</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  F3
                </kbd>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setCompanyModalOpen(false)}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="erp-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>Your Companies ({companies.length})</span>
                </div>
                <div className="erp-scroll max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {companies.map((c) => {
                    const regimeLabel =
                      TAX_REGIMES[c.activeTaxRegime as SupportedTaxRegime]?.shortLabel ??
                      c.activeTaxRegime;
                    return (
                      <div
                        key={c.organizationId}
                        className="flex items-center justify-between rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-foreground">{c.name}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {c.baseCurrencyCode} · {regimeLabel} · {humanizeEnum(c.role)}
                          </div>
                        </div>
                        {c.isCurrent ? (
                          <Badge variant="success" dot>
                            Active
                          </Badge>
                        ) : (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => handleSwitchCompany(c.organizationId)}
                          >
                            Switch
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleCreateCompany} className="space-y-3 border-t border-border pt-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Create New Company
                </div>
                <Field label="Company Name" htmlFor="new-company-name" required>
                  <Input
                    id="new-company-name"
                    required
                    placeholder="e.g. Zenith Exports Pvt. Ltd."
                    value={newCompName}
                    onChange={(e) => setNewCompName(e.target.value)}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Base Currency" htmlFor="new-company-curr">
                    <Select
                      id="new-company-curr"
                      value={newCompCurrency}
                      onChange={(e) => setNewCompCurrency(e.target.value)}
                    >
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                      <option value="GBP">GBP (£)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="AED">AED</option>
                      <option value="SAR">SAR</option>
                    </Select>
                  </Field>
                  <Field label="Tax Regime" htmlFor="new-company-regime">
                    <Select
                      id="new-company-regime"
                      value={newCompRegime}
                      onChange={(e) => setNewCompRegime(e.target.value)}
                    >
                      <option value="INDIA_GST">India GST + TDS</option>
                      <option value="US_SALES_TAX">US Sales Tax</option>
                      <option value="UK_EU_VAT">UK / EU VAT</option>
                      <option value="GLOBAL_CUSTOM">Global / Custom</option>
                    </Select>
                  </Field>
                </div>
                {compStatus && <div className="text-xs text-destructive">{compStatus}</div>}
                <Button type="submit" className="w-full" size="sm">
                  Create Company &amp; Switch
                </Button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Alt+C Inline Master Creation Modal */}
      {altCOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setAltCOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Inline Master Creation"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span>Inline Master Creation</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+C
                </kbd>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setAltCOpen(false)}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <form onSubmit={handleInlineMasterCreate} className="erp-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5">
              <Field label="Master Type" htmlFor="altc-kind">
                <Select
                  id="altc-kind"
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
              </Field>
              {masterKind === "PARTY" && (
                <Field label="Party Role" htmlFor="altc-party-type">
                  <Select
                    id="altc-party-type"
                    value={mPartyType}
                    onChange={(e) => setMPartyType(e.target.value as "CUSTOMER" | "VENDOR")}
                  >
                    <option value="CUSTOMER">Customer</option>
                    <option value="VENDOR">Vendor</option>
                  </Select>
                </Field>
              )}
              {masterKind === "COST_CENTRE" && (
                <Field label="Cost Category" htmlFor="altc-cc-category">
                  <Input
                    id="altc-cc-category"
                    placeholder="e.g. Departments"
                    value={mCategoryName}
                    onChange={(e) => setMCategoryName(e.target.value)}
                  />
                </Field>
              )}
              {masterKind === "ITEM" && (
                <Field label="Item Type" htmlFor="altc-item-type">
                  <Select
                    id="altc-item-type"
                    value={mItemType}
                    onChange={(e) => setMItemType(e.target.value as typeof mItemType)}
                  >
                    <option value="FINISHED_GOOD">Finished Good</option>
                    <option value="RAW_MATERIAL">Raw Material</option>
                    <option value="SUB_ASSEMBLY">Sub-Assembly</option>
                    <option value="CONSUMABLE">Consumable</option>
                    <option value="SERVICE">Service</option>
                  </Select>
                </Field>
              )}
              <Field
                label={masterKind === "ITEM" ? "SKU Code" : "Code"}
                htmlFor="altc-code"
                required
              >
                <Input
                  id="altc-code"
                  required
                  placeholder={masterKind === "ITEM" ? "e.g. FG-009" : "e.g. CUST-99 or 6400"}
                  value={mCode}
                  onChange={(e) => setMCode(e.target.value)}
                />
              </Field>
              <Field label="Display Name" htmlFor="altc-name" required>
                <Input
                  id="altc-name"
                  required
                  placeholder="Enter master name"
                  value={mName}
                  onChange={(e) => setMName(e.target.value)}
                />
              </Field>
              {masterKind === "ITEM" && (
                <Field label="Standard Price" htmlFor="altc-price">
                  <Input
                    id="altc-price"
                    className="text-right tabular-nums"
                    placeholder="0.00"
                    value={mPrice}
                    onChange={(e) => setMPrice(e.target.value)}
                  />
                </Field>
              )}
              {mStatus && (
                <div className="rounded-md border border-primary/25 bg-primary/10 px-3 py-2 text-xs text-primary dark:text-indigo-300">
                  {mStatus}
                </div>
              )}
              <Button type="submit" className="w-full">
                Create Master (Preserve Form)
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Ctrl+N Inline Calculator Dock */}
      {calcOpen && (
        <div
          role="region"
          aria-label="Inline Calculator"
          className={cn(
            "no-print fixed left-0 right-0 z-40 border-t border-border bg-popover px-4 py-2.5 shadow-2xl",
            uxMode === "POWER" ? "bottom-8" : "bottom-0"
          )}
        >
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <Calculator className="h-4 w-4 text-primary" />
              <span>Calculator</span>
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                Ctrl+N
              </kbd>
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
                className="h-8 font-mono text-xs tabular-nums"
              />
              <Button type="submit" size="sm">
                =
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setCalcOpen(false)}>
                Close
              </Button>
            </form>
            {calcHistory.length > 0 && (
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px] tabular-nums">
                {calcHistory.map((h, i) => (
                  <span key={i} className="rounded border border-border bg-muted px-2 py-0.5">
                    {h.expr} = <strong className="text-foreground">{h.ans}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* F1 Help Reference Modal */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setHelpOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard Shortcuts Help"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <HelpCircle className="h-4 w-4 text-primary" />
                <span>Keyboard Shortcuts</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setHelpOpen(false)}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="erp-scroll grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto p-5 text-xs sm:grid-cols-2">
              {[
                ["Alt+G / ⌘K", "Go To Reports & Modules"],
                ["Alt+A", "PrimeBot AI Copilot Drawer"],
                ["Alt+F", "Find Masters & Transactions"],
                ["Alt+C", "Inline Create Master"],
                ["F3 / Alt+F3", "Switch / Create Company"],
                ["F4 / F5 / F6 / F7", "Contra / Pay / Rcpt / Jrnl"],
                ["F8 / F9 / F10", "Sales / Purchase / POS"],
                ["Alt+F5 / Alt+F6", "Debit / Credit Note"],
                ["Ctrl+F8 / Ctrl+F9", "Sales / Purchase Orders"],
                ["Alt+F7 / Ctrl+F4", "Production / Payroll Run"],
                ["Ctrl+N / Ctrl+A", "Calculator / Accept Form"],
              ].map(([keys, desc]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between rounded-md border border-border bg-card px-2.5 py-2"
                >
                  <span className="text-muted-foreground">{desc}</span>
                  <kbd className="ml-2 shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
