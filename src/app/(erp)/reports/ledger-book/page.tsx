"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowDownLeft, ArrowUpRight, BookOpen, Scale } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Select } from "@/components/ui/input";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency, formatDateShort, humanizeEnum } from "@/lib/ui/formatters";

interface LedgerEntry {
  id: string;
  voucherNumber: string;
  voucherType: string;
  postingDate: string;
  costCentre: string;
  narration: string;
  baseDebit: string;
  baseCredit: string;
  runningBalance: string;
}

export default function LedgerBookPage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [accountId, setAccountId] = useState("");
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingEntries, setLoadingEntries] = useState(false);

  useEffect(() => {
    setLoadingAccounts(true);
    fetch("/api/reports/ledger-book")
      .then((r) => r.json())
      .then((d) => {
        const list = d.accounts ?? [];
        setAccounts(list);
        if (list[0]) setAccountId(list[0].id);
      })
      .finally(() => setLoadingAccounts(false));
  }, []);

  useEffect(() => {
    if (!accountId) return;
    setLoadingEntries(true);
    fetch(`/api/reports/ledger-book?accountId=${accountId}`)
      .then((r) => r.json())
      .then((d) => setEntries(d.entries ?? []))
      .finally(() => setLoadingEntries(false));
  }, [accountId]);

  const totalDebit = useMemo(
    () => entries.reduce((sum, e) => sum + (Number(e.baseDebit) || 0), 0),
    [entries]
  );
  const totalCredit = useMemo(
    () => entries.reduce((sum, e) => sum + (Number(e.baseCredit) || 0), 0),
    [entries]
  );
  const closingBalance = entries.length > 0 ? entries[entries.length - 1].runningBalance : "0";
  const selectedAccount = accounts.find((a) => a.id === accountId);

  const columns: ColumnDef<LedgerEntry>[] = [
    {
      accessorKey: "postingDate",
      header: "Date",
      cell: ({ row }) => (
        <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
          {formatDateShort(row.original.postingDate)}
        </span>
      ),
    },
    {
      accessorKey: "voucherNumber",
      header: "Voucher #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.voucherNumber}
        </span>
      ),
    },
    {
      accessorKey: "voucherType",
      header: "Type",
      cell: ({ row }) => <Badge variant="outline">{humanizeEnum(row.original.voucherType)}</Badge>,
    },
    {
      accessorKey: "costCentre",
      header: "Cost Centre",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">{row.original.costCentre || "—"}</span>
      ),
    },
    {
      accessorKey: "narration",
      header: "Narration",
      cell: ({ row }) => (
        <span className="line-clamp-2 max-w-xs text-xs text-foreground">
          {row.original.narration || "—"}
        </span>
      ),
    },
    {
      accessorKey: "baseDebit",
      header: "Debit",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.baseDebit) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {Number(row.original.baseDebit) > 0
            ? formatCurrency(row.original.baseDebit, currency)
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "baseCredit",
      header: "Credit",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.baseCredit) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {Number(row.original.baseCredit) > 0
            ? formatCurrency(row.original.baseCredit, currency)
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "runningBalance",
      header: "Running Balance",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.runningBalance) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
          {formatCurrency(row.original.runningBalance, currency)}
        </span>
      ),
    },
  ];

  const isLoading = loadingAccounts || loadingEntries;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Drill-Down Ledger Book"
        description={
          selectedAccount
            ? `Posted transactions and running balance for ${selectedAccount.code} — ${selectedAccount.name}.`
            : "Inspect posted double-entry transactions and running balances for any ledger account."
        }
        actions={
          <Select
            aria-label="Select ledger account"
            className="h-8 w-72 text-xs"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            disabled={loadingAccounts}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </Select>
        }
      />

      {isLoading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Entries</CardTitle>
              <BookOpen className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {entries.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Posted voucher lines</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Debits</CardTitle>
              <ArrowDownLeft className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalDebit, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Debit turnover</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Total Credits</CardTitle>
              <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(totalCredit, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Credit turnover</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Closing Balance</CardTitle>
              <Scale className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatCurrency(closingBalance, currency)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Latest running balance</p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={entries}
        loading={isLoading}
        searchPlaceholder="Search voucher #, type, cost centre, or narration..."
        emptyTitle="No posted transactions for this account"
        emptyDescription="Select another ledger account from the dropdown or post vouchers to see activity here."
      />
    </div>
  );
}
