"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  GitFork,
  Layers,
  Pencil,
  Play,
  Plus,
  PowerOff,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { AccountingAdvisorBanner } from "@/components/shared/AccountingAdvisorBanner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useErp } from "@/components/layout/ErpContext";
import { d } from "@/lib/decimal";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import type { SupportedTaxRegime } from "@/types/tax";

interface CompanyRecord {
  organizationId: string;
  name: string;
  legalName: string | null;
  baseCurrencyCode: string;
  activeTaxRegime: string;
  status: "ACTIVE" | "SHUT" | "ARCHIVED";
  gstin: string | null;
  pan: string | null;
  tan: string | null;
  cin: string | null;
  ein: string | null;
  vatNumber: string | null;
  msmeUdyamNumber: string | null;
  lutNumber: string | null;
  lutValidUntil: string | null;
  fyStartMonth: number;
  booksBeginningFrom: string | null;
  logoUrl: string | null;
  shutAt: string | null;
  shutReason: string | null;
  archivedAt: string | null;
  role: string;
  isCurrent: boolean;
}

interface GroupCompanyRecord {
  id: string;
  name: string;
  reportingCurrencyCode: string;
  description: string | null;
  members: Array<{
    id: string;
    memberOrganizationId: string;
    ownershipPct: string;
    memberOrganization: {
      id: string;
      name: string;
      baseCurrencyCode: string;
      activeTaxRegime: string;
      status: string;
    };
  }>;
}

interface DeleteImpactPayload {
  organizationId: string;
  name: string;
  status: string;
  isOwner: boolean;
  counts: {
    postedVouchers: number;
    totalVouchers: number;
    salesInvoices: number;
    vendorBills: number;
    payrollRuns: number;
    taxFilings: number;
    editLogs: number;
    parties: number;
    items: number;
  };
  affectedUsers: Array<{
    userId: string;
    email: string;
    fullName: string;
    hasFallbackActiveOrg: boolean;
    fallbackOrganizationName: string | null;
  }>;
  strandedUsersCount: number;
  canHardDelete: boolean;
  recommendedAction: string;
  blockingReasons: string[];
}

interface SplitVerificationPayload {
  canSplit: boolean;
  splitDate: string;
  cutoffAsOfDate: string;
  errors: string[];
  warnings: string[];
  stats: {
    postedVouchersBeforeSplit: number;
    draftVouchersBeforeSplit: number;
    unbalancedVouchersCount: number;
    openInvoicesCount: number;
    openBillsCount: number;
    closingTrialBalanceBalanced: boolean;
    retainedEarningsCarryForward: string;
    accountsWithNonZeroOpening: number;
  };
}

interface ConsolidatedPayload {
  groupCompany: {
    id: string;
    name: string;
    reportingCurrencyCode: string;
    description: string | null;
    memberCount: number;
  };
  period: { fromDate: string | null; asOfDate: string };
  summary: {
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
    cashClosing: string;
  };
  trialBalance: {
    rows: Array<{
      code: string;
      name: string;
      nature: string;
      groupName: string;
      closingDebit: string;
      closingCredit: string;
    }>;
    totals: { closingDebit: string; closingCredit: string; isBalanced: boolean };
  };
  memberComparisons: Array<{
    organizationId: string;
    name: string;
    baseCurrencyCode: string;
    status: string;
    ownershipPct: string;
    fxRateToReporting: string;
    fxRateMissing: boolean;
    totalIncome: string;
    totalExpense: string;
    netProfit: string;
    totalAssets: string;
    totalLiabilities: string;
    totalEquityIncludingProfit: string;
    cashClosing: string;
  }>;
}

const MONTH_SHORT_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function formatFyStartLabel(month: number): string {
  const idx = Math.min(12, Math.max(1, Math.trunc(month))) - 1;
  const endIdx = (idx + 11) % 12;
  return `${MONTH_SHORT_NAMES[idx]}–${MONTH_SHORT_NAMES[endIdx]}`;
}

const MONTH_OPTIONS = [
  { value: 4, label: "April – March (India / UK Financial Year)" },
  { value: 1, label: "January – December (US / Calendar Year)" },
  { value: 7, label: "July – June (Australia / Mid-Year)" },
  { value: 10, label: "October – September (Federal FY)" },
];

