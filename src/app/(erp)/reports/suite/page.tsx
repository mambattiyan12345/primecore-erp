"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, Input, Select } from "@/components/ui/input";
import { KpiSkeletonGrid, TableSkeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency } from "@/lib/decimal";
import { buildSafeCsv } from "@/lib/ui/csv-safety";
import {
  COMMON_REPORTS,
  PREDEFINED_SAVED_VIEWS,
  REPORT_CATEGORIES,
} from "@/lib/erp/report-catalog";

type GenericRow = Record<string, string | number | boolean | null | undefined>;

interface SuitePayload {
  report: string;
  title: string;
  error?: string;
  [key: string]: unknown;
}

const VOUCHER_TYPES = [
  "ALL",
  "SALES",
  "PURCHASE",
  "JOURNAL",
  "CONTRA",
  "PAYMENT",
  "RECEIPT",
  "CREDIT_NOTE",
  "DEBIT_NOTE",
  "POS",
  "MANUFACTURING",
  "PAYROLL",
  "DEPRECIATION",
  "FOREX_REVAL",
  "DEF_REV",
];

function humanizeType(vt: string) {
  if (vt === "ALL") return "All Voucher Types";
  if (vt === "POS") return "POS";
  if (vt === "DEF_REV") return "Deferred Revenue";
  return vt
    .toLowerCase()
    .split("_")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function isNumericVal(val: unknown): boolean {
  if (typeof val === "number") return true;
  if (typeof val === "string" && val.trim() !== "" && /^-?\d+(\.\d+)?$/.test(val.trim())) return true;
  return false;
}

const SECONDARY_DETAIL_COLS = new Set([
  "narration",
  "notes",
  "vendorInvoiceRef",
  "taxRegime",
  "grnId",
  "createdAt",
  "reason",
]);

function SimpleTable({
  rows,
  condensed = false,
  emptyText = "No records found.",
}: {
  rows: GenericRow[];
  condensed?: boolean;
  emptyText?: string;
}) {
  if (!rows || rows.length === 0) {
    return <p className="py-3 text-xs text-muted-foreground">{emptyText}</p>;
  }
  const allCols = Object.keys(rows[0]).filter((c) => c !== "id");
  const cols = condensed
    ? allCols.filter((c) => !SECONDARY_DETAIL_COLS.has(c)).slice(0, 5)
    : allCols;
  const visibleRows = condensed ? rows.slice(0, 5) : rows;
  const numericCol = new Set(
    cols.filter((c) => visibleRows.some((r) => isNumericVal(r[c])))
  );
  return (
    <div className="space-y-1.5">
      {condensed && (rows.length > 5 || cols.length < allCols.length) && (
        <div className="text-[11px] text-muted-foreground">
          Condensed summary view (showing {visibleRows.length} of {rows.length} rows · {cols.length} of {allCols.length} columns). Press{" "}
          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px]">Alt+F1</kbd> or{" "}
          <kbd className="rounded border border-border bg-muted px-1 font-mono text-[10px]">Ctrl+H</kbd> for Detailed view.
        </div>
      )}
      <div className="erp-scroll overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border bg-muted/40 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <tr>
              {cols.map((col) => (
                <th
                  key={col}
                  className={`whitespace-nowrap px-3 py-2 font-medium ${
                    numericCol.has(col) ? "text-right" : ""
                  }`}
                >
                  {col.replace(/([A-Z])/g, " $1").trim()}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {visibleRows.map((row, idx) => (
              <tr key={String(row.id ?? idx)} className="transition-colors hover:bg-muted/30">
                {cols.map((col) => {
                  const val = row[col];
                  if (col === "href" && typeof val === "string") {
                    return (
                      <td key={col} className="px-3 py-2">
                        <Link href={val} className="font-medium text-primary hover:underline">
                          Open
                        </Link>
                      </td>
                    );
                  }
                  return (
                    <td
                      key={col}
                      className={`whitespace-nowrap px-3 py-2 ${
                        numericCol.has(col) ? "text-right font-mono tabular-nums" : ""
                      }`}
                    >
                      {typeof val === "boolean" ? (val ? "Yes" : "No") : String(val ?? "—")}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function downloadCsv(filename: string, rows: GenericRow[]) {
  if (!rows || rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  const csv = buildSafeCsv(
    cols,
    rows.map((r) => cols.map((c) => r[c] ?? ""))
  );
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function ReportsSuiteInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { organization } = useErp();
  const report = searchParams.get("report") ?? "statistics";
  const itemId = searchParams.get("itemId") ?? "";
  const voucherType = searchParams.get("voucherType") ?? "ALL";

  const [data, setData] = useState<SuitePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewName, setViewName] = useState("");
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState("");
  const [viewMode, setViewMode] = useState<"DETAILED" | "CONDENSED">("DETAILED");
  const [basisMode, setBasisMode] = useState<"ALL" | "POSTED_ONLY">("POSTED_ONLY");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "h") || (e.altKey && e.key === "F1")) {
        e.preventDefault();
        setViewMode((v) => (v === "DETAILED" ? "CONDENSED" : "DETAILED"));
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setBasisMode((b) => (b === "POSTED_ONLY" ? "ALL" : "POSTED_ONLY"));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ report, basisMode });
      if (itemId) qs.set("itemId", itemId);
      if (voucherType && voucherType !== "ALL") qs.set("voucherType", voucherType);
      const res = await fetch(`/api/reports/suite?${qs.toString()}`);
      const json = await res.json();
      setData(json);
    } finally {
      setLoading(false);
    }
  }, [report, itemId, voucherType, basisMode]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  function handleSaveView() {
    const label = viewName.trim() || data?.title || report;
    try {
      const raw = window.localStorage.getItem("primecore_saved_views");
      const prev: Array<{ id: string; label: string; href: string }> = raw ? JSON.parse(raw) : [];
      const qs = new URLSearchParams({ report });
      if (itemId) qs.set("itemId", itemId);
      if (voucherType && voucherType !== "ALL") qs.set("voucherType", voucherType);
      const href = `/reports/suite?${qs.toString()}`;
      const next = [
        { id: `custom-${Date.now()}`, label, href },
        ...prev.filter((v) => v.href !== href),
      ].slice(0, 12);
      window.localStorage.setItem("primecore_saved_views", JSON.stringify(next));
      window.dispatchEvent(new Event("primecore:saved-views-updated"));
      setViewName("");
      setSavedNotice(`Saved "${label}" to Go To -> Saved Views.`);
      setTimeout(() => setSavedNotice(null), 3000);
    } catch {
      setSavedNotice("Could not save view in browser storage.");
    }
  }

  const firstExportableRows = useMemo(() => {
    if (!data) return [];
    const candidateKeys = [
      "rows",
      "items",
      "vouchers",
      "masters",
      "recentDocuments",
      "orders",
      "jobWorks",
      "centres",
      "runs",
      "payslips",
      "unmatchedLines",
      "overdueInvoices",
      "recentEntries",
      "rsfOutliers",
      "abcItems",
      "landedCosts",
    ];
    for (const k of candidateKeys) {
      const val = data[k];
      if (Array.isArray(val) && val.length > 0) return val as GenericRow[];
    }
    return [];
  }, [data]);

  const filteredCategories = useMemo(() => {
    const q = catFilter.trim().toLowerCase();
    if (!q) return REPORT_CATEGORIES;
    return REPORT_CATEGORIES.map((cat) => ({
      ...cat,
      items: cat.items.filter(
        (i) => i.label.toLowerCase().includes(q) || cat.label.toLowerCase().includes(q)
      ),
    })).filter((cat) => cat.items.length > 0 || cat.label.toLowerCase().includes(q));
  }, [catFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={data?.title ?? "Display More Reports"}
        description="Unified Report Directory, Dashboards, Stock Queries, Registers, Exception & Verification Suite."
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setViewMode((v) => (v === "DETAILED" ? "CONDENSED" : "DETAILED"))}
              title="Alt+F1 or Ctrl+H: Toggle Detailed / Condensed View"
            >
              View (Alt+F1): {viewMode === "DETAILED" ? "Detailed" : "Condensed"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setBasisMode((b) => (b === "POSTED_ONLY" ? "ALL" : "POSTED_ONLY"))}
              title="Ctrl+B: Basis of Values (Posted Only vs Incl. Drafts)"
            >
              Basis (Ctrl+B): {basisMode === "POSTED_ONLY" ? "Posted Only" : "All (Incl. Drafts)"}
            </Button>
            <Input
              aria-label="Custom saved view name"
              placeholder="Custom view name..."
              value={viewName}
              onChange={(e) => setViewName(e.target.value)}
              className="h-8 w-40 text-xs"
            />
            <Button size="sm" variant="outline" onClick={handleSaveView}>
              Save View
            </Button>
            {firstExportableRows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => downloadCsv(`primecore-${report}.csv`, firstExportableRows)}
              >
                Export CSV
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              Print
            </Button>
          </div>
        }
      />

      {savedNotice && (
        <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-300">
          {savedNotice}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <Card className="no-print h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Report Explorer</CardTitle>
            <Input
              placeholder="Filter reports..."
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="mt-1 h-8 text-xs"
            />
          </CardHeader>
          <CardContent className="max-h-[70vh] space-y-3 overflow-y-auto text-xs">
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Saved Views
              </div>
              <div className="space-y-0.5">
                {PREDEFINED_SAVED_VIEWS.map((v) => (
                  <Link
                    key={v.id}
                    href={v.href}
                    className={`block rounded px-2 py-1 hover:bg-accent ${
                      report === v.id ? "bg-primary/10 font-semibold text-primary" : ""
                    }`}
                  >
                    {v.label} <span className="text-[10px] text-muted-foreground">{v.tag}</span>
                  </Link>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Common Reports
              </div>
              <div className="space-y-0.5">
                {COMMON_REPORTS.map((r) => (
                  <Link
                    key={r.id}
                    href={r.href}
                    className={`block rounded px-2 py-1 hover:bg-accent ${
                      r.href.includes(`report=${report}`) ? "bg-primary/10 font-semibold text-primary" : ""
                    }`}
                  >
                    {r.label}
                  </Link>
                ))}
              </div>
            </div>

            {filteredCategories.map((cat) => (
              <div key={cat.id}>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {cat.label}
                </div>
                <div className="space-y-0.5 pl-1">
                  {cat.items.map((sub) => (
                    <Link
                      key={sub.id}
                      href={sub.href}
                      className={`block rounded px-2 py-1 hover:bg-accent ${
                        sub.href.includes(`report=${report}`) ? "bg-primary/10 font-semibold text-primary" : ""
                      }`}
                    >
                      {sub.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          {report === "stock-query" && Array.isArray(data?.items) && (
            <Card className="no-print">
              <CardContent className="flex flex-wrap items-center gap-3 pt-4 text-xs">
                <span className="font-medium">Select Stock Item:</span>
                <Select
                  value={itemId || String((data.selectedItem as { id?: string } | null)?.id ?? "")}
                  onChange={(e) => router.push(`/reports/suite?report=stock-query&itemId=${e.target.value}`)}
                  className="h-8 w-72 text-xs"
                >
                  {(data.items as Array<{ id: string; sku: string; name: string }>).map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.sku} — {it.name}
                    </option>
                  ))}
                </Select>
              </CardContent>
            </Card>
          )}

          {report === "registers" && (
            <Card className="no-print">
              <CardContent className="flex flex-wrap items-center gap-3 pt-4 text-xs">
                <span className="font-medium">Register Type:</span>
                <Select
                  value={voucherType}
                  onChange={(e) => router.push(`/reports/suite?report=registers&voucherType=${e.target.value}`)}
                  className="h-8 w-56 text-xs"
                >
                  {VOUCHER_TYPES.map((vt) => (
                    <option key={vt} value={vt}>
                      {humanizeType(vt)}
                    </option>
                  ))}
                </Select>
                {typeof data?.totalAmountBase === "string" && (
                  <Badge variant="default" className="font-mono tabular-nums">
                    Total Base Value: {formatCurrency(data.totalAmountBase, organization.baseCurrencyCode)}
                  </Badge>
                )}
              </CardContent>
            </Card>
          )}

          {loading ? (
            <div className="space-y-4">
              <KpiSkeletonGrid count={3} />
              <Card className="overflow-hidden">
                <TableSkeleton rows={6} cols={5} />
              </Card>
            </div>
          ) : data?.error ? (
            <Card>
              <CardContent className="py-6 text-xs text-destructive">{data.error}</CardContent>
            </Card>
          ) : (
            <SuiteReportRenderer data={data} condensed={viewMode === "CONDENSED"} />
          )}
        </div>
      </div>
    </div>
  );
}

function MetricCards({ obj }: { obj: Record<string, string | number | boolean> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(obj).map(([k, v]) => (
        <Card key={k}>
          <CardHeader className="pb-1 pt-3">
            <CardDescription className="text-[11px] uppercase">
              {k.replace(/([A-Z])/g, " $1").trim()}
            </CardDescription>
            <CardTitle className="font-mono text-lg">
              {typeof v === "boolean" ? (v ? "PASS / YES" : "CHECK / NO") : String(v)}
            </CardTitle>
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

function SuiteReportRenderer({ data, condensed }: { data: SuitePayload | null; condensed?: boolean }) {
  if (!data) return null;

  const sections: Array<{ title: string; rows: GenericRow[] }> = [];
  const summaryObjects: Array<{ title: string; obj: Record<string, string | number | boolean> }> = [];

  for (const key of ["kpis", "metrics", "summary", "checks"]) {
    const val = data[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      summaryObjects.push({
        title: key.toUpperCase(),
        obj: val as Record<string, string | number | boolean>,
      });
    }
  }

  if (data.selectedItem && typeof data.selectedItem === "object") {
    summaryObjects.push({
      title: "SELECTED STOCK ITEM",
      obj: data.selectedItem as Record<string, string | number | boolean>,
    });
  }

  const tableKeys: Array<[string, string]> = [
    ["masters", "Master Record Counts"],
    ["vouchers", "Voucher Counts by Type & Status"],
    ["topParties", "Top Parties"],
    ["recentDocuments", "Recent Documents"],
    ["rows", "Report Rows"],
    ["bankAccounts", "Linked Bank Accounts"],
    ["items", "Items"],
    ["groups", "Stock Groups"],
    ["godowns", "Godown Stock Breakdown"],
    ["batches", "Batch Lots"],
    ["serials", "Serial Numbers"],
    ["recentEntries", "Recent Stock Movements"],
    ["unmatchedLines", "Unreconciled Bank Statement Lines"],
    ["cheques", "Cheque Register"],
    ["openReceivables", "Open Foreign Currency Receivables"],
    ["openPayables", "Open Foreign Currency Payables"],
    ["runs", "Run History"],
    ["orders", "Orders"],
    ["challans", "Delivery Challans"],
    ["grns", "Goods Receipt Notes"],
    ["matchExceptions", "3-Way Match Exceptions"],
    ["jobWorks", "Job Work Orders"],
    ["productionOrders", "Production Orders"],
    ["centres", "Cost Centres Summary"],
    ["budgets", "Budgets"],
    ["payslips", "Employee Payslips"],
    ["negativeStock", "Negative Stock Exceptions"],
    ["overdueInvoices", "Overdue Receivables"],
    ["overdueBills", "Overdue Payables"],
    ["locks", "Active Period / Record Locks"],
    ["recentLogs", "Permanent Audit Edit Log"],
    ["rsfOutliers", "RSF (Relative Size Factor) Outliers"],
    ["repeatedTransactions", "Repeated / Duplicate Patterns"],
    ["holidayTransactions", "Sunday / Holiday Vouchers"],
    ["staleCheques", "Stale Unreconciled Cheques (>90d)"],
    ["highestVouchers", "Top Highest-Value Vouchers"],
    ["pendingAdvances", "Pending Loans & Staff Advances"],
    ["abcItems", "ABC Pareto Classification"],
    ["landedCosts", "Landed Cost Allocations"],
  ];

  for (const [key, label] of tableKeys) {
    if (key === "items" && data.report === "stock-query") continue;
    const val = data[key];
    if (Array.isArray(val)) {
      sections.push({ title: label, rows: val as GenericRow[] });
    }
  }

  return (
    <div className="space-y-4">
      {summaryObjects.map((s) => (
        <div key={s.title} className="space-y-2">
          <MetricCards obj={s.obj} />
        </div>
      ))}

      {sections.map((sec) => (
        <Card key={sec.title}>
          <CardHeader className="pb-2 pt-3">
            <CardTitle className="text-sm">{sec.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <SimpleTable rows={sec.rows} condensed={Boolean(condensed)} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export default function ReportsSuitePage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 text-xs text-muted-foreground">Loading Reports Suite...</div>
      }
    >
      <ReportsSuiteInner />
    </Suspense>
  );
}
