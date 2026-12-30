"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, FileSpreadsheet, Landmark, Plus, Scale, ScrollText, Wand2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface StatementLineRow {
  id: string;
  txnDate: string;
  description: string;
  debitAmount: string;
  creditAmount: string;
  matchStatus: string;
  fileName?: string;
}

interface ChequeRow {
  id: string;
  chequeNumber: string;
  payee: string;
  amount: string;
  chequeDate: string;
  status: string;
  bankAccount: { bankName: string; accountNumberMasked: string };
}

export default function BankReconciliationPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [bankAccounts, setBankAccounts] = useState<
    Array<{ id: string; bankName: string; accountNumberMasked: string }>
  >([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<
    Array<{ id: string; code: string; name: string; isBankOrCash: boolean }>
  >([]);
  const [allAccounts, setAllAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [imports, setImports] = useState<
    Array<{ id: string; fileName: string; totalLines: number; lines: StatementLineRow[] }>
  >([]);
  const [rules, setRules] = useState<
    Array<{ id: string; name: string; pattern: string; targetAccountId?: string }>
  >([]);
  const [categorizePick, setCategorizePick] = useState<Record<string, string>>({});
  const [categorizingId, setCategorizingId] = useState<string | null>(null);
  const [bulkCategorizing, setBulkCategorizing] = useState(false);
  const [voucherLines, setVoucherLines] = useState<
    Array<{
      id: string;
      baseDebit: string;
      baseCredit: string;
      voucher: { voucherNumber: string; postingDate: string };
    }>
  >([]);
  const [cheques, setCheques] = useState<ChequeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"STATEMENT" | "CHEQUES" | "SETUP">("STATEMENT");

  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [bankName, setBankName] = useState("HDFC Corporate Bank");
  const [accountNumberMasked, setAccountNumberMasked] = useState("XXXX-4821");
  const [selectedBankId, setSelectedBankId] = useState("");
  const [csvText, setCsvText] = useState(
    "Date,Description,Reference,Debit,Credit\n2026-12-16,Customer Settlement NEFT,UTR901,0,59000.00\n2026-12-16,Bank SMS Charges,CHG01,118.00,0"
  );

  const [ruleName, setRuleName] = useState("Bank Charges Auto-Tag");
  const [rulePattern, setRulePattern] = useState("SMS Charges");
  const [ruleTargetAccId, setRuleTargetAccId] = useState("");

  const [chequeNo, setChequeNo] = useState("CHQ-1001");
  const [payee, setPayee] = useState("");
  const [chequeAmt, setChequeAmt] = useState("15000");
  const [chequeDate, setChequeDate] = useState(new Date().toISOString().slice(0, 10));
  const [matchPick, setMatchPick] = useState<Record<string, string>>({});

  const [bankDrawerOpen, setBankDrawerOpen] = useState(false);
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const [csvDrawerOpen, setCsvDrawerOpen] = useState(false);
  const [chequeDrawerOpen, setChequeDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, aRes, cRes] = await Promise.all([
        fetch("/api/banking/reconcile"),
        fetch("/api/accounting/accounts"),
        fetch("/api/banking/cheques"),
      ]);
      if (bRes.ok) {
        const bd = await bRes.json();
        const banks = bd.bankAccounts ?? [];
        setBankAccounts(banks);
        setImports(bd.imports ?? []);
        setRules(bd.rules ?? []);
        setVoucherLines(bd.voucherLines ?? []);
        setSelectedBankId((prev) => prev || banks[0]?.id || "");
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        const all = ad.accounts ?? [];
        setAllAccounts(all);
        const bankLedgers = all.filter((a: { isBankOrCash: boolean }) => a.isBankOrCash);
        const preferred = bankLedgers.length > 0 ? bankLedgers : all;
        setLedgerAccounts(preferred);
        if (preferred[0]) setLedgerAccountId((prev) => prev || preferred[0].id);
        if (all[0]) setRuleTargetAccId((prev) => prev || all[0].id);
      }
      if (cRes.ok) {
        const cd = await cRes.json();
        setCheques(cd.cheques ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateBank(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "BANK_ACCOUNT", ledgerAccountId, bankName, accountNumberMasked }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to link bank account." });
        return;
      }
      setBankDrawerOpen(false);
      setStatusMsg({ type: "success", text: `Linked bank account ${bankName} (${accountNumberMasked}).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "IMPORT_CSV",
          bankAccountId: selectedBankId,
          fileName: "bank_feed.csv",
          csvText,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Import failed." });
        return;
      }
      setCsvDrawerOpen(false);
      setStatusMsg({
        type: "success",
        text: `Imported ${data.totalLines} lines; auto-matched ${data.autoMatchedCount} against posted ledger vouchers.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleManualMatch = useCallback(
    async (statementLineId: string, unmatch = false) => {
      setStatusMsg(null);
      const pickedVoucherLineId = matchPick[statementLineId] ?? voucherLines[0]?.id;
      const vl = voucherLines.find((v) => v.id === pickedVoucherLineId);
      const res = await fetch("/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "MANUAL_MATCH",
          statementLineId,
          voucherLineId: unmatch ? null : pickedVoucherLineId,
          matchedVoucherNo: unmatch ? null : vl?.voucher.voucherNumber ?? "MANUAL",
          unmatch,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatusMsg({ type: "error", text: data.error ?? "Failed to update bank match." });
        return;
      }
      await load();
    },
    [matchPick, voucherLines, load]
  );

  const handleQuickCategorize = useCallback(
    async (line: StatementLineRow) => {
      const matchedRule = rules.find((r) =>
        line.description.toLowerCase().includes(r.pattern.toLowerCase())
      );
      const targetAccountId =
        categorizePick[line.id] ?? matchedRule?.targetAccountId ?? allAccounts[0]?.id;
      if (!targetAccountId) {
        setStatusMsg({ type: "error", text: "Select a counter ledger account to categorize." });
        return;
      }
      setCategorizingId(line.id);
      setStatusMsg(null);
      try {
        const res = await fetch("/api/banking/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "QUICK_CATEGORIZE",
            statementLineId: line.id,
            targetAccountId,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setStatusMsg({ type: "error", text: data.error ?? "Quick categorize failed." });
          return;
        }
        const first = data.categorized?.[0];
        setStatusMsg({
          type: "success",
          text: first
            ? `Posted ${first.voucherType} voucher ${first.voucherNumber} and reconciled statement line.`
            : "Statement line categorized and reconciled.",
        });
        await load();
      } finally {
        setCategorizingId(null);
      }
    },
    [rules, categorizePick, allAccounts, load]
  );

  async function handleBulkCategorizeByRules() {
    setBulkCategorizing(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "BULK_CATEGORIZE_BY_RULES" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Bulk rule categorization failed." });
        return;
      }
      setStatusMsg({
        type: "success",
        text:
          data.categorizedCount > 0
            ? `Auto-categorized ${data.categorizedCount} unmatched bank line(s) via BankMatchRule into posted vouchers & reconciled them.`
            : "No unmatched lines matched your active Bank Match Rules.",
      });
      await load();
    } finally {
      setBulkCategorizing(false);
    }
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/banking/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CREATE_RULE",
          name: ruleName,
          pattern: rulePattern,
          targetAccountId: ruleTargetAccId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to create rule." });
        return;
      }
      setRuleDrawerOpen(false);
      setStatusMsg({ type: "success", text: `Saved auto-match rule "${ruleName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssueCheque(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/banking/cheques", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bankAccountId: selectedBankId,
          chequeNumber: chequeNo,
          payee,
          amount: chequeAmt,
          chequeDate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMsg({ type: "error", text: data.error ?? "Failed to issue cheque." });
        return;
      }
      setPayee("");
      setChequeDrawerOpen(false);
      setStatusMsg({ type: "success", text: `Recorded cheque ${chequeNo} for ${payee}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleChequeStatus = useCallback(
    async (chequeId: string, status: string) => {
      setStatusMsg(null);
      const res = await fetch("/api/banking/cheques", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chequeId, status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatusMsg({ type: "error", text: data.error ?? "Failed to update cheque status." });
        return;
      }
      await load();
    },
    [load]
  );

  const flatStatementLines = useMemo<StatementLineRow[]>(
    () =>
      imports.flatMap((imp) =>
        imp.lines.map((l) => ({
          ...l,
          fileName: imp.fileName,
        }))
      ),
    [imports]
  );

  const unmatchedCount = useMemo(
    () => flatStatementLines.filter((l) => l.matchStatus === "UNMATCHED").length,
    [flatStatementLines]
  );

  const pendingChequesCount = useMemo(
    () => cheques.filter((c) => c.status !== "CLEARED").length,
    [cheques]
  );

  const statementColumns = useMemo<ColumnDef<StatementLineRow, unknown>[]>(
    () => [
      {
        accessorKey: "txnDate",
        header: "Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.txnDate)}
          </span>
        ),
      },
      {
        accessorKey: "description",
        header: "Statement Narrative",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="font-medium text-foreground">{row.original.description}</div>
            {row.original.fileName && (
              <div className="font-mono text-[10px] text-muted-foreground">
                {row.original.fileName}
              </div>
            )}
          </div>
        ),
      },
      {
        accessorKey: "debitAmount",
        header: "Debit",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {Number(row.original.debitAmount) > 0
              ? formatCurrency(row.original.debitAmount, currencyCode)
              : "—"}
          </span>
        ),
      },
      {
        accessorKey: "creditAmount",
        header: "Credit",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {Number(row.original.creditAmount) > 0
              ? formatCurrency(row.original.creditAmount, currencyCode)
              : "—"}
          </span>
        ),
      },
      {
        accessorKey: "matchStatus",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.matchStatus)} dot>
            {humanizeEnum(row.original.matchStatus)}
          </Badge>
        ),
      },
      {
        id: "reconcile",
        header: "Match / Quick Categorize (Zoho Feed)",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => {
          const l = row.original;
          const matchedRule = rules.find((r) =>
            l.description.toLowerCase().includes(r.pattern.toLowerCase())
          );
          const defaultCatAcc =
            categorizePick[l.id] ?? matchedRule?.targetAccountId ?? allAccounts[0]?.id ?? "";
          return l.matchStatus === "UNMATCHED" ? (
            <div className="flex flex-col items-end gap-1.5">
              <div className="flex items-center justify-end gap-1.5">
                <Select
                  aria-label="Pick voucher line to match"
                  className="h-7 w-40 text-[11px]"
                  value={matchPick[l.id] ?? voucherLines[0]?.id ?? ""}
                  onChange={(e) => setMatchPick((m) => ({ ...m, [l.id]: e.target.value }))}
                >
                  {voucherLines.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.voucher.voucherNumber} (Dr {v.baseDebit} / Cr {v.baseCredit})
                    </option>
                  ))}
                </Select>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={voucherLines.length === 0}
                  onClick={() => handleManualMatch(l.id, false)}
                >
                  Match
                </Button>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <Select
                  aria-label={`Quick categorize counter ledger for ${l.description}`}
                  className="h-7 w-40 text-[11px]"
                  value={defaultCatAcc}
                  onChange={(e) =>
                    setCategorizePick((prev) => ({ ...prev, [l.id]: e.target.value }))
                  }
                >
                  {allAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={categorizingId === l.id || !defaultCatAcc}
                  onClick={() => handleQuickCategorize(l)}
                  title={
                    matchedRule
                      ? `Rule matched: ${matchedRule.name} — posts Payment/Receipt voucher & reconciles`
                      : "Post Payment/Receipt voucher & reconcile immediately"
                  }
                >
                  {categorizingId === l.id ? "Posting..." : "Categorize"}
                </Button>
              </div>
            </div>
          ) : (
            <Button size="xs" variant="ghost" onClick={() => handleManualMatch(l.id, true)}>
              Unmatch
            </Button>
          );
        },
      },
    ],
    [
      currencyCode,
      matchPick,
      voucherLines,
      handleManualMatch,
      rules,
      categorizePick,
      allAccounts,
      categorizingId,
      handleQuickCategorize,
    ]
  );

  const chequeColumns = useMemo<ColumnDef<ChequeRow, unknown>[]>(
    () => [
      {
        accessorKey: "chequeNumber",
        header: "Cheque #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">{row.original.chequeNumber}</span>
        ),
      },
      {
        accessorKey: "payee",
        header: "Payee",
        cell: ({ row }) => <span className="font-medium">{row.original.payee}</span>,
      },
      {
        id: "bank",
        header: "Bank Account",
        accessorFn: (r) => `${r.bankAccount.bankName} ${r.bankAccount.accountNumberMasked}`,
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.bankAccount.bankName} ({row.original.bankAccount.accountNumberMasked})
          </span>
        ),
      },
      {
        accessorKey: "chequeDate",
        header: "Cheque Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.chequeDate)}
          </span>
        ),
      },
      {
        accessorKey: "amount",
        header: "Amount",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.amount, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)} dot>
            {humanizeEnum(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "action",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.status !== "CLEARED" ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => handleChequeStatus(row.original.id, "CLEARED")}
            >
              Mark Cleared
            </Button>
          ) : null,
      },
    ],
    [currencyCode, handleChequeStatus]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bank Reconciliation & Cheque Register"
        description="Import bank CSV feeds, auto-match against posted vouchers (±7 days), configure rules, and track PDCs."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setBankDrawerOpen(true)}>
              <Landmark className="h-3.5 w-3.5" />
              Link Bank
            </Button>
            <Button variant="outline" size="sm" onClick={() => setRuleDrawerOpen(true)}>
              <Wand2 className="h-3.5 w-3.5" />
              Match Rule
            </Button>
            {unmatchedCount > 0 && rules.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                disabled={bulkCategorizing}
                onClick={handleBulkCategorizeByRules}
                title="Bulk post Payment/Receipt vouchers for unmatched lines matching your Bank Match Rules"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {bulkCategorizing ? "Categorizing..." : "Auto-Categorize by Rules"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={bankAccounts.length === 0}
              onClick={() => setChequeDrawerOpen(true)}
            >
              <ScrollText className="h-3.5 w-3.5" />
              Issue Cheque
            </Button>
            <Button
              size="sm"
              disabled={bankAccounts.length === 0}
              onClick={() => setCsvDrawerOpen(true)}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Import Statement CSV
            </Button>
          </>
        }
      />

      {statusMsg && (
        <div
          role={statusMsg.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            statusMsg.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {statusMsg.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Linked Bank Accounts</span>
                <Landmark className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {bankAccounts.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {rules.length} active matching rules
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Statement Lines</span>
                <Scale className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {flatStatementLines.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                From {imports.length} imported statements
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Unmatched Lines</span>
                <CheckCircle2
                  className={cn(
                    "h-4 w-4",
                    unmatchedCount === 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-warning"
                  )}
                />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {unmatchedCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Awaiting manual or rule reconciliation
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Pending Cheques / PDC</span>
                <ScrollText className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {pendingChequesCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {cheques.length} total recorded cheques
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "STATEMENT", label: "Statement Reconciliation", count: flatStatementLines.length },
            { id: "CHEQUES", label: "Cheque & PDC Register", count: cheques.length },
            { id: "SETUP", label: "Banks & Match Rules", count: bankAccounts.length + rules.length },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === t.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{t.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "STATEMENT" && (
        <DataGrid
          columns={statementColumns}
          data={flatStatementLines}
          loading={loading}
          searchPlaceholder="Filter statement lines by narrative, date, or status..."
          emptyTitle="No bank statement lines imported"
          emptyDescription="Link a bank ledger and import a CSV feed to reconcile against posted vouchers."
          emptyAction={
            bankAccounts.length === 0 ? (
              <Button size="sm" onClick={() => setBankDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Link Bank Ledger
              </Button>
            ) : (
              <Button size="sm" onClick={() => setCsvDrawerOpen(true)}>
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Import Statement CSV
              </Button>
            )
          }
        />
      )}

      {activeTab === "CHEQUES" && (
        <DataGrid
          columns={chequeColumns}
          data={cheques}
          loading={loading}
          searchPlaceholder="Filter cheques by number, payee, or status..."
          emptyTitle="No cheques recorded"
          emptyDescription="Issue and track cheques or post-dated cheques (PDCs) through clearance."
          emptyAction={
            <Button
              size="sm"
              disabled={bankAccounts.length === 0}
              onClick={() => setChequeDrawerOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Issue Cheque
            </Button>
          }
        />
      )}

      {activeTab === "SETUP" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Linked Bank Accounts ({bankAccounts.length})</CardTitle>
              <CardDescription>Connected to Chart of Accounts cash &amp; bank ledgers</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {bankAccounts.length === 0 ? (
                <p className="py-4 text-center text-muted-foreground">No bank accounts linked yet.</p>
              ) : (
                bankAccounts.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2.5"
                  >
                    <span className="font-medium text-foreground">{b.bankName}</span>
                    <span className="font-mono text-muted-foreground">{b.accountNumberMasked}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Auto-Match Rules ({rules.length})</CardTitle>
              <CardDescription>Pattern rules applied automatically during CSV ingestion</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {rules.length === 0 ? (
                <p className="py-4 text-center text-muted-foreground">No matching rules configured.</p>
              ) : (
                rules.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-2.5"
                  >
                    <span className="font-medium text-foreground">{r.name}</span>
                    <Badge variant="outline" className="font-mono">
                      &ldquo;{r.pattern}&rdquo;
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Link Bank Ledger Drawer */}
      <SlideOver
        open={bankDrawerOpen}
        onClose={() => setBankDrawerOpen(false)}
        title="Link Bank Ledger"
        description="Connect a Chart of Accounts bank ledger to enable CSV statement feeds and cheque tracking."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setBankDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="link-bank-form" size="sm" disabled={submitting}>
              {submitting ? "Linking..." : "Register Bank"}
            </Button>
          </>
        }
      >
        <form id="link-bank-form" onSubmit={handleCreateBank} className="space-y-4">
          <Field label="Bank Ledger Account" htmlFor="brs-ledger" required>
            <Select
              id="brs-ledger"
              value={ledgerAccountId}
              onChange={(e) => setLedgerAccountId(e.target.value)}
              required
            >
              {ledgerAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bank Name" htmlFor="brs-bank-name" required>
            <Input
              id="brs-bank-name"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              required
            />
          </Field>
          <Field label="Masked Account Number" htmlFor="brs-acct-no" required>
            <Input
              id="brs-acct-no"
              value={accountNumberMasked}
              onChange={(e) => setAccountNumberMasked(e.target.value)}
              className="font-mono"
              required
            />
          </Field>
        </form>
      </SlideOver>

      {/* Bank Match Rules Drawer */}
      <SlideOver
        open={ruleDrawerOpen}
        onClose={() => setRuleDrawerOpen(false)}
        title="Create Bank Match Rule"
        description="Automatically classify recurring bank statement narratives to a target GL account."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setRuleDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-rule-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Rule"}
            </Button>
          </>
        }
      >
        <form id="create-rule-form" onSubmit={handleCreateRule} className="space-y-4">
          <Field label="Rule Name" htmlFor="rule-name" required>
            <Input
              id="rule-name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder="e.g. Bank Charges Auto-Tag"
              required
            />
          </Field>
          <Field label="Statement Text Pattern" htmlFor="rule-pattern" required>
            <Input
              id="rule-pattern"
              value={rulePattern}
              onChange={(e) => setRulePattern(e.target.value)}
              placeholder="e.g. SMS Charges"
              required
            />
          </Field>
          <Field label="Target Ledger Account" htmlFor="rule-target" required>
            <Select
              id="rule-target"
              value={ruleTargetAccId}
              onChange={(e) => setRuleTargetAccId(e.target.value)}
              required
            >
              {allAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </SlideOver>

      {/* Import Bank Statement CSV Drawer */}
      <SlideOver
        open={csvDrawerOpen}
        onClose={() => setCsvDrawerOpen(false)}
        title="Import Bank Statement CSV"
        description="Parses CSV transactions and auto-matches credits/debits against posted vouchers (±7 days)."
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCsvDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="import-csv-form" size="sm" disabled={submitting}>
              {submitting ? "Importing..." : "Import & Auto-Reconcile"}
            </Button>
          </>
        }
      >
        <form id="import-csv-form" onSubmit={handleImportCsv} className="space-y-4">
          <Field label="Target Bank Account" htmlFor="csv-bank" required>
            <Select
              id="csv-bank"
              value={selectedBankId}
              onChange={(e) => setSelectedBankId(e.target.value)}
              required
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bankName} ({b.accountNumberMasked})
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="CSV Statement Payload"
            htmlFor="csv-payload"
            hint="Columns: Date,Description,Reference,Debit,Credit"
            required
          >
            <Textarea
              id="csv-payload"
              rows={7}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="font-mono text-xs"
              required
            />
          </Field>
        </form>
      </SlideOver>

      {/* Issue Cheque / PDC Drawer */}
      <SlideOver
        open={chequeDrawerOpen}
        onClose={() => setChequeDrawerOpen(false)}
        title="Record Cheque / PDC"
        description="Track issued cheques and post-dated cheques through bank clearance."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setChequeDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="issue-cheque-form" size="sm" disabled={submitting}>
              {submitting ? "Recording..." : "Record Cheque"}
            </Button>
          </>
        }
      >
        <form id="issue-cheque-form" onSubmit={handleIssueCheque} className="space-y-4">
          <Field label="Issuing Bank Account" htmlFor="chq-bank" required>
            <Select
              id="chq-bank"
              value={selectedBankId}
              onChange={(e) => setSelectedBankId(e.target.value)}
              required
            >
              {bankAccounts.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bankName} ({b.accountNumberMasked})
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Cheque Number" htmlFor="chq-no" required>
              <Input
                id="chq-no"
                value={chequeNo}
                onChange={(e) => setChequeNo(e.target.value)}
                className="font-mono"
                required
              />
            </Field>
            <Field label="Cheque Date" htmlFor="chq-date" required>
              <Input
                id="chq-date"
                type="date"
                value={chequeDate}
                onChange={(e) => setChequeDate(e.target.value)}
                required
              />
            </Field>
          </div>
          <Field label="Payee Name" htmlFor="chq-payee" required>
            <Input
              id="chq-payee"
              placeholder="e.g. Bharat Logistics Pvt Ltd"
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              required
            />
          </Field>
          <Field label={`Amount (${currencyCode})`} htmlFor="chq-amt" required>
            <Input
              id="chq-amt"
              value={chequeAmt}
              onChange={(e) => setChequeAmt(e.target.value)}
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
