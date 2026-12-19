"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { Badge, Field, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency } from "@/lib/decimal";

interface CostCentreRow {
  id: string;
  code: string;
  name: string;
  categoryName: string;
  totalDebit: string;
  totalCredit: string;
  netBalance: string;
}

export default function CostCentresPage() {
  const { organization } = useErp();
  const [rows, setRows] = useState<CostCentreRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryName, setCategoryName] = useState("Departments");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/accounting/cost-centres");
      if (res.ok) {
        const data = await res.json();
        setRows(data.costCentres ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/cost-centres", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryName, code, name }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to create cost centre");
        return;
      }
      setCode("");
      setName("");
      setDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const curr = organization.baseCurrencyCode;

  const columns: ColumnDef<CostCentreRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Cost Centre",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "categoryName",
      header: "Category",
      cell: ({ row }) => <Badge variant="secondary">{row.original.categoryName}</Badge>,
    },
    {
      accessorKey: "totalDebit",
      header: "Total Debit",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.totalDebit),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums">
          {formatCurrency(row.original.totalDebit, curr)}
        </span>
      ),
    },
    {
      accessorKey: "totalCredit",
      header: "Total Credit",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.totalCredit),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums">
          {formatCurrency(row.original.totalCredit, curr)}
        </span>
      ),
    },
    {
      accessorKey: "netBalance",
      header: "Net Allocation",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.netBalance),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-semibold tabular-nums">
          {formatCurrency(row.original.netBalance, curr)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Cost Centres & P&L Allocation"
        description="Track departmental, project, and branch-level profit and cost allocations across posted vouchers."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {rows.length} cost centres
            </Badge>
          ) : null
        }
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setError(null);
              setDrawerOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            New Cost Centre
          </Button>
        }
      />

      <DataGrid
        columns={columns}
        data={rows}
        loading={loading}
        searchPlaceholder="Search cost centres by code, name, or category..."
        emptyTitle="No cost centres configured"
        emptyDescription="Create a cost centre to allocate expenses and revenues across teams or branches."
        emptyAction={
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Cost Centre
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Cost Centre"
        description="Group cost centres by category (Departments, Branches, Projects) for P&L reporting."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-cc-form" size="sm" disabled={submitting}>
              {submitting ? "Adding..." : "Add Cost Centre"}
            </Button>
          </>
        }
      >
        <form id="create-cc-form" onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <Field label="Category" htmlFor="cc-category" required>
            <Input
              id="cc-category"
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder="e.g. Departments"
              required
            />
          </Field>

          <Field label="Cost Centre Code" htmlFor="cc-code" required>
            <Input
              id="cc-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. CC-RND"
              className="font-mono"
              required
            />
          </Field>

          <Field label="Cost Centre Name" htmlFor="cc-name" required>
            <Input
              id="cc-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Research & Development"
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