export default function ManageCompaniesPage() {
  const { organization } = useErp();
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [groupCompanies, setGroupCompanies] = useState<GroupCompanyRecord[]>([]);
  const [activeTab, setActiveTab] = useState<"COMPANIES" | "GROUPS">("COMPANIES");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SHUT" | "ARCHIVED">("ALL");
  const [banner, setBanner] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Create Company Wizard SlideOver
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState("");
  const [cLegalName, setCLegalName] = useState("");
  const [cCurrency, setCCurrency] = useState("INR");
  const [cRegime, setCRegime] = useState<SupportedTaxRegime>("INDIA_GST");
  const [cFyStart, setCFyStart] = useState(4);
  const [cBooksFrom, setCBooksFrom] = useState("");
  const [cGstin, setCGstin] = useState("");
  const [cPan, setCPan] = useState("");
  const [cTan, setCTan] = useState("");
  const [cCin, setCCin] = useState("");
  const [cMsme, setCMsme] = useState("");
  const [cSwitchNow, setCSwitchNow] = useState(true);

  // Alter Company SlideOver
  const [alterTarget, setAlterTarget] = useState<CompanyRecord | null>(null);
  const [aName, setAName] = useState("");
  const [aLegalName, setALegalName] = useState("");
  const [aGstin, setAGstin] = useState("");
  const [aPan, setAPan] = useState("");
  const [aTan, setATan] = useState("");
  const [aCin, setACin] = useState("");
  const [aEin, setAEin] = useState("");
  const [aVat, setAVat] = useState("");
  const [aMsme, setAMsme] = useState("");
  const [aLut, setALut] = useState("");
  const [aLutValid, setALutValid] = useState("");
  const [aLogoUrl, setALogoUrl] = useState("");

  // Shut Modal
  const [shutTarget, setShutTarget] = useState<CompanyRecord | null>(null);
  const [shutReason, setShutReason] = useState("");

  // Safe Delete Modal
  const [deleteTarget, setDeleteTarget] = useState<CompanyRecord | null>(null);
  const [deleteImpact, setDeleteImpact] = useState<DeleteImpactPayload | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState("");

  // FY Split Modal (Alt+Y)
  const [splitTarget, setSplitTarget] = useState<CompanyRecord | null>(null);
  const [splitDate, setSplitDate] = useState(`${new Date().getUTCFullYear()}-04-01`);
  const [splitNewName, setSplitNewName] = useState("");
  const [splitCarryMasters, setSplitCarryMasters] = useState(true);
  const [splitVerification, setSplitVerification] = useState<SplitVerificationPayload | null>(null);
  const [splitVerifying, setSplitVerifying] = useState(false);

  // Group Company Creation & Consolidation
  const [groupCreateOpen, setGroupCreateOpen] = useState(false);
  const [gName, setGName] = useState("");
  const [gCurrency, setGCurrency] = useState("INR");
  const [gDesc, setGDesc] = useState("");
  const [gSelectedMembers, setGSelectedMembers] = useState<Record<string, string>>({});
  const [consolidated, setConsolidated] = useState<ConsolidatedPayload | null>(null);
  const [consolidatedLoading, setConsolidatedLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/organization/companies");
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to load companies." });
        return;
      }
      setCompanies(Array.isArray(data.companies) ? data.companies : []);
      setGroupCompanies(Array.isArray(data.groupCompanies) ? data.groupCompanies : []);
    } catch {
      setBanner({ tone: "error", text: "Network error while loading companies." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Honor Alt+Y shortcut navigation (`/settings/companies?action=split`)
  useEffect(() => {
    if (loading || companies.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "split") {
      const current = companies.find((c) => c.isCurrent && c.status === "ACTIVE");
      if (current) {
        setSplitTarget(current);
        setSplitVerification(null);
        setSplitNewName("");
      }
      window.history.replaceState({}, "", "/settings/companies");
    }
  }, [loading, companies]);

  const counts = useMemo(() => {
    let active = 0;
    let shut = 0;
    let archived = 0;
    for (const c of companies) {
      if (c.status === "ACTIVE") active += 1;
      else if (c.status === "SHUT") shut += 1;
      else if (c.status === "ARCHIVED") archived += 1;
    }
    return { active, shut, archived, groups: groupCompanies.length };
  }, [companies, groupCompanies]);

  const filteredCompanies = useMemo(() => {
    if (statusFilter === "ALL") return companies;
    return companies.filter((c) => c.status === statusFilter);
  }, [companies, statusFilter]);

  function openAlter(c: CompanyRecord) {
    setAlterTarget(c);
    setAName(c.name);
    setALegalName(c.legalName ?? "");
    setAGstin(c.gstin ?? "");
    setAPan(c.pan ?? "");
    setATan(c.tan ?? "");
    setACin(c.cin ?? "");
    setAEin(c.ein ?? "");
    setAVat(c.vatNumber ?? "");
    setAMsme(c.msmeUdyamNumber ?? "");
    setALut(c.lutNumber ?? "");
    setALutValid(c.lutValidUntil ? c.lutValidUntil.slice(0, 10) : "");
    setALogoUrl(c.logoUrl ?? "");
  }

  async function openSafeDelete(c: CompanyRecord) {
    setDeleteTarget(c);
    setDeleteImpact(null);
    setConfirmDeleteName("");
    setDeleteLoading(true);
    try {
      const res = await fetch(
        `/api/organization/companies?action=DELETE_IMPACT&organizationId=${encodeURIComponent(c.organizationId)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to inspect delete impact." });
        setDeleteTarget(null);
        return;
      }
      setDeleteImpact(data.impact);
    } catch {
      setBanner({ tone: "error", text: "Network error while inspecting delete impact." });
      setDeleteTarget(null);
    } finally {
      setDeleteLoading(false);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusyAction("CREATE");
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          name: cName,
          legalName: cLegalName || undefined,
          baseCurrencyCode: cCurrency,
          activeTaxRegime: cRegime,
          fyStartMonth: cFyStart,
          booksBeginningFrom: cBooksFrom || null,
          gstin: cGstin || null,
          pan: cPan || null,
          tan: cTan || null,
          cin: cCin || null,
          msmeUdyamNumber: cMsme || null,
          switchImmediately: cSwitchNow,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to create company." });
        return;
      }
      setCreateOpen(false);
      setCName("");
      setCLegalName("");
      setCGstin("");
      setCPan("");
      setCTan("");
      setCCin("");
      setCMsme("");
      if (cSwitchNow) {
        window.location.reload();
      } else {
        setBanner({ tone: "success", text: `Created "${data.organization.name}" (${data.fiscalYearCode}) with 28-group COA.` });
        await loadAll();
      }
    } catch {
      setBanner({ tone: "error", text: "Network error while creating company." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAlterSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!alterTarget) return;
    setBusyAction("ALTER");
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ALTER",
          organizationId: alterTarget.organizationId,
          name: aName,
          legalName: aLegalName || null,
          gstin: aGstin || null,
          pan: aPan || null,
          tan: aTan || null,
          cin: aCin || null,
          ein: aEin || null,
          vatNumber: aVat || null,
          msmeUdyamNumber: aMsme || null,
          lutNumber: aLut || null,
          lutValidUntil: aLutValid || null,
          logoUrl: aLogoUrl || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to update company profile." });
        return;
      }
      setAlterTarget(null);
      setBanner({ tone: "success", text: `Updated "${data.organization.name}" and logged to MCA EditLog.` });
      await loadAll();
    } catch {
      setBanner({ tone: "error", text: "Network error while saving company changes." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLifecyclePatch(
    orgId: string,
    action: "SWITCH" | "SHUT" | "REOPEN" | "ARCHIVE" | "RESTORE",
    extra: Record<string, unknown> = {}
  ) {
    setBusyAction(`${action}:${orgId}`);
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, organizationId: orgId, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? `Failed to ${action.toLowerCase()} company.` });
        return;
      }
      setShutTarget(null);
      setShutReason("");
      setDeleteTarget(null);
      if (action === "SWITCH" || action === "REOPEN" || orgId === organization.id) {
        window.location.reload();
      } else {
        setBanner({ tone: "success", text: `Company ${humanizeEnum(action)} completed.` });
        await loadAll();
      }
    } catch {
      setBanner({ tone: "error", text: `Network error during company ${action.toLowerCase()}.` });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExecuteSafeDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!deleteTarget) return;
    setBusyAction("DELETE");
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: deleteTarget.organizationId,
          confirmCompanyName: confirmDeleteName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Unable to delete company." });
        return;
      }
      setDeleteTarget(null);
      if (data.switchedSession) {
        window.location.reload();
      } else {
        setBanner({
          tone: "success",
          text: `Deleted empty/sandbox company "${data.deletedOrganizationName}". Reassigned ${data.reassignedUserCount} user(s) safely and recorded tombstone EditLog.`,
        });
        await loadAll();
      }
    } catch {
      setBanner({ tone: "error", text: "Network error while deleting company." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifySplit() {
    if (!splitTarget) return;
    setSplitVerifying(true);
    setSplitVerification(null);
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "VERIFY_SPLIT",
          organizationId: splitTarget.organizationId,
          splitDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Verification failed." });
        return;
      }
      setSplitVerification(data.verification);
    } catch {
      setBanner({ tone: "error", text: "Network error while verifying books for FY split." });
    } finally {
      setSplitVerifying(false);
    }
  }

  async function handleExecuteSplit() {
    if (!splitTarget) return;
    setBusyAction("SPLIT_FY");
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SPLIT_FY",
          organizationId: splitTarget.organizationId,
          splitDate,
          newCompanyName: splitNewName.trim() || undefined,
          carryForwardMasters: splitCarryMasters,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "FY split failed." });
        return;
      }
      setSplitTarget(null);
      setSplitVerification(null);
      setBanner({
        tone: "success",
        text: `Split complete! Created "${data.newOrganization.name}" (${data.fiscalYearCode}) with balanced opening TB (Dr ${data.openingSummary.totalOpeningDebit} = Cr ${data.openingSummary.totalOpeningCredit}) and ${data.openingSummary.mastersCopied} masters carried forward.`,
      });
      await loadAll();
    } catch {
      setBanner({ tone: "error", text: "Network error while executing FY split." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateGroupCompany(e: React.FormEvent) {
    e.preventDefault();
    const members = Object.entries(gSelectedMembers).map(([memberOrganizationId, ownershipPct]) => ({
      memberOrganizationId,
      ownershipPct,
    }));
    if (members.length < 2) {
      setBanner({ tone: "error", text: "Select at least 2 member companies to consolidate." });
      return;
    }
    setBusyAction("CREATE_GROUP");
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "GROUP_COMPANY",
          subAction: "CREATE",
          name: gName,
          reportingCurrencyCode: gCurrency,
          description: gDesc || null,
          members,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to create Group Company." });
        return;
      }
      setGroupCreateOpen(false);
      setGName("");
      setGDesc("");
      setGSelectedMembers({});
      setBanner({ tone: "success", text: `Created Group Company "${data.groupCompany.name}".` });
      await loadAll();
    } catch {
      setBanner({ tone: "error", text: "Network error while creating Group Company." });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLoadConsolidated(groupCompanyId: string) {
    setConsolidatedLoading(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/organization/companies?action=CONSOLIDATED&groupCompanyId=${encodeURIComponent(groupCompanyId)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to compute consolidated financials." });
        return;
      }
      setConsolidated(data.consolidated);
    } catch {
      setBanner({ tone: "error", text: "Network error while loading consolidated financials." });
    } finally {
      setConsolidatedLoading(false);
    }
  }

  async function handleDeleteGroup(groupId: string, groupName: string) {
    setBusyAction(`DEL_GROUP:${groupId}`);
    setBanner(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "GROUP_COMPANY",
          subAction: "DELETE",
          groupCompanyId: groupId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ tone: "error", text: data.error ?? "Failed to delete Group Company." });
        return;
      }
      if (consolidated?.groupCompany.id === groupId) setConsolidated(null);
      setBanner({
        tone: "success",
        text: `Dissolved Group Company wrapper "${groupName}". All ${data.preservedMemberCompanies.length} member companies remain 100% preserved.`,
      });
      await loadAll();
    } catch {
      setBanner({ tone: "error", text: "Network error while dissolving Group Company." });
    } finally {
      setBusyAction(null);
    }
  }

  const currentCompany = companies.find((c) => c.isCurrent) ?? null;

  const companyAdvisoryPayload = useMemo(() => {
    if (deleteTarget) {
      return {
        action: "DELETE" as const,
        name: deleteTarget.name,
        status: deleteTarget.status,
        gstin: deleteTarget.gstin,
        pan: deleteTarget.pan,
        tan: deleteTarget.tan,
        postedVouchersCount: deleteImpact?.counts.postedVouchers ?? 0,
        strandedUsersCount: deleteImpact?.strandedUsersCount ?? 0,
      };
    }
    if (alterTarget) {
      return {
        action: "ALTER" as const,
        name: aName || alterTarget.name,
        status: alterTarget.status,
        gstin: aGstin || null,
        pan: aPan || null,
        tan: aTan || null,
        cin: aCin || null,
        ein: aEin || null,
        vatNumber: aVat || null,
        lutNumber: aLut || null,
        lutValidUntil: aLutValid || null,
      };
    }
    if (createOpen) {
      return {
        action: "CREATE" as const,
        name: cName || undefined,
        gstin: cGstin || null,
        pan: cPan || null,
        tan: cTan || null,
        cin: cCin || null,
      };
    }
    return {
      action: "OVERVIEW" as const,
      name: currentCompany?.name ?? organization.name,
      status: currentCompany?.status ?? organization.status,
      gstin: currentCompany?.gstin ?? null,
      pan: currentCompany?.pan ?? null,
      tan: currentCompany?.tan ?? null,
      cin: currentCompany?.cin ?? null,
      lutNumber: currentCompany?.lutNumber ?? null,
      lutValidUntil: currentCompany?.lutValidUntil
        ? currentCompany.lutValidUntil.slice(0, 10)
        : null,
    };
  }, [
    deleteTarget,
    deleteImpact,
    alterTarget,
    aName,
    aGstin,
    aPan,
    aTan,
    aCin,
    aEin,
    aVat,
    aLut,
    aLutValid,
    createOpen,
    cName,
    cGstin,
    cPan,
    cTan,
    cCin,
    currentCompany,
    organization.name,
    organization.status,
  ]);

  const handleApplyCompanyAdvisoryFix = useCallback(
    (patch: Record<string, unknown>) => {
      if (typeof patch.pan === "string") {
        if (alterTarget) setAPan(patch.pan);
        else if (createOpen) setCPan(patch.pan);
      }
    },
    [alterTarget, createOpen]
  );

  // Also honor ?action=create from TopBar Quick Create (+)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "create") {
      setCreateOpen(true);
      window.history.replaceState({}, "", "/settings/companies");
    }
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Companies & Group Consolidation"
        description="Manage company lifecycle — Create, Alter, Shut (Ctrl+F3), Re-open, Read-Only Statutory Archive Vault, Cascade-Safe Delete, Financial Year Split (Alt+Y), and Multi-Company Group Consolidation."
        badge={
          <Badge variant="outline" className="font-mono text-[10px]">
            Alt+K / Ctrl+F3 / Alt+Y
          </Badge>
        }
        actions={
          <>
            {currentCompany && currentCompany.status === "ACTIVE" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSplitTarget(currentCompany);
                  setSplitVerification(null);
                  setSplitNewName("");
                }}
              >
                <GitFork className="mr-1.5 h-3.5 w-3.5" />
                FY Split (Alt+Y)
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGroupCreateOpen(true)}
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" />
              New Group Company
            </Button>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Create Company
            </Button>
          </>
        }
      />

      {banner && (
        <div
          role="status"
          className={
            banner.tone === "error"
              ? "rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
              : "rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-xs text-foreground"
          }
        >
          {banner.text}
        </div>
      )}

      <AccountingAdvisorBanner
        context="COMPANY_LIFECYCLE"
        payload={companyAdvisoryPayload}
        enableServerEnrichment={!createOpen && !alterTarget && !deleteTarget}
        onApplyFix={handleApplyCompanyAdvisoryFix}
      />

      {/* Responsive KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active Companies</CardDescription>
            {loading ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {counts.active}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Open for live posting &amp; operations
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Shut Companies (Ctrl+F3)</CardDescription>
            {loading ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {counts.shut}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Unloaded with zero data loss; instant re-open
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Archived Statutory Vaults</CardDescription>
            {loading ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {counts.archived}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Read-only 423 lock for MCA 8-yr / GST 6-yr retention
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Group Consolidations</CardDescription>
            {loading ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <CardTitle className="text-2xl font-semibold tabular-nums">
                {counts.groups}
              </CardTitle>
            )}
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Multi-entity TB, P&amp;L &amp; side-by-side comparison
          </CardContent>
        </Card>
      </div>

      {/* Tabs & Status Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-muted p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("COMPANIES")}
            className={
              activeTab === "COMPANIES"
                ? "rounded-md bg-card px-3 py-1.5 font-semibold text-foreground shadow-sm"
                : "px-3 py-1.5 text-muted-foreground hover:text-foreground"
            }
          >
            Companies ({companies.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("GROUPS")}
            className={
              activeTab === "GROUPS"
                ? "rounded-md bg-card px-3 py-1.5 font-semibold text-foreground shadow-sm"
                : "px-3 py-1.5 text-muted-foreground hover:text-foreground"
            }
          >
            Group Companies ({groupCompanies.length})
          </button>
        </div>

        {activeTab === "COMPANIES" && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(["ALL", "ACTIVE", "SHUT", "ARCHIVED"] as const).map((st) => (
              <Button
                key={st}
                type="button"
                size="xs"
                variant={statusFilter === st ? "default" : "outline"}
                onClick={() => setStatusFilter(st)}
              >
                {st === "ALL" ? `All (${companies.length})` : humanizeEnum(st)}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: COMPANIES */}
      {activeTab === "COMPANIES" && (
        <div className="space-y-3">
          {loading ? (
            <div className="space-y-3">
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          ) : filteredCompanies.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                No companies match the selected lifecycle filter.
              </CardContent>
            </Card>
          ) : (
            filteredCompanies.map((c) => {
              const regimeLabel =
                TAX_REGIMES[c.activeTaxRegime as SupportedTaxRegime]?.shortLabel ??
                humanizeEnum(c.activeTaxRegime);
              const canManage = c.role === "OWNER" || c.role === "ADMIN";
              const isOwner = c.role === "OWNER";
              return (
                <Card key={c.organizationId}>
                  <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Building2 className="h-4 w-4 shrink-0 text-primary" />
                        <h2 className="text-sm font-semibold text-foreground">{c.name}</h2>
                        <Badge variant={statusBadgeVariant(c.status)} dot>
                          {humanizeEnum(c.status)}
                        </Badge>
                        {c.isCurrent && <Badge variant="outline">Current Session</Badge>}
                        <Badge variant="secondary">{humanizeEnum(c.role)}</Badge>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>Currency: <strong className="font-mono text-foreground">{c.baseCurrencyCode}</strong></span>
                        <span>Regime: <strong className="text-foreground">{regimeLabel}</strong></span>
                        <span>FY Cycle: <strong className="text-foreground">{formatFyStartLabel(c.fyStartMonth)}</strong></span>
                        {c.gstin && <span>GSTIN: <strong className="font-mono text-foreground">{c.gstin}</strong></span>}
                        {c.pan && <span>PAN: <strong className="font-mono text-foreground">{c.pan}</strong></span>}
                        {c.tan && <span>TAN: <strong className="font-mono text-foreground">{c.tan}</strong></span>}
                        {c.booksBeginningFrom && (
                          <span>Books From: <strong className="text-foreground">{formatDateShort(c.booksBeginningFrom)}</strong></span>
                        )}
                      </div>
                      {c.status === "SHUT" && c.shutReason && (
                        <div className="text-xs text-muted-foreground">
                          Shut reason: {c.shutReason}
                        </div>
                      )}
                      {c.status === "ARCHIVED" && c.archivedAt && (
                        <div className="text-xs text-muted-foreground">
                          Archived in Statutory Vault on {formatDateShort(c.archivedAt)} (Read-Only 423 Locked)
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!c.isCurrent && c.status !== "SHUT" && (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={busyAction !== null}
                          onClick={() => handleLifecyclePatch(c.organizationId, "SWITCH")}
                        >
                          <Play className="mr-1 h-3 w-3" />
                          {c.status === "ARCHIVED" ? "Inspect Vault" : "Switch"}
                        </Button>
                      )}
                      {canManage && c.status === "ACTIVE" && (
                        <>
                          <Button size="xs" variant="outline" onClick={() => openAlter(c)}>
                            <Pencil className="mr-1 h-3 w-3" />
                            Alter
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setSplitTarget(c);
                              setSplitVerification(null);
                              setSplitNewName("");
                            }}
                          >
                            <GitFork className="mr-1 h-3 w-3" />
                            Split FY
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setShutTarget(c);
                              setShutReason("");
                            }}
                          >
                            <PowerOff className="mr-1 h-3 w-3" />
                            Shut
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busyAction !== null}
                            onClick={() => handleLifecyclePatch(c.organizationId, "ARCHIVE")}
                          >
                            <Archive className="mr-1 h-3 w-3" />
                            Archive
                          </Button>
                        </>
                      )}
                      {canManage && c.status === "SHUT" && (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={busyAction !== null}
                          onClick={() =>
                            handleLifecyclePatch(c.organizationId, "REOPEN", {
                              switchImmediately: true,
                            })
                          }
                        >
                          <RefreshCw className="mr-1 h-3 w-3" />
                          Re-open
                        </Button>
                      )}
                      {canManage && c.status === "ARCHIVED" && (
                        <Button
                          size="xs"
                          variant="default"
                          disabled={busyAction !== null}
                          onClick={() =>
                            handleLifecyclePatch(c.organizationId, "RESTORE", {
                              switchImmediately: c.isCurrent,
                            })
                          }
                        >
                          <RefreshCw className="mr-1 h-3 w-3" />
                          Restore
                        </Button>
                      )}
                      {isOwner && (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => openSafeDelete(c)}
                        >
                          <Trash2 className="mr-1 h-3 w-3" />
                          Delete
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: GROUP COMPANIES & CONSOLIDATION */}
      {activeTab === "GROUPS" && (
        <div className="space-y-4">
          {loading ? (
            <Skeleton className="h-32 w-full" />
          ) : groupCompanies.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                <Layers className="h-8 w-8 text-muted-foreground" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">No Group Companies Yet</p>
                  <p className="max-w-md text-xs text-muted-foreground">
                    Combine 2 or more companies into a TallyPrime-style Group Company for multi-currency consolidated Trial Balance, P&amp;L, Balance Sheet, and side-by-side member comparison.
                  </p>
                </div>
                <Button size="sm" onClick={() => setGroupCreateOpen(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Create Group Company
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {groupCompanies.map((g) => (
                <Card key={g.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <Layers className="h-4 w-4 text-primary" />
                          {g.name}
                        </CardTitle>
                        <CardDescription>
                          Reporting Currency: <span className="font-mono">{g.reportingCurrencyCode}</span> · {g.members.length} Member Companies
                        </CardDescription>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10"
                        disabled={busyAction !== null}
                        title="Dissolve Group Wrapper (member companies stay 100% intact)"
                        onClick={() => handleDeleteGroup(g.id, g.name)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {g.members.map((m) => (
                        <Badge key={m.id} variant="outline" className="text-[11px]">
                          {m.memberOrganization.name} ({m.memberOrganization.baseCurrencyCode} · {m.ownershipPct}%)
                        </Badge>
                      ))}
                    </div>
                    <Button
                      size="xs"
                      variant="default"
                      disabled={consolidatedLoading}
                      onClick={() => handleLoadConsolidated(g.id)}
                    >
                      View Consolidated Financials (Alt+N Comparison)
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {consolidatedLoading && <Skeleton className="h-64 w-full" />}

          {consolidated && !consolidatedLoading && (
            <Card>
              <CardHeader className="border-b border-border/70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>
                      Consolidated Financials — {consolidated.groupCompany.name}
                    </CardTitle>
                    <CardDescription>
                      Reporting Currency: {consolidated.groupCompany.reportingCurrencyCode} · As of {formatDateShort(consolidated.period.asOfDate)}
                    </CardDescription>
                  </div>
                  <Badge
                    variant={consolidated.trialBalance.totals.isBalanced ? "success" : "destructive"}
                    dot
                  >
                    {consolidated.trialBalance.totals.isBalanced ? "TB Balanced" : "TB Out of Balance"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-6 pt-5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["Consolidated Revenue", consolidated.summary.totalIncome],
                    ["Consolidated Expenses", consolidated.summary.totalExpense],
                    ["Consolidated Net Profit", consolidated.summary.netProfit],
                    ["Consolidated Assets", consolidated.summary.totalAssets],
                  ].map(([label, val]) => (
                    <div key={label} className="rounded-lg border border-border bg-background p-3">
                      <div className="text-[11px] text-muted-foreground">{label}</div>
                      <div className="mt-1 text-base font-semibold tabular-nums text-foreground">
                        {formatCurrency(val, consolidated.groupCompany.reportingCurrencyCode)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Member Company Comparison
                  </h3>
                  <div className="erp-scroll overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-xs">
                      <thead className="border-b border-border bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 text-left">Company</th>
                          <th className="px-3 py-2 text-left">Currency / FX</th>
                          <th className="px-3 py-2 text-right">Revenue</th>
                          <th className="px-3 py-2 text-right">Expenses</th>
                          <th className="px-3 py-2 text-right">Net Profit</th>
                          <th className="px-3 py-2 text-right">Total Assets</th>
                          <th className="px-3 py-2 text-right">Cash &amp; Bank</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {consolidated.memberComparisons.map((m) => (
                          <tr key={m.organizationId}>
                            <td className="px-3 py-2 font-medium text-foreground">
                              {m.name}
                              {m.fxRateMissing && (
                                <span className="ml-1.5 text-[10px] text-warning">(1:1 fallback FX)</span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-muted-foreground">
                              {m.baseCurrencyCode} × {d(m.fxRateToReporting).toFixed(4)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency(m.totalIncome, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency(m.totalExpense, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                            <td className="px-3 py-2 text-right font-medium tabular-nums">
                              {formatCurrency(m.netProfit, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency(m.totalAssets, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatCurrency(m.cashClosing, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Consolidated Trial Balance ({consolidated.trialBalance.rows.length} Accounts)
                  </h3>
                  <div className="erp-scroll max-h-80 overflow-auto rounded-lg border border-border">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 border-b border-border bg-muted/80 text-[11px] uppercase tracking-wider text-muted-foreground backdrop-blur-sm">
                        <tr>
                          <th className="px-3 py-2 text-left">Code</th>
                          <th className="px-3 py-2 text-left">Ledger Account</th>
                          <th className="px-3 py-2 text-left">Nature</th>
                          <th className="px-3 py-2 text-right">Closing Debit</th>
                          <th className="px-3 py-2 text-right">Closing Credit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {consolidated.trialBalance.rows.map((r) => (
                          <tr key={`${r.code}-${r.nature}`}>
                            <td className="px-3 py-1.5 font-mono text-muted-foreground">{r.code}</td>
                            <td className="px-3 py-1.5 text-foreground">{r.name}</td>
                            <td className="px-3 py-1.5 text-muted-foreground">{humanizeEnum(r.nature)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {formatCurrency(r.closingDebit, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {formatCurrency(r.closingCredit, consolidated.groupCompany.reportingCurrencyCode)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t border-border bg-muted/40 font-semibold">
                        <tr>
                          <td colSpan={3} className="px-3 py-2 text-left">Total Consolidated Trial Balance</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrency(consolidated.trialBalance.totals.closingDebit, consolidated.groupCompany.reportingCurrencyCode)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrency(consolidated.trialBalance.totals.closingCredit, consolidated.groupCompany.reportingCurrencyCode)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* CREATE COMPANY WIZARD SLIDEOVER */}
      <SlideOver
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Company Wizard"
        description="Auto-provisions Fiscal Year, 12 Accounting Periods, 28 TallyPrime Account Groups, Retainer Liability (2220) & MCA EditLog."
        size="lg"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <AccountingAdvisorBanner
            context="COMPANY_LIFECYCLE"
            payload={companyAdvisoryPayload}
            enableServerEnrichment={false}
            onApplyFix={handleApplyCompanyAdvisoryFix}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company Display Name" htmlFor="wiz-name" required>
              <Input
                id="wiz-name"
                required
                placeholder="e.g. Vertex Industrial Systems Pvt Ltd"
                value={cName}
                onChange={(e) => setCName(e.target.value)}
              />
            </Field>
            <Field label="Registered Legal Name" htmlFor="wiz-legal">
              <Input
                id="wiz-legal"
                placeholder="Optional legal entity name"
                value={cLegalName}
                onChange={(e) => setCLegalName(e.target.value)}
              />
            </Field>
            <Field label="Base Currency" htmlFor="wiz-curr">
              <Select id="wiz-curr" value={cCurrency} onChange={(e) => setCCurrency(e.target.value)}>
                <option value="INR">INR (Indian Rupee)</option>
                <option value="USD">USD (US Dollar)</option>
                <option value="GBP">GBP (British Pound)</option>
                <option value="EUR">EUR (Euro)</option>
                <option value="AED">AED (UAE Dirham)</option>
                <option value="SAR">SAR (Saudi Riyal)</option>
              </Select>
            </Field>
            <Field label="Tax Regime" htmlFor="wiz-regime">
              <Select
                id="wiz-regime"
                value={cRegime}
                onChange={(e) => {
                  const next = e.target.value as SupportedTaxRegime;
                  setCRegime(next);
                  setCFyStart(next === "US_SALES_TAX" ? 1 : 4);
                }}
              >
                <option value="INDIA_GST">India GST + TDS</option>
                <option value="US_SALES_TAX">US Sales Tax</option>
                <option value="UK_EU_VAT">UK / EU VAT</option>
                <option value="GLOBAL_CUSTOM">Global / Custom</option>
              </Select>
            </Field>
            <Field label="Financial Year Start Month" htmlFor="wiz-fy-start">
              <Select
                id="wiz-fy-start"
                value={String(cFyStart)}
                onChange={(e) => setCFyStart(Number(e.target.value))}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Books Beginning From" htmlFor="wiz-books-from">
              <Input
                id="wiz-books-from"
                type="date"
                value={cBooksFrom}
                onChange={(e) => setCBooksFrom(e.target.value)}
              />
            </Field>
          </div>

          <div className="border-t border-border pt-4">
            <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Statutory Tax Identifiers (Validated via Mod-36 / PAN Consistency)
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="GSTIN (15-char Mod-36)" htmlFor="wiz-gstin">
                <Input
                  id="wiz-gstin"
                  className="font-mono uppercase"
                  placeholder="27AABCA1234F1Z5"
                  value={cGstin}
                  onChange={(e) => setCGstin(e.target.value)}
                />
              </Field>
              <Field label="PAN (10-char)" htmlFor="wiz-pan">
                <Input
                  id="wiz-pan"
                  className="font-mono uppercase"
                  placeholder="AABCA1234F"
                  value={cPan}
                  onChange={(e) => setCPan(e.target.value)}
                />
              </Field>
              <Field label="TAN (10-char for 24Q/26Q)" htmlFor="wiz-tan">
                <Input
                  id="wiz-tan"
                  className="font-mono uppercase"
                  placeholder="MUMA12345B"
                  value={cTan}
                  onChange={(e) => setCTan(e.target.value)}
                />
              </Field>
              <Field label="MCA CIN (21-char)" htmlFor="wiz-cin">
                <Input
                  id="wiz-cin"
                  className="font-mono uppercase"
                  placeholder="U72900MH2024PTC123456"
                  value={cCin}
                  onChange={(e) => setCCin(e.target.value)}
                />
              </Field>
              <Field label="MSME UDYAM Number" htmlFor="wiz-msme">
                <Input
                  id="wiz-msme"
                  className="font-mono uppercase"
                  placeholder="UDYAM-MH-01-0012345"
                  value={cMsme}
                  onChange={(e) => setCMsme(e.target.value)}
                />
              </Field>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={cSwitchNow}
              onChange={(e) => setCSwitchNow(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            <span>Switch active workspace into this company immediately after creation</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busyAction === "CREATE"}>
              {busyAction === "CREATE" ? "Creating..." : "Create Company"}
            </Button>
          </div>
        </form>
      </SlideOver>

      {/* ALTER COMPANY SLIDEOVER */}
      <SlideOver
        open={Boolean(alterTarget)}
        onClose={() => setAlterTarget(null)}
        title={`Alter Company — ${alterTarget?.name ?? ""}`}
        description="Updates legal, GSTIN, PAN, TAN, CIN, Export LUT, and print branding details with full MCA EditLog tracking."
        size="lg"
      >
        <form onSubmit={handleAlterSubmit} className="space-y-4">
          <AccountingAdvisorBanner
            context="COMPANY_LIFECYCLE"
            payload={companyAdvisoryPayload}
            enableServerEnrichment={false}
            onApplyFix={handleApplyCompanyAdvisoryFix}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company Name" htmlFor="alt-name" required>
              <Input id="alt-name" required value={aName} onChange={(e) => setAName(e.target.value)} />
            </Field>
            <Field label="Legal Name" htmlFor="alt-legal">
              <Input id="alt-legal" value={aLegalName} onChange={(e) => setALegalName(e.target.value)} />
            </Field>
            <Field label="GSTIN" htmlFor="alt-gstin">
              <Input id="alt-gstin" className="font-mono uppercase" value={aGstin} onChange={(e) => setAGstin(e.target.value)} />
            </Field>
            <Field label="PAN" htmlFor="alt-pan">
              <Input id="alt-pan" className="font-mono uppercase" value={aPan} onChange={(e) => setAPan(e.target.value)} />
            </Field>
            <Field label="TAN (TDS 24Q / 26Q)" htmlFor="alt-tan">
              <Input id="alt-tan" className="font-mono uppercase" value={aTan} onChange={(e) => setATan(e.target.value)} />
            </Field>
            <Field label="MCA CIN" htmlFor="alt-cin">
              <Input id="alt-cin" className="font-mono uppercase" value={aCin} onChange={(e) => setACin(e.target.value)} />
            </Field>
            <Field label="US EIN" htmlFor="alt-ein">
              <Input id="alt-ein" className="font-mono" value={aEin} onChange={(e) => setAEin(e.target.value)} />
            </Field>
            <Field label="UK / EU VAT Number" htmlFor="alt-vat">
              <Input id="alt-vat" className="font-mono uppercase" value={aVat} onChange={(e) => setAVat(e.target.value)} />
            </Field>
            <Field label="MSME UDYAM Number" htmlFor="alt-msme">
              <Input id="alt-msme" className="font-mono uppercase" value={aMsme} onChange={(e) => setAMsme(e.target.value)} />
            </Field>
            <Field label="Export LUT / Bond ARN" htmlFor="alt-lut">
              <Input id="alt-lut" className="font-mono uppercase" value={aLut} onChange={(e) => setALut(e.target.value)} />
            </Field>
            <Field label="LUT Valid Until" htmlFor="alt-lut-valid">
              <Input id="alt-lut-valid" type="date" value={aLutValid} onChange={(e) => setALutValid(e.target.value)} />
            </Field>
            <Field label="Logo URL (HTTPS PNG/JPEG/WebP)" htmlFor="alt-logo">
              <Input id="alt-logo" type="url" placeholder="https://..." value={aLogoUrl} onChange={(e) => setALogoUrl(e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setAlterTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busyAction === "ALTER"}>
              {busyAction === "ALTER" ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </SlideOver>

      {/* SHUT COMPANY MODAL (Ctrl+F3) */}
      <Modal
        open={Boolean(shutTarget)}
        onClose={() => setShutTarget(null)}
        title={`Shut Company — ${shutTarget?.name ?? ""}`}
        description="Unloads this company cleanly without deleting any data. You can re-open it anytime."
        badge={<kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px]">Ctrl+F3</kbd>}
        size="sm"
      >
        <div className="space-y-4">
          <Field label="Reason (Optional — Logged to MCA EditLog)" htmlFor="page-shut-reason">
            <Input
              id="page-shut-reason"
              placeholder="e.g. Unloading inactive branch entity"
              value={shutReason}
              onChange={(e) => setShutReason(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setShutTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busyAction !== null}
              onClick={() =>
                shutTarget &&
                handleLifecyclePatch(shutTarget.organizationId, "SHUT", {
                  reason: shutReason.trim() || "Shut Company (Ctrl+F3)",
                })
              }
            >
              <PowerOff className="mr-1.5 h-3.5 w-3.5" />
              Confirm Shut
            </Button>
          </div>
        </div>
      </Modal>

      {/* FY SPLIT MODAL (Alt+Y) */}
      <Modal
        open={Boolean(splitTarget)}
        onClose={() => setSplitTarget(null)}
        title={`Split Company Data by FY — ${splitTarget?.name ?? ""}`}
        description="TallyPrime Alt+Y workflow: runs pre-split verification, folds closing P&L into Retained Earnings (3100), and carries forward balanced BS opening balances & masters."
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Split From Date (New FY Start)" htmlFor="split-date" required>
              <Input
                id="split-date"
                type="date"
                value={splitDate}
                onChange={(e) => {
                  setSplitDate(e.target.value);
                  setSplitVerification(null);
                }}
              />
            </Field>
            <Field label="New Child Company Name (Optional)" htmlFor="split-name">
              <Input
                id="split-name"
                placeholder={`${splitTarget?.name ?? "Company"} (Next FY)`}
                value={splitNewName}
                onChange={(e) => setSplitNewName(e.target.value)}
              />
            </Field>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={splitCarryMasters}
              onChange={(e) => setSplitCarryMasters(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            <span>Carry forward masters (Parties, Items, UoMs, Godowns, Cost Centres, Tax Configs)</span>
          </label>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={splitVerifying} onClick={handleVerifySplit}>
              {splitVerifying ? "Verifying Books..." : "Step 1: Run Pre-Split Verification"}
            </Button>
          </div>

          {splitVerification && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  Pre-Split Verification (Cutoff {formatDateShort(splitVerification.cutoffAsOfDate)})
                </span>
                <Badge variant={splitVerification.canSplit ? "success" : "destructive"} dot>
                  {splitVerification.canSplit ? "Ready to Split" : "Blocked — Fix Errors"}
                </Badge>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>Posted Vouchers Checked: <strong className="tabular-nums">{splitVerification.stats.postedVouchersBeforeSplit}</strong></div>
                <div>Draft / Pending Vouchers: <strong className="tabular-nums">{splitVerification.stats.draftVouchersBeforeSplit}</strong></div>
                <div>Closing TB Balanced: <strong>{splitVerification.stats.closingTrialBalanceBalanced ? "Yes" : "No"}</strong></div>
                <div>
                  Net Profit → Retained Earnings (3100):{" "}
                  <strong className="tabular-nums">
                    {formatCurrency(
                      splitVerification.stats.retainedEarningsCarryForward,
                      splitTarget?.baseCurrencyCode ?? "INR"
                    )}
                  </strong>
                </div>
              </div>
              {splitVerification.errors.map((err, i) => (
                <div key={i} className="flex items-start gap-2 rounded bg-destructive/10 p-2 text-destructive">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{err}</span>
                </div>
              ))}
              {splitVerification.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-2 rounded bg-warning/10 p-2 text-foreground">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setSplitTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!splitVerification?.canSplit || busyAction === "SPLIT_FY"}
              onClick={handleExecuteSplit}
            >
              <GitFork className="mr-1.5 h-3.5 w-3.5" />
              {busyAction === "SPLIT_FY" ? "Splitting..." : "Step 2: Execute FY Split"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* SAFE DELETE COMPANY MODAL */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Safe Delete Impact — ${deleteTarget?.name ?? ""}`}
        description="Option A Statutory Guard: Hard-delete is permitted ONLY for empty/sandbox companies (0 posted vouchers) with zero stranded users."
        size="lg"
      >
        {deleteLoading || !deleteImpact ? (
          <div className="space-y-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <form onSubmit={handleExecuteSafeDelete} className="space-y-4">
            <AccountingAdvisorBanner
              context="COMPANY_LIFECYCLE"
              payload={companyAdvisoryPayload}
              enableServerEnrichment={false}
              onApplyFix={handleApplyCompanyAdvisoryFix}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              {[
                ["Posted Vouchers", deleteImpact.counts.postedVouchers],
                ["Sales Invoices", deleteImpact.counts.salesInvoices],
                ["Vendor Bills", deleteImpact.counts.vendorBills],
                ["MCA EditLogs", deleteImpact.counts.editLogs],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-lg border border-border bg-background p-3">
                  <div className="text-[11px] text-muted-foreground">{label}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{val}</div>
                </div>
              ))}
            </div>

            {deleteImpact.affectedUsers.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <div className="font-semibold text-foreground">
                  Cascade-Safe User Reassignment Check ({deleteImpact.affectedUsers.length} user(s))
                </div>
                {deleteImpact.affectedUsers.map((u) => (
                  <div key={u.userId} className="flex items-center justify-between gap-2">
                    <span>{u.fullName} ({u.email})</span>
                    {u.hasFallbackActiveOrg ? (
                      <Badge variant="success">Reassign → {u.fallbackOrganizationName}</Badge>
                    ) : (
                      <Badge variant="destructive">No Fallback Active Company</Badge>
                    )}
                  </div>
                ))}
              </div>
            )}

            {deleteImpact.blockingReasons.length > 0 ? (
              <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-destructive">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>Permanent Hard-Delete Blocked</span>
                </div>
                {deleteImpact.blockingReasons.map((reason, idx) => (
                  <p key={idx} className="text-foreground">
                    {reason}
                  </p>
                ))}
                {deleteImpact.counts.postedVouchers > 0 && deleteTarget && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {deleteTarget.status === "ACTIVE" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          handleLifecyclePatch(deleteTarget.organizationId, "SHUT", {
                            reason: "Shut instead of delete (posted books preserved)",
                          })
                        }
                      >
                        <PowerOff className="mr-1 h-3 w-3" />
                        Shut Instead (Ctrl+F3)
                      </Button>
                    )}
                    {deleteTarget.status !== "ARCHIVED" && (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        onClick={() =>
                          handleLifecyclePatch(deleteTarget.organizationId, "ARCHIVE", {
                            reason: "Archived into Statutory Vault per MCA Sec 128(5) & GST Sec 36",
                          })
                        }
                      >
                        <Archive className="mr-1 h-3 w-3" />
                        Archive into Statutory Vault
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  <span>Eligible for Cascade-Safe Hard-Delete (0 Posted Vouchers)</span>
                </div>
                <Field
                  label={`Type exact company name "${deleteImpact.name}" to confirm permanent deletion`}
                  htmlFor="confirm-delete-name"
                  required
                >
                  <Input
                    id="confirm-delete-name"
                    required
                    placeholder={deleteImpact.name}
                    value={confirmDeleteName}
                    onChange={(e) => setConfirmDeleteName(e.target.value)}
                  />
                </Field>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
                Close
              </Button>
              {deleteImpact.canHardDelete && (
                <Button
                  type="submit"
                  variant="destructive"
                  size="sm"
                  disabled={
                    busyAction === "DELETE" ||
                    confirmDeleteName.trim().toLowerCase() !== deleteImpact.name.trim().toLowerCase()
                  }
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  {busyAction === "DELETE" ? "Deleting..." : "Permanently Delete Company"}
                </Button>
              )}
            </div>
          </form>
        )}
      </Modal>

      {/* CREATE GROUP COMPANY SLIDEOVER */}
      <SlideOver
        open={groupCreateOpen}
        onClose={() => setGroupCreateOpen(false)}
        title="Create Group Company"
        description="Consolidate 2 or more accessible companies into a unified reporting currency. Dissolving a group never affects member books."
        size="md"
      >
        <form onSubmit={handleCreateGroupCompany} className="space-y-4">
          <Field label="Group Company Name" htmlFor="grp-name" required>
            <Input
              id="grp-name"
              required
              placeholder="e.g. Apex Global Holdings Group"
              value={gName}
              onChange={(e) => setGName(e.target.value)}
            />
          </Field>
          <Field label="Consolidated Reporting Currency" htmlFor="grp-curr">
            <Select id="grp-curr" value={gCurrency} onChange={(e) => setGCurrency(e.target.value)}>
              <option value="INR">INR (Indian Rupee)</option>
              <option value="USD">USD (US Dollar)</option>
              <option value="GBP">GBP (British Pound)</option>
              <option value="EUR">EUR (Euro)</option>
            </Select>
          </Field>
          <Field label="Description (Optional)" htmlFor="grp-desc">
            <Input
              id="grp-desc"
              placeholder="Consolidated group entities"
              value={gDesc}
              onChange={(e) => setGDesc(e.target.value)}
            />
          </Field>

          <div className="space-y-2 border-t border-border pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Select Member Companies (Min 2) &amp; Ownership %
            </div>
            <div className="space-y-2">
              {companies.map((c) => {
                const checked = c.organizationId in gSelectedMembers;
                return (
                  <div
                    key={c.organizationId}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setGSelectedMembers((prev) => {
                            const next = { ...prev };
                            if (e.target.checked) next[c.organizationId] = "100";
                            else delete next[c.organizationId];
                            return next;
                          });
                        }}
                        className="h-4 w-4 rounded border-border"
                      />
                      <span className="truncate font-medium text-foreground">{c.name}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{c.baseCurrencyCode}</span>
                    </label>
                    {checked && (
                      <Input
                        aria-label={`Ownership % for ${c.name}`}
                        className="h-7 w-20 text-right tabular-nums"
                        value={gSelectedMembers[c.organizationId]}
                        onChange={(e) =>
                          setGSelectedMembers((prev) => ({
                            ...prev,
                            [c.organizationId]: e.target.value,
                          }))
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={() => setGroupCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busyAction === "CREATE_GROUP"}>
              {busyAction === "CREATE_GROUP" ? "Creating..." : "Create Group Company"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
