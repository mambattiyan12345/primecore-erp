"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building2,
  Calculator,
  ChevronDown,
  ChevronRight,
  Download,
  HelpCircle,
  Lock,
  Maximize2,
  Minimize2,
  PowerOff,
  Printer,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useErp } from "@/components/layout/ErpContext";
import { ERP_NAV_ITEMS } from "@/components/layout/TopBar";
import { hasPermission } from "@/lib/auth/rbac";
import {
  COMMON_REPORTS,
  GO_TO_QUICK_ACTIONS,
  PREDEFINED_SAVED_VIEWS,
  REPORT_CATEGORIES,
} from "@/lib/erp/report-catalog";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SlideOver } from "@/components/ui/slide-over";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import { isAltKeyShortcut, isCalculatorShortcut } from "@/lib/ui/nav-utils";
import {
  acquireCtrlNKeyboardLock,
  isFullscreenActive,
  isKeyboardLockSupported,
  isStandalonePwaMode,
  releaseKeyboardLock,
  toggleCtrlNFullscreenMode,
  type BeforeInstallPromptEvent,
} from "@/lib/ui/keyboard-lock";
import { useEscapeStack } from "@/lib/ui/escape-stack";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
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
  status?: string;
  role: string;
  isCurrent: boolean;
}

interface AccountGroupOption {
  id: string;
  code: string;
  name: string;
  nature: string;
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

const F11_FEATURE_ITEMS: Array<{
  key: string;
  label: string;
  description: string;
  category:
    | "Accounting"
    | "Inventory"
    | "Taxation"
    | "Operations"
    | "Finance Apps"
    | "Sales & CRM"
    | "Marketing"
    | "Commerce & POS";
  level: "BASIC" | "MORE" | "ALL";
  defaultValue: boolean;
}> = [
  { key: "enableBillWise", label: "Bill-by-Bill Tracking", description: "Track customer/vendor outstanding bills and ageing", category: "Accounting", level: "BASIC", defaultValue: true },
  { key: "enableCostCentres", label: "Cost Centres & Categories", description: "Departmental & project cost-centre allocations", category: "Accounting", level: "BASIC", defaultValue: true },
  { key: "enableMultiGodown", label: "Multi-Godown & Bins", description: "Warehouse locations, bin stock, and stock transfers", category: "Inventory", level: "BASIC", defaultValue: true },
  { key: "enableBatchTracking", label: "Batch & Serial Tracking", description: "Track manufacturing lots, expiry dates, and serials", category: "Inventory", level: "BASIC", defaultValue: true },
  { key: "enableGst", label: "GST / VAT / Sales Tax Engine", description: "Automated statutory tax calculation & return snapshots", category: "Taxation", level: "BASIC", defaultValue: true },
  { key: "enableTds", label: "AP Vendor TDS (194C/J/I/H/Q)", description: "Deduct TDS strictly on taxable subtotal excluding GST", category: "Taxation", level: "BASIC", defaultValue: true },
  { key: "enableEInvoice", label: "NIC E-Invoice & E-Way Bill", description: "IRP v1.1 JSON & Rule 138 goods E-Way Bill validation", category: "Taxation", level: "BASIC", defaultValue: true },
  // Business Suite Master Switches
  { key: "suiteSalesCrm", label: "Sales & CRM Suite", description: "Enable CRM, Bigin pipelines, RouteIQ, Bookings & DAP workspaces", category: "Sales & CRM", level: "BASIC", defaultValue: true },
  { key: "suiteMarketing", label: "Marketing Suite", description: "Enable Campaigns, Social, Events, Webinars, Surveys, Automation & Sites", category: "Marketing", level: "BASIC", defaultValue: true },
  { key: "suiteCommerce", label: "Commerce Online Storefront", description: "Enable Storefront hub, public /p/store catalog & automated COGS orders", category: "Commerce & POS", level: "BASIC", defaultValue: true },
  { key: "appCheckoutPayments", label: "Checkout & Payments Clearing", description: "Enable hosted /p/pay payment links, gateway clearing (1030) & fee ITC", category: "Finance Apps", level: "BASIC", defaultValue: true },
  { key: "appSign", label: "Sign (E-Signatures)", description: "Enable SHA-256 tamper-evident e-sign envelopes & completion certificates", category: "Finance Apps", level: "BASIC", defaultValue: true },
  // Show More Tier
  { key: "enablePayroll", label: "Payroll & Statutory Compliance", description: "India EPF/ESI/PT/24Q, US FICA/1099-NEC, UK PAYE/NI", category: "Operations", level: "MORE", defaultValue: true },
  { key: "enableMultiCurrency", label: "Multi-Currency & Forex Reval", description: "Foreign currency invoices and unrealized gain/loss runs", category: "Accounting", level: "MORE", defaultValue: true },
  { key: "enableRetainerInvoicing", label: "Retainer / Advance Invoices", description: "Track customer advances in Liability (2220) & apply to invoices", category: "Operations", level: "MORE", defaultValue: true },
  { key: "enableDunningReminders", label: "Automated Payment Dunning", description: "Overdue AR reminder buckets and 1-click customer reminders", category: "Operations", level: "MORE", defaultValue: true },
  { key: "enableJobWork", label: "Manufacturing & Job Work", description: "BOMs, MRP, Production Orders, and Sec 143 Job Work", category: "Inventory", level: "MORE", defaultValue: true },
  { key: "suitePractice", label: "Practice (CA Firm Hub)", description: "Multi-client compliance calendar, workpapers & SAC 998221/998222 billing", category: "Finance Apps", level: "MORE", defaultValue: true },
  { key: "suiteSolo", label: "Solo (Solopreneur Cockpit)", description: "Unified freelancer view for invoices, payment links, expenses & cash", category: "Finance Apps", level: "MORE", defaultValue: true },
  { key: "appThriveLoyalty", label: "Thrive Loyalty & Referrals", description: "Loyalty points (GL 2230), tiers, referrals & POS/Commerce redemption", category: "Sales & CRM", level: "MORE", defaultValue: true },
  { key: "appBookings", label: "Bookings (Appointments)", description: "Public /p/book scheduling pages, .ics exports & consultation billing", category: "Sales & CRM", level: "MORE", defaultValue: true },
  { key: "appFormsSurveys", label: "Forms & Surveys (NPS/CSAT)", description: "DPDP-safe intake forms (/p/form), CRM push & NPS/CSAT surveys (/p/survey)", category: "Marketing", level: "MORE", defaultValue: true },
  { key: "appEventsWebinars", label: "Backstage Events & Webinars", description: "Event microsites, ticket sales (SAC 998596), check-in & live webinars", category: "Marketing", level: "MORE", defaultValue: true },
  { key: "appSocialCampaigns", label: "Campaigns & Social Scheduler", description: "Email/SMS/WhatsApp broadcasts & multi-channel social calendar", category: "Marketing", level: "MORE", defaultValue: true },
  // Show All Tier
  { key: "enableBudgetControls", label: "Budgets & Variance Controls", description: "Fiscal year budget caps and variance alerts", category: "Accounting", level: "ALL", defaultValue: true },
  { key: "enableMakerCheckerApprovals", label: "Maker-Checker Approval Matrix", description: "Enforce SoD workflows above voucher value thresholds", category: "Operations", level: "ALL", defaultValue: true },
  { key: "enableFixedAssetsScheduleII", label: "Fixed Assets (Schedule II & IT Sec 32)", description: "Dual books/tax depreciation with pro-rata day counts", category: "Accounting", level: "ALL", defaultValue: true },
  { key: "enablePosRegister", label: "Retail POS Register (F10)", description: "Split-tender checkout, shift float & 80mm thermal receipts", category: "Commerce & POS", level: "ALL", defaultValue: true },
  { key: "appVoiceSalesIq", label: "Voice (PBX/CDR) & SalesIQ Chat", description: "Cloud telephony call logs, IVR rules & website live chat transcripts", category: "Sales & CRM", level: "ALL", defaultValue: true },
  { key: "appAcademy", label: "TrainerCentral Academy (LMS)", description: "Course builder, public /p/course enrollments, certificates & SAC 999293", category: "Sales & CRM", level: "ALL", defaultValue: true },
  { key: "appSitesLanding", label: "Sites, LandingPage & Linkthread", description: "Declarative JSON website builder, campaign funnels & social bio links", category: "Marketing", level: "ALL", defaultValue: true },
  { key: "appTouchPointPublish", label: "TouchPoint (Cards/QR) & Publish", description: "Digital vCards (/p/card), dynamic QR codes (/p/qr) & local listings", category: "Sales & CRM", level: "ALL", defaultValue: true },
  { key: "appDapCommandCenter", label: "DAP Tours & CommandCenter CX", description: "In-app ERP onboarding tours & cross-channel CX journey orchestration", category: "Sales & CRM", level: "ALL", defaultValue: true },
  { key: "appCommunitySpaces", label: "CommunitySpaces Forums", description: "Branded customer forums (/p/community) with optional paid tiers", category: "Marketing", level: "ALL", defaultValue: true },
];

const F12_CONFIG_ITEMS: Array<{
  key: string;
  label: string;
  description: string;
  level: "BASIC" | "MORE" | "ALL";
  defaultValue: boolean;
}> = [
  { key: "showLiveAdvisorBanner", label: "Live CA & Compliance Advisor Banner", description: "Show real-time What to Do / What Not to Do guidance on forms", level: "BASIC", defaultValue: true },
  { key: "autoComputeDueDateFromTerms", label: "Auto-Compute Due Date from Payment Terms", description: "Automatically fill invoice/bill due date from party terms", level: "BASIC", defaultValue: true },
  { key: "showVoucherNarrationPrompt", label: "Warn on Blank Voucher Narration", description: "Highlight empty narration before posting vouchers", level: "BASIC", defaultValue: true },
  { key: "showHsnSacOnVoucher", label: "Show HSN/SAC & Tax Columns by Default", description: "Display statutory item tax code columns on invoice/bill grids", level: "BASIC", defaultValue: true },
  { key: "defaultDetailedReports", label: "Open Reports in Detailed Mode (Alt+F1)", description: "Expand account/document drill-down details automatically", level: "MORE", defaultValue: false },
  { key: "includeDraftsInReportBasis", label: "Include Drafts in Report Basis (Ctrl+B)", description: "Default Report Suite basis to All Vouchers (Posted + Drafts)", level: "MORE", defaultValue: false },
  { key: "compactTableDensity", label: "Compact Data Table Density", description: "Tighter row padding for Power Mode financial grids", level: "MORE", defaultValue: false },
  { key: "showShortcutHints", label: "Show Keyboard Shortcut Badges", description: "Display TallyPrime <kbd> shortcut hints in navigation & top bar", level: "ALL", defaultValue: true },
  { key: "confirmBeforePostingVoucher", label: "Confirm Before Posting Vouchers", description: "Prompt confirmation dialog before final voucher posting", level: "ALL", defaultValue: false },
  { key: "roundOffInvoiceTotals", label: "Auto Round-Off Invoice Grand Totals", description: "Round commercial invoice totals to nearest whole unit", level: "ALL", defaultValue: false },
];

export function PowerCommandBar() {
  const {
    user,
    organization,
    uxMode,
    featureFlags,
    setFeatureFlags,
    isSuiteFeatureEnabled,
    uiConfig,
    setUiConfig,
    featuresDrawerOpen,
    setFeaturesDrawerOpen,
    featuresTab,
    setFeaturesTab,
    suiteLauncherOpen,
    setSuiteLauncherOpen,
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
    shutModalOpen,
    setShutModalOpen,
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
  const [ctrlNLocked, setCtrlNLocked] = useState(false);
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const [standaloneApp, setStandaloneApp] = useState(false);
  const [keyboardLockSupported, setKeyboardLockSupported] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);

  const [companies, setCompanies] = useState<CompanyEntry[]>([]);
  const [newCompName, setNewCompName] = useState("");
  const [newCompCurrency, setNewCompCurrency] = useState("INR");
  const [newCompRegime, setNewCompRegime] = useState("INDIA_GST");
  const [compStatus, setCompStatus] = useState<string | null>(null);
  const [compBusyId, setCompBusyId] = useState<string | null>(null);
  const [shutReason, setShutReason] = useState("");
  const [shutBusy, setShutBusy] = useState(false);
  const [shutError, setShutError] = useState<string | null>(null);

  const [masterKind, setMasterKind] = useState<
    "PARTY" | "LEDGER" | "ITEM" | "GODOWN" | "UOM" | "COST_CENTRE"
  >("PARTY");
  const [mCode, setMCode] = useState("");
  const [mName, setMName] = useState("");
  const [mPartyType, setMPartyType] = useState<"CUSTOMER" | "VENDOR">("CUSTOMER");
  const [accountGroups, setAccountGroups] = useState<AccountGroupOption[]>([]);
  const [mLedgerGroupId, setMLedgerGroupId] = useState("");
  const [mItemType, setMItemType] = useState<
    "FINISHED_GOOD" | "RAW_MATERIAL" | "SUB_ASSEMBLY" | "CONSUMABLE" | "SERVICE"
  >("FINISHED_GOOD");
  const [mCategoryName, setMCategoryName] = useState("Departments");
  const [mPrice, setMPrice] = useState("100");
  const [mStatus, setMStatus] = useState<string | null>(null);

  const [featureDisclosure, setFeatureDisclosure] = useState<"BASIC" | "MORE" | "ALL">("BASIC");
  const [draftFeatures, setDraftFeatures] = useState<Record<string, boolean>>({});
  const [draftUiConfig, setDraftUiConfig] = useState<Record<string, boolean>>({});
  const [featuresSaving, setFeaturesSaving] = useState(false);
  const [featuresMsg, setFeaturesMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const router = useRouter();

  // Register overlays on global LIFO Escape stack (higher priority dismisses first)
  useEscapeStack(botDrawerOpen, () => setBotDrawerOpen(false), 40);
  useEscapeStack(calcOpen, () => setCalcOpen(false), 45);
  useEscapeStack(featuresDrawerOpen, () => setFeaturesDrawerOpen(false), 48);
  useEscapeStack(goToOpen, () => setGoToOpen(false), 50);
  useEscapeStack(findOpen, () => setFindOpen(false), 50);
  useEscapeStack(companyModalOpen, () => setCompanyModalOpen(false), 50);
  useEscapeStack(helpOpen, () => setHelpOpen(false), 50);
  useEscapeStack(suiteLauncherOpen, () => setSuiteLauncherOpen(false), 52);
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
    setCompStatus(null);
    fetch("/api/organization/companies")
      .then((r) => r.json())
      .then((d) => setCompanies(d.companies ?? []))
      .catch(() => null);
  }, [companyModalOpen]);

