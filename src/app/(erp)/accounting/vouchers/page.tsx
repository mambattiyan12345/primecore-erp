"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { DataGrid } from "@/components/shared/DataGrid";

interface VoucherRow {
  id: string;
  voucherNumber: string;
  voucherType: string;
  postingDate: string;
  status: string;
  currencyCode: string;
  totalBaseDebit: string;
  totalBaseCredit: string;
  taxRegime: string | null;
  narration: string | null;
  lines: Array<{
    id: string;
    account: { code: string; name: string };
    costCentre: { code: string; name: string } | null;
    baseDebit: string;
    baseCredit: string;
  }>;
}

export default function VouchersPage() {
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);

  useEffect(() => {
    fetch("/api/accounting/vouchers")
      .then((r) => r.json())
      .then((d) => setVouchers(d.vouchers ?? []));
  }, []);

  const columns: ColumnDef<VoucherRow>[] = [
    { accessorKey: "voucherNumber", header: "Voucher #" },
    {
      accessorKey: "voucherType",
      header: "Type",
      cell: ({ row }) => <Badge variant="outline">{row.original.voucherType}</Badge>,
    },
    {
      accessorKey: "postingDate",
      header: "Date",
      cell: ({ row }) => row.original.postingDate.slice(0, 10),
    },
    {
      id: "accounts",
      header: "Particulars",
      cell: ({ row }) =>
        row.original.lines
          .map((l) => `${l.account.code} ${l.account.name}`)
          .slice(0, 2)
          .join(" / "),
    },
    { accessorKey: "currencyCode", header: "Curr" },
    {
      accessorKey: "totalBaseDebit",
      header: "Base Debit",
      cell: ({ row }) => Number(row.original.totalBaseDebit).toFixed(2),
    },
    {
      accessorKey: "totalBaseCredit",
      header: "Base Credit",
      cell: ({ row }) => Number(row.original.totalBaseCredit).toFixed(2),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const s = row.original.status;
        const variant =
          s === "POSTED" ? "success" : s === "PENDING_APPROVAL" ? "warning" : "outline";
        return <Badge variant={variant}>{s}</Badge>;
      },
    },
    {
      accessorKey: "taxRegime",
      header: "Tax Snapshot",
      cell: ({ row }) => row.original.taxRegime ?? "—",
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold">Day Book & Accounting Vouchers</h1>
          <p className="text-xs text-muted-foreground">
            Every operational & manual entry balanced in base currency
          </p>
        </div>
        <Link href="/accounting/vouchers/new">
          <Button size="sm">+ New Voucher (F7)</Button>
        </Link>
      </div>

      <DataGrid columns={columns} data={vouchers} searchPlaceholder="Filter Day Book..." />
    </div>
  );
}
