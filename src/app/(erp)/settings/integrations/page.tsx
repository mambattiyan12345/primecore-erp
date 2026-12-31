"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileCode2,
  Link2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  SearchCheck,
  ShieldCheck,
  Unlink,
  Upload,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { hasPermission } from "@/lib/auth/rbac";
import {
  formatCurrency,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { buildSafeCsv } from "@/lib/ui/csv-safety";

interface ImportErrorRow {
  id: string;
  rowNumber: number;
  errorMessage: string;
}

interface SyncJob {
  id: string;
  sourceType: string;
  fileName: string;
  totalRows: number;
  importedRows: number;
  failedRows: number;
  status: string;
  createdAt: string;
  errors: ImportErrorRow[];
}

interface ZohoConnection {
  id: string;
  provider: string;
  dataCenter: string;
  externalOrgId: string | null;
  externalOrgName: string | null;
  scopes: string | null;
  status: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface IntegrationsOverview {
  organization: {
    id: string;
    name: string;
    status: string;
    baseCurrencyCode: string;
    activeTaxRegime: string;
  };
  zoho: {
    configured: boolean;
    missingKeys: string[];
    dataCenters: Array<{ code: string; label: string }>;
    connection: ZohoConnection | null;
  };
  linkedRecordsBySource: Record<string, number>;
  syncJobs: SyncJob[];
}

interface TallyPreview {
  fileName: string;
  reportName?: string;
  counts: {
    groups: number;
    ledgers: number;
    units: number;
    stockItems: number;
    costCentres: number;
    vouchers: number;
  };
  totals: {
    totalDebit: string;
    totalCredit: string;
  };
}

interface ZohoPullPreview {
  dryRun: true;
  hasMoreDetails?: boolean;
  counts: {
    accounts: { total: number; newCount: number; existingCount: number };
    parties: { total: number; newCount: number; existingCount: number };
    items: { total: number; newCount: number; existingCount: number };
    invoices: { total: number; newCount: number; skippedDuplicates: number };
    bills: { total: number; newCount: number; skippedDuplicates: number };
    journals: { total: number; newCount: number; skippedDuplicates: number };
  };
  totalRows: number;
  validNewRows: number;
  errors: Array<{ rowNumber: number; entityType: string; externalId: string; errorMessage: string }>;
}

// Closed dictionary for OAuth callback error codes — never reflects raw URL query text
const ZOHO_ERROR_MESSAGES: Record<string, string> = {
  cancelled: "Zoho authorization was cancelled or declined on the consent screen.",
  missing_params: "Missing OAuth authorization code or state parameter from Zoho.",
  invalid_state: "OAuth security verification failed or expired. Please start Connect Zoho Books again.",
  scope_rejected: "Zoho returned non-read-only scopes; access was revoked and blocked for safety.",
  token_exchange_failed: "Zoho token exchange failed. Verify your Zoho OAuth redirect URI and credentials.",
  no_refresh_token:
    "Zoho did not issue an offline refresh token. Revoke prior app consent in Zoho Accounts and reconnect.",
  org_list_failed: "Connected to Zoho, but failed to retrieve your Zoho Books organization list.",
  not_configured: "Zoho OAuth environment variables are not configured on this deployment.",
  connection_failed: "Zoho Books OAuth connection could not be completed. Please try again.",
};

const ZOHO_ENTITY_OPTIONS: Array<{ id: string; label: string }> = [
  { id: "chartofaccounts", label: "Chart of Accounts" },
  { id: "contacts", label: "Contacts (Customers & Vendors)" },
  { id: "items", label: "Items & SKUs" },
  { id: "invoices", label: "Sales Invoices" },
  { id: "bills", label: "Vendor Bills" },
  { id: "journals", label: "Manual Journals" },
];

const OUTLINE_LINK_CLASS =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function IntegrationsSyncPage() {
  const { user, organization: ctxOrg } = useErp();

  const [overview, setOverview] = useState<IntegrationsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Card 1: TallyPrime XML Export state
  const [tallyFromDate, setTallyFromDate] = useState("");
  const [tallyToDate, setTallyToDate] = useState("");
  const [includeGroups, setIncludeGroups] = useState(true);
  const [includeLedgers, setIncludeLedgers] = useState(true);
  const [includeStockItems, setIncludeStockItems] = useState(true);
  const [includeCostCentres, setIncludeCostCentres] = useState(true);
  const [includeVouchers, setIncludeVouchers] = useState(true);
  const [tallyPreview, setTallyPreview] = useState<TallyPreview | null>(null);
  const [tallyBusy, setTallyBusy] = useState(false);

  // Card 2: Zoho OAuth Live Import state
  const [dataCenter, setDataCenter] = useState("in");
  const [selectedEntities, setSelectedEntities] = useState<string[]>([
    "chartofaccounts",
    "contacts",
    "items",
    "invoices",
    "bills",
    "journals",
  ]);
  const [zohoFromDate, setZohoFromDate] = useState("");
  const [zohoToDate, setZohoToDate] = useState("");
  const [zohoPreview, setZohoPreview] = useState<ZohoPullPreview | null>(null);
  const [zohoBusy, setZohoBusy] = useState(false);

  // Destructive confirmation modals
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<SyncJob | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const res = await fetch("/api/integrations");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPageError(data.error ?? "Failed to load integrations status.");
        return;
      }
      setOverview(data);
      if (data.zoho?.connection?.dataCenter) {
        setDataCenter(data.zoho.connection.dataCenter);
      }
    } catch {
      setPageError("Unable to reach the integrations service. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const zohoStatus = params.get("zoho");
      const zohoErrCode = params.get("zoho_error_code");
      if (zohoStatus === "connected") {
        setNotice("Zoho Books connected in read-only mode. Run a dry-run preview before importing.");
      } else if (zohoErrCode) {
        setPageError(
          ZOHO_ERROR_MESSAGES[zohoErrCode] ?? ZOHO_ERROR_MESSAGES.connection_failed
        );
      }
    }
  }, [load]);

  const role = user?.role;
  const canExportTally = role ? hasPermission(role, "audit:read") : false;
  const canManageOrg = role ? hasPermission(role, "org:manage") : false;
  const canPostAccounting = role ? hasPermission(role, "accounting:post") : false;

  const activeStatus = overview?.organization.status ?? ctxOrg?.status ?? "ACTIVE";
  const isOrgLocked = activeStatus !== "ACTIVE";
  const currencyCode = overview?.organization.baseCurrencyCode ?? ctxOrg?.baseCurrencyCode ?? "INR";
  const zohoConnected =
    overview?.zoho.connection?.status === "CONNECTED" ||
    overview?.zoho.connection?.status === "SYNCING";

  function applyTallyPreset(preset: "MASTERS" | "VOUCHERS" | "FULL") {
    setTallyPreview(null);
    if (preset === "MASTERS") {
      setIncludeGroups(true);
      setIncludeLedgers(true);
      setIncludeStockItems(true);
      setIncludeCostCentres(true);
      setIncludeVouchers(false);
    } else if (preset === "VOUCHERS") {
      setIncludeGroups(false);
      setIncludeLedgers(false);
      setIncludeStockItems(false);
      setIncludeCostCentres(false);
      setIncludeVouchers(true);
    } else {
      setIncludeGroups(true);
      setIncludeLedgers(true);
      setIncludeStockItems(true);
      setIncludeCostCentres(true);
      setIncludeVouchers(true);
    }
  }

  function buildTallyQuery(preview: boolean) {
    const qs = new URLSearchParams();
    if (tallyFromDate) qs.set("fromDate", tallyFromDate);
    if (tallyToDate) qs.set("toDate", tallyToDate);
    qs.set("includeGroups", String(includeGroups));
    qs.set("includeLedgers", String(includeLedgers));
    qs.set("includeStockItems", String(includeStockItems));
    qs.set("includeCostCentres", String(includeCostCentres));
    qs.set("includeVouchers", String(includeVouchers));
    if (preview) qs.set("preview", "true");
    return `/api/integrations/tally-export?${qs.toString()}`;
  }

  async function handleTallyPreview() {
    setPageError(null);
    setNotice(null);
    setTallyBusy(true);
    try {
      const res = await fetch(buildTallyQuery(true));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPageError(data.error ?? "Failed to validate Tally export.");
        setTallyPreview(null);
        return;
      }
      setTallyPreview(data);
      setNotice("All vouchers passed double-entry Dr = Cr verification and are ready for TallyPrime XML export.");
    } catch {
      setPageError("Network error while validating TallyPrime XML export.");
    } finally {
      setTallyBusy(false);
    }
  }

  async function handleTallyDownload() {
    setPageError(null);
    setNotice(null);
    setTallyBusy(true);
    try {
      const res = await fetch(buildTallyQuery(false));
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setPageError(data.error ?? "TallyPrime XML export failed.");
        return;
      }
      const xml = await res.text();
      const disposition = res.headers.get("content-disposition") ?? "";
      const match = disposition.match(/filename="([^"]+)"/);
      const fileName = match?.[1] ?? "PrimeCore_TallyExport.xml";
      const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      setNotice(`Downloaded ${fileName} for TallyPrime import.`);
    } catch {
      setPageError("Network error while downloading TallyPrime XML.");
    } finally {
      setTallyBusy(false);
    }
  }

  async function handleZohoConnect() {
    setPageError(null);
    setNotice(null);
    setZohoBusy(true);
    try {
      const res = await fetch("/api/integrations/zoho/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataCenter }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authorizeUrl) {
        setPageError(data.error ?? "Unable to start Zoho OAuth consent flow.");
        return;
      }
      window.location.assign(data.authorizeUrl);
    } catch {
      setPageError("Network error while starting Zoho Books OAuth flow.");
    } finally {
      setZohoBusy(false);
    }
  }

  async function handleZohoDisconnect() {
    setPageError(null);
    setNotice(null);
    setZohoBusy(true);
    try {
      const res = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "DISCONNECT_ZOHO" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPageError(data.error ?? "Failed to disconnect Zoho Books.");
        return;
      }
      setConfirmDisconnectOpen(false);
      setZohoPreview(null);
      setNotice("Zoho Books disconnected and stored OAuth refresh token wiped.");
      await load();
    } catch {
      setPageError("Network error while disconnecting Zoho Books.");
    } finally {
      setZohoBusy(false);
    }
  }

  function toggleZohoEntity(entityId: string) {
    setSelectedEntities((prev) =>
      prev.includes(entityId) ? prev.filter((id) => id !== entityId) : [...prev, entityId]
    );
    setZohoPreview(null);
  }

  async function handleZohoPull(dryRun: boolean) {
    if (selectedEntities.length === 0) {
      setPageError("Select at least one Zoho Books entity to pull.");
      return;
    }
    setPageError(null);
    setNotice(null);
    setZohoBusy(true);
    try {
      const res = await fetch("/api/integrations/zoho/pull", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entities: selectedEntities,
          fromDate: zohoFromDate || undefined,
          toDate: zohoToDate || undefined,
          dryRun,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPageError(data.error ?? "Zoho Books pull failed.");
        return;
      }
      if (dryRun) {
        setZohoPreview(data);
        setNotice("Dry-run preview completed. Review counts and errors before committing.");
      } else {
        setZohoPreview(null);
        setNotice("Zoho Books on-demand import committed. Inspect or roll it back in the log below.");
        await load();
      }
    } catch {
      setPageError("Network error while pulling data from Zoho Books.");
    } finally {
      setZohoBusy(false);
    }
  }

  async function handleRollbackConfirmed() {
    if (!rollbackTarget) return;
    const importJobId = rollbackTarget.id;
    setPageError(null);
    setNotice(null);
    setRollingBackId(importJobId);
    try {
      const res = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ROLLBACK", importJobId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPageError(data.error ?? "Rollback failed.");
        return;
      }
      setRollbackTarget(null);
      setNotice("Sync job rolled back cleanly. Posted vouchers and documents were cancelled with full EditLog entries.");
      await load();
    } catch {
      setPageError("Network error while rolling back sync job.");
    } finally {
      setRollingBackId(null);
    }
  }

  function downloadErrorsCsv(job: SyncJob) {
    const csv = buildSafeCsv(
      ["Row Number", "Source", "Job File", "Error Message"],
      job.errors.map((e) => [e.rowNumber, job.sourceType, job.fileName, e.errorMessage])
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sync_errors_${job.id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function downloadDryRunErrorsCsv(preview: ZohoPullPreview) {
    const csv = buildSafeCsv(
      ["Row Number", "Entity Type", "External ID", "Error Message"],
      preview.errors.map((e) => [e.rowNumber, e.entityType, e.externalId, e.errorMessage])
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zoho_dryrun_errors.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const syncColumns: ColumnDef<SyncJob>[] = [
    {
      accessorKey: "sourceType",
      header: "Source",
      cell: ({ row }) => <Badge variant="outline">{humanizeEnum(row.original.sourceType)}</Badge>,
    },
    {
      accessorKey: "fileName",
      header: "Batch / File",
      cell: ({ row }) => (
        <div className="space-y-0.5">
          <p className="font-mono text-xs font-medium text-foreground">{row.original.fileName}</p>
          <p className="text-[11px] text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </p>
        </div>
      ),
    },
    {
      accessorKey: "importedRows",
      header: "Imported",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {row.original.importedRows} / {row.original.totalRows}
        </span>
      ),
    },
    {
      accessorKey: "failedRows",
      header: "Errors",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span
          className={
            row.original.failedRows > 0
              ? "font-mono text-xs font-medium tabular-nums text-red-700 dark:text-red-300"
              : "font-mono text-xs tabular-nums text-muted-foreground"
          }
        >
          {row.original.failedRows}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const j = row.original;
        const variant =
          j.status === "ROLLED_BACK"
            ? "secondary"
            : j.status === "COMPLETED" && j.failedRows > 0
              ? "warning"
              : statusBadgeVariant(j.status);
        return (
          <Badge variant={variant} dot>
            {humanizeEnum(j.status)}
          </Badge>
        );
      },
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => {
        const job = row.original;
        return (
          <div className="flex items-center justify-end gap-1.5">
            {job.errors.length > 0 && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => downloadErrorsCsv(job)}
              >
                <Download className="h-3 w-3" />
                Errors CSV
              </Button>
            )}
            {job.status === "COMPLETED" && canPostAccounting && (
              <Button
                type="button"
                size="xs"
                variant="destructive"
                disabled={isOrgLocked || rollingBackId === job.id}
                onClick={() => setRollbackTarget(job)}
              >
                <RotateCcw className="h-3 w-3" />
                {rollingBackId === job.id ? "Rolling back..." : "Rollback"}
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const connectionStatus = overview?.zoho.connection?.status;
  const zohoBadgeVariant =
    connectionStatus === "CONNECTED"
      ? "success"
      : connectionStatus === "SYNCING"
        ? "warning"
        : connectionStatus === "ERROR"
          ? "destructive"
          : overview?.zoho.configured
            ? "secondary"
            : "warning";

  const zohoBadgeLabel =
    connectionStatus === "CONNECTED" || connectionStatus === "SYNCING" || connectionStatus === "ERROR"
      ? humanizeEnum(connectionStatus)
      : overview?.zoho.configured
        ? "Not Connected"
        : "CSV Fallback";

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        title="Integrations & Sync"
        description="One-way, idempotent bridges keeping PrimeCore ERP as your single source of truth: export verified TallyPrime XML for CA audits or pull Zoho Books data on demand."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/settings/importers" className={OUTLINE_LINK_CLASS}>
              <Upload className="h-3.5 w-3.5" />
              File Importer (XML / CSV)
            </Link>
            <Button type="button" variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        }
      />

      {isOrgLocked && overview && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-foreground"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div>
            <p className="font-medium">
              Company is {humanizeEnum(overview.organization.status)} (Read-Only)
            </p>
            <p className="text-muted-foreground">
              TallyPrime XML export remains available for statutory audits, while Zoho Live Import, OAuth updates, and rollbacks are locked until the company is active.
            </p>
          </div>
        </div>
      )}

      {pageError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-600/30 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{pageError}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading && !overview ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-80 w-full rounded-lg" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      ) : !loading && !overview ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-6 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium text-foreground">Unable to load integrations status</p>
              <p className="mt-0.5 text-muted-foreground">
                Retry loading your organization&apos;s Tally export settings, Zoho connection, and sync history.
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={load}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* CARD 1: TALLYPRIME XML EXPORT */}
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <FileCode2 className="h-4 w-4 text-primary" />
                    Export to TallyPrime (XML)
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Download a TallyPrime ENVELOPE / IMPORTDATA package with stable voucher GUIDs and split tax / GST ledgers. Zero desktop bridge required.
                  </CardDescription>
                </div>
                <Badge variant="success" dot>
                  Zero Setup
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Two-step TallyPrime Import Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Quick Preset:</span>
                <Button
                  type="button"
                  size="xs"
                  variant={!includeVouchers && includeLedgers ? "default" : "outline"}
                  onClick={() => applyTallyPreset("MASTERS")}
                >
                  1. Masters XML
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={includeVouchers && !includeLedgers ? "default" : "outline"}
                  onClick={() => applyTallyPreset("VOUCHERS")}
                >
                  2. Vouchers XML
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={includeVouchers && includeLedgers ? "default" : "outline"}
                  onClick={() => applyTallyPreset("FULL")}
                >
                  Combined Bundle
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="From Date (Optional)" htmlFor="tally-from-date">
                  <Input
                    id="tally-from-date"
                    type="date"
                    value={tallyFromDate}
                    onChange={(e) => {
                      setTallyFromDate(e.target.value);
                      setTallyPreview(null);
                    }}
                  />
                </Field>
                <Field label="To Date (Optional)" htmlFor="tally-to-date">
                  <Input
                    id="tally-to-date"
                    type="date"
                    value={tallyToDate}
                    onChange={(e) => {
                      setTallyToDate(e.target.value);
                      setTallyPreview(null);
                    }}
                  />
                </Field>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Masters & Transactions Included
                </legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    { id: "inc-groups", label: "Account Groups", checked: includeGroups, set: setIncludeGroups },
                    { id: "inc-ledgers", label: "Ledgers & Opening Balances", checked: includeLedgers, set: setIncludeLedgers },
                    { id: "inc-stock", label: "Stock Items & Units", checked: includeStockItems, set: setIncludeStockItems },
                    { id: "inc-cc", label: "Cost Centres", checked: includeCostCentres, set: setIncludeCostCentres },
                    { id: "inc-vouchers", label: "Posted Vouchers (GUID)", checked: includeVouchers, set: setIncludeVouchers },
                  ].map((opt) => (
                    <label
                      key={opt.id}
                      htmlFor={opt.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs text-foreground"
                    >
                      <input
                        id={opt.id}
                        type="checkbox"
                        checked={opt.checked}
                        onChange={(e) => {
                          opt.set(e.target.checked);
                          setTallyPreview(null);
                        }}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  TallyPrime Import Guide & Balance Guarantee
                </div>
                <p className="mt-1">
                  In TallyPrime, import <strong>1. Masters XML</strong> via <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">Alt+O &gt; Masters</code>, then <strong>2. Vouchers XML</strong> via <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">Alt+O &gt; Transactions</code>. Every voucher is verified for Dr = Cr and stamped with{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
                    primecore-&lt;voucherId&gt;
                  </code>{" "}
                  so re-imports never duplicate.
                </p>
              </div>

              {tallyPreview && (
                <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-all font-mono font-medium text-foreground">
                      {tallyPreview.fileName}
                    </span>
                    <Badge variant="success" dot>
                      Balanced ({tallyPreview.reportName ?? "XML"})
                    </Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div>
                      <span className="text-[11px] text-muted-foreground">Groups / Ledgers</span>
                      <p className="font-mono font-medium tabular-nums">
                        {tallyPreview.counts.groups} / {tallyPreview.counts.ledgers}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground">Items / Cost Centres</span>
                      <p className="font-mono font-medium tabular-nums">
                        {tallyPreview.counts.stockItems} / {tallyPreview.counts.costCentres}
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground">Posted Vouchers</span>
                      <p className="font-mono font-medium tabular-nums">
                        {tallyPreview.counts.vouchers}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between border-t border-emerald-500/20 pt-2 font-mono text-[11px] tabular-nums">
                    <span>Total Debit: {formatCurrency(tallyPreview.totals.totalDebit, currencyCode)}</span>
                    <span>Total Credit: {formatCurrency(tallyPreview.totals.totalCredit, currencyCode)}</span>
                  </div>
                </div>
              )}

              {!canExportTally ? (
                <p className="text-xs text-muted-foreground">
                  TallyPrime XML export requires <code className="font-mono text-[11px]">audit:read</code> access (Owner, Admin, Accountant, or Auditor).
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleTallyPreview}
                    disabled={tallyBusy}
                  >
                    <SearchCheck className="h-3.5 w-3.5" />
                    Verify & Preview Counts
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleTallyDownload}
                    disabled={tallyBusy}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {tallyBusy ? "Preparing XML..." : "Download Tally XML"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* CARD 2: ZOHO OAUTH LIVE IMPORT */}
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Link2 className="h-4 w-4 text-primary" />
                    Zoho Books Live Import (On-Demand)
                  </CardTitle>
                  <CardDescription className="mt-1">
                    One-way read-only OAuth 2.0 pull from Zoho Books into PrimeCore ERP with AES-256-GCM encrypted tokens, duplicate prevention, and dry-run preview.
                  </CardDescription>
                </div>
                <Badge variant={zohoBadgeVariant} dot>
                  {zohoBadgeLabel}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {overview?.zoho.connection?.lastError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-red-600/30 bg-red-500/10 p-2.5 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-500/15 dark:text-red-300"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Last sync notice: {overview.zoho.connection.lastError}</span>
                </div>
              )}

              {!overview?.zoho.configured ? (
                <div className="space-y-3 rounded-md border border-border bg-muted/30 p-4 text-xs">
                  <p className="font-medium text-foreground">
                    Zoho OAuth keys are not configured on this deployment
                  </p>
                  <p className="text-muted-foreground">
                    PrimeCore ERP stays 100% free without OAuth setup — you can upload Zoho CSV files immediately. To enable 1-click live API pulls, add these optional environment variables in Vercel:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {(overview?.zoho.missingKeys ?? [
                      "ZOHO_CLIENT_ID",
                      "ZOHO_CLIENT_SECRET",
                      "INTEGRATION_ENCRYPTION_KEY",
                    ]).map((key) => (
                      <code
                        key={key}
                        className="rounded border border-border bg-background px-2 py-0.5 font-mono text-[11px] text-foreground"
                      >
                        {key}
                      </code>
                    ))}
                  </div>
                  <div className="pt-1">
                    <Link href="/settings/importers" className={OUTLINE_LINK_CLASS}>
                      Open Zoho CSV Importer
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              ) : !zohoConnected ? (
                <div className="space-y-4">
                  <Field label="Zoho Data Center Region" htmlFor="zoho-dc">
                    <Select
                      id="zoho-dc"
                      value={dataCenter}
                      onChange={(e) => setDataCenter(e.target.value)}
                    >
                      {(overview?.zoho.dataCenters ?? []).map((dc) => (
                        <option key={dc.code} value={dc.code}>
                          {dc.label}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                    <p className="font-medium text-foreground">
                      Read-Only OAuth Scope, AES-256-GCM & DPDP / GDPR Privacy Notice
                    </p>
                    <p className="mt-1">
                      Requests strictly read-only access (<code className="font-mono text-[11px]">ZohoBooks.fullaccess.READ</code>). Refresh tokens are tenant-encrypted at rest and never exposed to browsers or backups. Pulling Zoho Contacts transfers customer/vendor emails and tax IDs into your PrimeCore database under your organization&apos;s lawful basis (DPDP Act 2023 / GDPR).
                    </p>
                  </div>

                  {canManageOrg ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleZohoConnect}
                      disabled={zohoBusy || isOrgLocked}
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      {zohoBusy ? "Redirecting to Zoho..." : "Connect Zoho Books"}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Connecting Zoho Books requires Organization Admin or Owner permissions.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2.5 text-xs">
                    <div>
                      <p className="font-medium text-foreground">
                        {overview?.zoho.connection?.externalOrgName ?? "Zoho Books Organization"}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Region: {overview?.zoho.connection?.dataCenter?.toUpperCase()} · Org ID:{" "}
                        {overview?.zoho.connection?.externalOrgId ?? "Unselected"}
                        {overview?.zoho.connection?.lastSyncedAt
                          ? ` · Last Pull: ${formatDateTimeShort(overview.zoho.connection.lastSyncedAt)}`
                          : ""}
                      </p>
                    </div>
                    {canManageOrg && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => setConfirmDisconnectOpen(true)}
                        disabled={zohoBusy || isOrgLocked}
                      >
                        <Unlink className="h-3 w-3" />
                        Disconnect
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Transaction From Date" htmlFor="zoho-from">
                      <Input
                        id="zoho-from"
                        type="date"
                        value={zohoFromDate}
                        onChange={(e) => {
                          setZohoFromDate(e.target.value);
                          setZohoPreview(null);
                        }}
                      />
                    </Field>
                    <Field label="Transaction To Date" htmlFor="zoho-to">
                      <Input
                        id="zoho-to"
                        type="date"
                        value={zohoToDate}
                        onChange={(e) => {
                          setZohoToDate(e.target.value);
                          setZohoPreview(null);
                        }}
                      />
                    </Field>
                  </div>

                  <fieldset className="space-y-2">
                    <legend className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Entities to Pull from Zoho Books
                    </legend>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {ZOHO_ENTITY_OPTIONS.map((ent) => (
                        <label
                          key={ent.id}
                          htmlFor={`zoho-ent-${ent.id}`}
                          className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs text-foreground"
                        >
                          <input
                            id={`zoho-ent-${ent.id}`}
                            type="checkbox"
                            checked={selectedEntities.includes(ent.id)}
                            onChange={() => toggleZohoEntity(ent.id)}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          <span>{ent.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  {zohoPreview && (
                    <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">Dry-Run Preview Ready</span>
                        <Badge variant={zohoPreview.errors.length > 0 ? "warning" : "success"} dot>
                          {zohoPreview.validNewRows} valid new / {zohoPreview.totalRows} pulled
                        </Badge>
                      </div>
                      <div className="grid grid-cols-1 gap-2 font-mono text-[11px] tabular-nums sm:grid-cols-3">
                        <div>Accounts: +{zohoPreview.counts.accounts.newCount} ({zohoPreview.counts.accounts.existingCount} linked)</div>
                        <div>Contacts: +{zohoPreview.counts.parties.newCount} ({zohoPreview.counts.parties.existingCount} linked)</div>
                        <div>Items: +{zohoPreview.counts.items.newCount} ({zohoPreview.counts.items.existingCount} linked)</div>
                        <div>Invoices: +{zohoPreview.counts.invoices.newCount} ({zohoPreview.counts.invoices.skippedDuplicates} dup)</div>
                        <div>Bills: +{zohoPreview.counts.bills.newCount} ({zohoPreview.counts.bills.skippedDuplicates} dup)</div>
                        <div>Journals: +{zohoPreview.counts.journals.newCount} ({zohoPreview.counts.journals.skippedDuplicates} dup)</div>
                      </div>
                      {zohoPreview.hasMoreDetails && (
                        <p className="text-[11px] text-muted-foreground">
                          Batch capped for serverless safety — commit this slice, then re-run Pull to import remaining documents without duplicates.
                        </p>
                      )}
                      {zohoPreview.errors.length > 0 && (
                        <div className="space-y-1.5 rounded border border-red-600/30 bg-background p-2 text-[11px] text-red-700 dark:border-red-400/30 dark:text-red-300">
                          <div className="flex items-center justify-between">
                            <span className="font-medium">
                              {zohoPreview.errors.length} validation / lock-date issue(s)
                            </span>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => downloadDryRunErrorsCsv(zohoPreview)}
                            >
                              <Download className="h-3 w-3" />
                              Export CSV
                            </Button>
                          </div>
                          <div className="max-h-28 space-y-0.5 overflow-y-auto">
                            {zohoPreview.errors.slice(0, 10).map((e, i) => (
                              <p key={i}>
                                Row {e.rowNumber} ({humanizeEnum(e.entityType)}): {e.errorMessage}
                              </p>
                            ))}
                            {zohoPreview.errors.length > 10 && (
                              <p className="font-medium">
                                …and {zohoPreview.errors.length - 10} more error(s). Download CSV for full list.
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {canPostAccounting ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleZohoPull(true)}
                        disabled={zohoBusy || isOrgLocked}
                      >
                        <SearchCheck className="h-3.5 w-3.5" />
                        {zohoBusy ? "Pulling..." : "Dry-Run Preview"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleZohoPull(false)}
                        disabled={zohoBusy || isOrgLocked || !zohoPreview}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Commit Zoho Pull
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Pulling and posting Zoho Books records requires <code className="font-mono text-[11px]">accounting:post</code> permission.
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
                <span>
                  Idempotency Links — Tally:{" "}
                  <strong className="font-mono tabular-nums text-foreground">
                    {overview?.linkedRecordsBySource?.TALLY_PRIME ?? 0}
                  </strong>{" "}
                  · Zoho:{" "}
                  <strong className="font-mono tabular-nums text-foreground">
                    {overview?.linkedRecordsBySource?.ZOHO_BOOKS ?? 0}
                  </strong>
                </span>
                <span>One-way master: PrimeCore ERP</span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* CARD 3: SYNC & IMPORT LOG */}
      <Card>
        <CardHeader>
          <CardTitle>Sync & Migration Log</CardTitle>
          <CardDescription>
            Full history of Zoho API pulls, Zoho CSV imports, and TallyPrime XML/JSON batches with formula-safe error CSV downloads and non-destructive rollback.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataGrid
            columns={syncColumns}
            data={overview?.syncJobs ?? []}
            loading={loading}
            searchPlaceholder="Search batches by file name or source..."
            emptyTitle="No sync or migration batches recorded yet"
            emptyDescription="Run a Tally XML export, Zoho OAuth pull, or upload a migration file to see batch history and rollback controls here."
          />
        </CardContent>
      </Card>

      {/* CONFIRMATION MODAL: ROLLBACK IMPORT JOB */}
      <Modal
        open={Boolean(rollbackTarget)}
        onClose={() => setRollbackTarget(null)}
        title="Roll Back Sync Batch?"
        description={
          rollbackTarget
            ? `Batch: ${rollbackTarget.fileName} (${humanizeEnum(rollbackTarget.sourceType)})`
            : undefined
        }
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              autoFocus
              onClick={() => setRollbackTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={Boolean(rollingBackId)}
              onClick={handleRollbackConfirmed}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {rollingBackId ? "Rolling back..." : "Confirm Rollback"}
            </Button>
          </div>
        }
      >
        <div className="space-y-2 text-xs text-muted-foreground">
          <p>
            Posted vouchers, invoices, and bills created in this batch will be{" "}
            <strong className="text-foreground">marked CANCELLED (never hard-deleted)</strong> with immutable MCA Rule 3(1) EditLog entries.
          </p>
          <p>
            Rollback is automatically blocked if any document falls in a locked period, has payment allocations, credit/debit notes, or a live e-Invoice IRN.
          </p>
        </div>
      </Modal>

      {/* CONFIRMATION MODAL: DISCONNECT ZOHO */}
      <Modal
        open={confirmDisconnectOpen}
        onClose={() => setConfirmDisconnectOpen(false)}
        title="Disconnect Zoho Books?"
        description="This revokes and permanently wipes the stored encrypted OAuth refresh token for this company."
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              autoFocus
              onClick={() => setConfirmDisconnectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={zohoBusy}
              onClick={handleZohoDisconnect}
            >
              <Unlink className="h-3.5 w-3.5" />
              {zohoBusy ? "Disconnecting..." : "Disconnect & Wipe Token"}
            </Button>
          </div>
        }
      >
        <p className="text-xs text-muted-foreground">
          Existing records already imported into PrimeCore ERP and their idempotency links remain intact. You can reconnect Zoho Books at any time later.
        </p>
      </Modal>
    </div>
  );
}