  useEffect(() => {
    if (!featuresDrawerOpen) return;
    setFeaturesMsg(null);
    const fInit: Record<string, boolean> = {};
    for (const it of F11_FEATURE_ITEMS) {
      fInit[it.key] =
        typeof featureFlags[it.key] === "boolean"
          ? (featureFlags[it.key] as boolean)
          : it.defaultValue;
    }
    const cInit: Record<string, boolean> = {};
    for (const it of F12_CONFIG_ITEMS) {
      cInit[it.key] =
        typeof uiConfig[it.key] === "boolean" ? (uiConfig[it.key] as boolean) : it.defaultValue;
    }
    setDraftFeatures(fInit);
    setDraftUiConfig(cInit);
  }, [featuresDrawerOpen, featureFlags, uiConfig]);

  async function handleSaveFeaturesAndConfig() {
    setFeaturesSaving(true);
    setFeaturesMsg(null);
    try {
      const nextFeatureFlags = { ...featureFlags, ...draftFeatures };
      const nextUiConfig = { ...uiConfig, ...draftUiConfig };
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_FEATURES",
          organizationId: organization.id,
          featureFlagsJson: nextFeatureFlags,
          uiConfigJson: nextUiConfig,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeaturesMsg({ tone: "err", text: data.error ?? "Failed to save configuration." });
        return;
      }
      setFeatureFlags(nextFeatureFlags);
      setUiConfig(nextUiConfig);
      setFeaturesMsg({
        tone: "ok",
        text: "F11 Features & F12 Configure preferences saved to company profile.",
      });
    } catch {
      setFeaturesMsg({ tone: "err", text: "Network error while saving settings." });
    } finally {
      setFeaturesSaving(false);
    }
  }

  useEffect(() => {
    if (!altCOpen || masterKind !== "LEDGER") return;
    fetch("/api/accounting/accounts")
      .then((r) => r.json())
      .then((d) => {
        const list = Array.isArray(d.groups) ? (d.groups as AccountGroupOption[]) : [];
        setAccountGroups(list);
        setMLedgerGroupId((prev) =>
          prev && list.some((g) => g.id === prev) ? prev : list[0]?.id ?? ""
        );
      })
      .catch(() => null);
  }, [altCOpen, masterKind]);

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
    setStandaloneApp(isStandalonePwaMode());
    setKeyboardLockSupported(isKeyboardLockSupported());

    async function syncFullscreenLock() {
      const fs = isFullscreenActive();
      setFullscreenActive(fs);
      if (fs) {
        const locked = await acquireCtrlNKeyboardLock();
        setCtrlNLocked(locked);
      } else {
        releaseKeyboardLock();
        setCtrlNLocked(false);
      }
    }

    void syncFullscreenLock();
    document.addEventListener("fullscreenchange", syncFullscreenLock);

    function onBeforeInstallPrompt(ev: Event) {
      ev.preventDefault();
      setInstallPromptEvent(ev as BeforeInstallPromptEvent);
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);

    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreenLock);
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      releaseKeyboardLock();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (isAltKeyShortcut(e, "s")) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        setGoToOpen(false);
        setFindOpen(false);
        setSuiteLauncherOpen((prev) => !prev);
        return;
      }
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
      if (isCalculatorShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        if (e.repeat) return;
        setCalcOpen((prev) => !prev);
        return;
      }
      if (e.key === "F1" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
        return;
      }
      if (e.key === "F11" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setFeaturesTab("F11");
        setFeaturesDrawerOpen((prev) => (featuresTab === "F11" ? !prev : true));
        return;
      }
      if (e.key === "F12" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setFeaturesTab("F12");
        setFeaturesDrawerOpen((prev) => (featuresTab === "F12" ? !prev : true));
        return;
      }
      if (e.ctrlKey && e.key === "F3") {
        e.preventDefault();
        setCompanyModalOpen(false);
        setShutError(null);
        setShutModalOpen(true);
        return;
      }
      if (e.altKey && e.key === "F3") {
        e.preventDefault();
        setCompanyModalOpen((prev) => !prev);
        return;
      }
      if (isAltKeyShortcut(e, "k")) {
        e.preventDefault();
        setGoToOpen(false);
        setFindOpen(false);
        setCompanyModalOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        router.push("/settings/companies?action=split");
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
    setSuiteLauncherOpen,
    setGoToOpen,
    setFindOpen,
    setAltCOpen,
    setHelpOpen,
    setCalcOpen,
    setCompanyModalOpen,
    setShutModalOpen,
    setBotDrawerOpen,
    setFeaturesDrawerOpen,
    setFeaturesTab,
    featuresTab,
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
      let targetGroupId = mLedgerGroupId;
      if (!targetGroupId) {
        const accRes = await fetch("/api/accounting/accounts");
        const accData = await accRes.json();
        targetGroupId = accData.groups?.[0]?.id ?? "";
      }
      if (!targetGroupId) {
        setMStatus("Create an Account Group first in Chart of Accounts.");
        return;
      }
      const res = await fetch("/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name, groupId: targetGroupId }),
      });
      if (res.ok) {
        setMCode("");
        setMName("");
        setMStatus("Ledger account created inline under the selected Account Group.");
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
    setCompBusyId(orgId);
    try {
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
    } finally {
      setCompBusyId(null);
    }
  }

  async function handleQuickLifecycle(orgId: string, action: "SHUT" | "REOPEN" | "RESTORE") {
    setCompStatus(null);
    setCompBusyId(orgId);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          organizationId: orgId,
          switchImmediately: action !== "SHUT",
        }),
      });
      const d = await res.json();
      if (res.ok) {
        setCompanyModalOpen(false);
        window.location.reload();
      } else {
        setCompStatus(d.error ?? `Failed to ${action.toLowerCase()} company.`);
      }
    } finally {
      setCompBusyId(null);
    }
  }

  async function handleConfirmShutActiveCompany(e: React.FormEvent) {
    e.preventDefault();
    setShutError(null);
    setShutBusy(true);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SHUT",
          organizationId: organization.id,
          reason: shutReason.trim() || "Shut Company (Ctrl+F3)",
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setShutError(d.error ?? "Unable to shut active company.");
        return;
      }
      setShutReason("");
      setShutModalOpen(false);
      window.location.reload();
    } catch {
      setShutError("Network error while shutting company.");
    } finally {
      setShutBusy(false);
    }
  }

  async function handleCreateCompany(e: React.FormEvent) {
    e.preventDefault();
    setCompStatus(null);
    setCompBusyId("__creating__");
    try {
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
    } catch {
      setCompStatus("Network error while creating company.");
    } finally {
      setCompBusyId(null);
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
        (!item.requiredPermission || hasPermission(user.role, item.requiredPermission)) &&
        isSuiteFeatureEnabled(item.suiteFlagKey) &&
        isSuiteFeatureEnabled(item.featureFlagKey) &&
        (item.label.toLowerCase().includes(q) ||
          item.section.toLowerCase().includes(q) ||
          (item.shortcut ?? "").toLowerCase().includes(q))
    );
  }, [q, user.role, isSuiteFeatureEnabled]);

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
              onClick={() => {
                setFeaturesTab("F11");
                setFeaturesDrawerOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
              title="TallyPrime Company Features (F11) & Configure (F12)"
            >
              <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] text-foreground">
                F11/F12
              </kbd>
              <span>Features</span>
            </button>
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
              onClick={() => setSuiteLauncherOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
              title="Open App Suite Launcher (Alt+S)"
            >
              <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px] font-semibold text-primary dark:text-indigo-300">
                Alt+S
              </kbd>
              <span>Suites</span>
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

      {/* Multi-Company Menu, Switcher & Quick Creator Modal (Alt+K / F3 / Alt+F3) */}
      {companyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setCompanyModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Company Menu"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Building2 className="h-4 w-4 text-primary" />
                <span>Company Menu — Switch, Shut &amp; Create</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+K / F3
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
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">
                  Full lifecycle: Alter, Archive Vault, Safe Delete, FY Split (<kbd className="font-mono text-[10px]">Alt+Y</kbd>) &amp; Group Consolidation
                </span>
                <Link
                  href="/settings/companies"
                  onClick={() => setCompanyModalOpen(false)}
                  className="font-semibold text-primary underline-offset-2 hover:underline"
                >
                  Manage Companies →
                </Link>
              </div>

              {compStatus && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {compStatus}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>Your Companies ({companies.length})</span>
                  <span>Ctrl+F3 shuts active company</span>
                </div>
                <div className="erp-scroll max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {companies.map((c) => {
                    const regimeLabel =
                      TAX_REGIMES[c.activeTaxRegime as SupportedTaxRegime]?.shortLabel ??
                      c.activeTaxRegime;
                    const status = c.status ?? "ACTIVE";
                    const busy = compBusyId === c.organizationId;
                    return (
                      <div
                        key={c.organizationId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-foreground">{c.name}</span>
                            <Badge variant={statusBadgeVariant(status)} dot>
                              {humanizeEnum(status)}
                            </Badge>
                            {c.isCurrent && (
                              <Badge variant="outline">Current</Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {c.baseCurrencyCode} · {regimeLabel} · {humanizeEnum(c.role)}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {status === "ACTIVE" && !c.isCurrent && (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleSwitchCompany(c.organizationId)}
                            >
                              Switch
                            </Button>
                          )}
                          {status === "ACTIVE" && (c.role === "OWNER" || c.role === "ADMIN") && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={busy}
                              title="Shut Company (Ctrl+F3) — zero data loss"
                              onClick={() => handleQuickLifecycle(c.organizationId, "SHUT")}
                            >
                              <PowerOff className="mr-1 h-3 w-3" />
                              Shut
                            </Button>
                          )}
                          {status === "SHUT" && (c.role === "OWNER" || c.role === "ADMIN") && (
                            <Button
                              size="xs"
                              variant="default"
                              disabled={busy}
                              onClick={() => handleQuickLifecycle(c.organizationId, "REOPEN")}
                            >
                              <RefreshCw className="mr-1 h-3 w-3" />
                              Re-open
                            </Button>
                          )}
                          {status === "ARCHIVED" && !c.isCurrent && (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleSwitchCompany(c.organizationId)}
                            >
                              View Vault
                            </Button>
                          )}
                          {status === "ARCHIVED" && (c.role === "OWNER" || c.role === "ADMIN") && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => handleQuickLifecycle(c.organizationId, "RESTORE")}
                            >
                              Restore
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <form onSubmit={handleCreateCompany} className="space-y-3 border-t border-border pt-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Quick Create New Company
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
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Base Currency" htmlFor="new-company-curr">
                    <Select
                      id="new-company-curr"
                      value={newCompCurrency}
                      onChange={(e) => setNewCompCurrency(e.target.value)}
                    >
                      <option value="INR">INR (Indian Rupee)</option>
                      <option value="USD">USD (US Dollar)</option>
                      <option value="GBP">GBP (British Pound)</option>
                      <option value="EUR">EUR (Euro)</option>
                      <option value="AED">AED (UAE Dirham)</option>
                      <option value="SAR">SAR (Saudi Riyal)</option>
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
                <Button type="submit" className="w-full" size="sm" disabled={compBusyId === "__creating__"}>
                  {compBusyId === "__creating__" ? "Creating Company..." : "Create Company & Switch"}
                </Button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Ctrl+F3 Shut Active Company Confirmation Modal */}
      <Modal
        open={shutModalOpen}
        onClose={() => setShutModalOpen(false)}
        title="Shut Active Company"
        description={`Unload "${organization.name}" cleanly from your active workspace without losing any data.`}
        badge={
          <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            Ctrl+F3
          </kbd>
        }
        size="sm"
      >
        <form onSubmit={handleConfirmShutActiveCompany} className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            All vouchers, ledgers, GST/TDS filings, and MCA EditLogs remain 100% preserved. If you have another active company, your workspace will switch automatically; otherwise you will see the Company Shut lobby to re-open anytime.
          </div>
          <Field label="Reason (Optional — Logged to EditLog)" htmlFor="ctrl-f3-shut-reason">
            <Input
              id="ctrl-f3-shut-reason"
              placeholder="e.g. End of day close / switching entity"
              value={shutReason}
              onChange={(e) => setShutReason(e.target.value)}
            />
          </Field>
          {shutError && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {shutError}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={() => setShutModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={shutBusy || organization.status !== "ACTIVE"}>
              <PowerOff className="mr-1.5 h-3.5 w-3.5" />
              {shutBusy ? "Shutting..." : "Shut Company"}
            </Button>
          </div>
        </form>
      </Modal>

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
              {masterKind === "LEDGER" && (
                <Field label="Account Group" htmlFor="altc-ledger-group" required>
                  <Select
                    id="altc-ledger-group"
                    required
                    value={mLedgerGroupId}
                    onChange={(e) => setMLedgerGroupId(e.target.value)}
                  >
                    {accountGroups.length === 0 ? (
                      <option value="">Loading Account Groups...</option>
                    ) : (
                      accountGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({humanizeEnum(g.nature)})
                        </option>
                      ))
                    )}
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

      {/* Ctrl+N / Alt+N Inline Calculator Dock */}
      {calcOpen && (
        <div
          role="region"
          aria-label="Inline Calculator"
          className={cn(
            "no-print fixed left-0 right-0 z-40 border-t border-border bg-popover px-4 py-2.5 shadow-2xl",
            uxMode === "POWER" ? "bottom-8" : "bottom-0"
          )}
        >
          <div className="mx-auto flex max-w-5xl flex-col gap-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Calculator className="h-4 w-4 text-primary" />
                <span>Calculator</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Ctrl+N
                </kbd>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+N
                </kbd>
                {ctrlNLocked || standaloneApp ? (
                  <Badge variant="success" className="gap-1 text-[10px]">
                    <Lock className="h-2.5 w-2.5" />
                    Ctrl+N Active
                  </Badge>
                ) : (
                  <span className="hidden text-[11px] font-normal text-muted-foreground md:inline">
                    Browser tabs reserve Ctrl+N for New Window — enable Fullscreen Ctrl+N Mode or press Alt+N
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {keyboardLockSupported && (
                  <Button
                    type="button"
                    size="sm"
                    variant={fullscreenActive ? "secondary" : "outline"}
                    className="h-7 px-2 text-[11px]"
                    onClick={async () => {
                      const res = await toggleCtrlNFullscreenMode();
                      setFullscreenActive(res.fullscreen);
                      setCtrlNLocked(res.locked);
                    }}
                  >
                    {fullscreenActive ? (
                      <>
                        <Minimize2 className="h-3 w-3" />
                        Exit Fullscreen
                      </>
                    ) : (
                      <>
                        <Maximize2 className="h-3 w-3" />
                        Lock Ctrl+N (Fullscreen)
                      </>
                    )}
                  </Button>
                )}
                {installPromptEvent && !standaloneApp && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={async () => {
                      await installPromptEvent.prompt();
                      const choice = await installPromptEvent.userChoice;
                      if (choice.outcome === "accepted") {
                        setInstallPromptEvent(null);
                      }
                    }}
                  >
                    <Download className="h-3 w-3" />
                    Install App
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                ["Alt+S", "App Suite Launcher (41 Apps)"],
                ["Alt+G / ⌘K", "Go To Reports & Modules"],
                ["Alt+A", "PrimeBot AI Copilot Drawer"],
                ["Alt+F", "Find Masters & Transactions"],
                ["Alt+C", "Inline Create Master"],
                ["Alt+K / F3", "Company Menu & Switcher"],
                ["Ctrl+F3", "Shut Active Company (Zero Data Loss)"],
                ["F11 / F12", "Company Features / Configure Drawer"],
                ["Alt+Y", "Data Menu (FY Split & Backup)"],
                ["F4 / F5 / F6 / F7", "Contra / Pay / Rcpt / Jrnl"],
                ["F8 / F9 / F10", "Sales / Purchase / POS"],
                ["Alt+F5 / Alt+F6", "Debit / Credit Note"],
                ["Ctrl+F8 / Ctrl+F9", "Sales / Purchase Orders"],
                ["Alt+F7 / Ctrl+F4", "Production / Payroll Run"],
                ["Ctrl+N / Alt+N", "Calculator (Ctrl+N in Fullscreen/App)"],
                ["Ctrl+A", "Accept / Quick Save Form"],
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
      {/* TallyPrime F11 Company Features & F12 Configure Drawer */}
      <SlideOver
        open={featuresDrawerOpen}
        onClose={() => setFeaturesDrawerOpen(false)}
        title={featuresTab === "F11" ? "F11: Company Features" : "F12: Configure Preferences"}
        description={`${organization.name} • Progressive Disclosure (Basic -> Show More -> Show All)`}
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Persists to company profile with EditLog audit trail
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFeaturesDrawerOpen(false)}
              >
                Close
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={featuresSaving}
                onClick={handleSaveFeaturesAndConfig}
              >
                {featuresSaving ? "Saving..." : "Save Configuration"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="inline-flex rounded-md border border-border bg-muted p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFeaturesTab("F11")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-sm px-3 py-1 font-medium transition-colors",
                  featuresTab === "F11"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>F11 Features</span>
              </button>
              <button
                type="button"
                onClick={() => setFeaturesTab("F12")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-sm px-3 py-1 font-medium transition-colors",
                  featuresTab === "F12"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span>F12 Configure</span>
              </button>
            </div>

            <div className="inline-flex items-center gap-1 text-[11px]">
              <span className="text-muted-foreground">Detail:</span>
              {(["BASIC", "MORE", "ALL"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setFeatureDisclosure(lvl)}
                  className={cn(
                    "rounded-md border px-2 py-0.5 font-medium transition-colors",
                    featureDisclosure === lvl
                      ? "border-primary bg-primary/10 text-primary dark:text-indigo-300"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  {lvl === "BASIC" ? "Basic" : lvl === "MORE" ? "Show More" : "Show All"}
                </button>
              ))}
            </div>
          </div>

          {featuresMsg && (
            <div
              role="status"
              className={cn(
                "rounded-md border px-3 py-2 text-xs",
                featuresMsg.tone === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/30 bg-destructive/10 text-destructive"
              )}
            >
              {featuresMsg.text}
            </div>
          )}

          {featuresTab === "F11" ? (
            <div className="space-y-2.5">
              {F11_FEATURE_ITEMS.filter(
                (it) =>
                  featureDisclosure === "ALL" ||
                  (featureDisclosure === "MORE" ? it.level !== "ALL" : it.level === "BASIC")
              ).map((it) => {
                const checked = Boolean(draftFeatures[it.key]);
                return (
                  <label
                    key={it.key}
                    className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/40"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <span>{it.label}</span>
                        <Badge variant="outline">{it.category}</Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{it.description}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setDraftFeatures((prev) => ({ ...prev, [it.key]: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-primary"
                    />
                  </label>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2.5">
              {F12_CONFIG_ITEMS.filter(
                (it) =>
                  featureDisclosure === "ALL" ||
                  (featureDisclosure === "MORE" ? it.level !== "ALL" : it.level === "BASIC")
              ).map((it) => {
                const checked = Boolean(draftUiConfig[it.key]);
                return (
                  <label
                    key={it.key}
                    className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/40"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium text-foreground">{it.label}</div>
                      <p className="text-[11px] text-muted-foreground">{it.description}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setDraftUiConfig((prev) => ({ ...prev, [it.key]: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-primary"
                    />
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </SlideOver>
    </>
  );
}
