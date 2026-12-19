"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency } from "@/lib/decimal";

interface VoucherRow {
  id: string;
  voucherNumber: string;
  voucherType: string;
  entryMode?: string;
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

interface EditLogRow {
  id: string;
  action: string;
  version: number;
  reason: string | null;
  previousJson: unknown;
  nextJson: unknown;
  createdAt: string;
  actor: { fullName: string; role: string } | null;
}

const STATUS_FILTERS = ["ALL", "POSTED", "DRAFT", "CANCELLED"] as const;

function humanizeEnum(val: string) {
  return val
    .toLowerCase()
    .split("_")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

export default function VouchersPage() {
  const router = useRouter();
  const { organization } = useErp();
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>("ALL");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [editLogModal, setEditLogModal] = useState<{ voucherNumber: string; logs: EditLogRow[] } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/accounting/vouchers");
      const d = await r.json();
      setVouchers(d.vouchers ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleDuplicate = useCallback(
    async (id: string) => {
      setStatusMsg(null);
      const res = await fetch(`/api/accounting/vouchers/${id}`, { method: "POST" });
      const d = await res.json();
      if (res.ok) {
        setStatusMsg(`Duplicated voucher ${d.voucher?.voucherNumber ?? "successfully"}.`);
        await load();
      } else {
        setStatusMsg(d.error ?? "Failed to duplicate voucher");
      }
    },
    [load]
  );

  const handleAction = useCallback(
    async (id: string, action: "POST" | "CANCEL") => {
      setStatusMsg(null);
      const res = await fetch(`/api/accounting/vouchers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const d = await res.json();
      if (res.ok) {
        setStatusMsg(`Voucher ${action === "POST" ? "posted" : "cancelled"}.`);
        await load();
      } else {
        setStatusMsg(d.error ?? "Action failed");
      }
    },
    [load]
  );

  const openEditLog = useCallback(async (id: string, voucherNumber: string) => {
    const res = await fetch(`/api/accounting/vouchers/${id}`);
    const d = await res.json();
    if (res.ok) {
      setEditLogModal({ voucherNumber, logs: d.editLogs ?? [] });
    }
  }, []);

  const filteredVouchers = useMemo(() => {
    if (statusFilter === "ALL") return vouchers;
    return vouchers.filter((v) => v.status === statusFilter);
  }, [vouchers, statusFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: vouchers.length };
    for (const v of vouchers) {
      map[v.status] = (map[v.status] ?? 0) + 1;
    }
    return map;
  }, [vouchers]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && editLogModal && !e.defaultPrevented) {
        e.preventDefault();
        setEditLogModal(null);
        return;
      }
      if (editLogModal) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (filteredVouchers.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(filteredVouchers.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && filteredVouchers[selectedIdx]) {
        e.preventDefault();
        router.push(`/accounting/vouchers/new?editId=${filteredVouchers[selectedIdx].id}`);
      } else if (e.altKey && e.key.toLowerCase() === "q" && filteredVouchers[selectedIdx]) {
        e.preventDefault();
        openEditLog(filteredVouchers[selectedIdx].id, filteredVouchers[selectedIdx].voucherNumber);
      } else if (e.altKey && e.key === "2" && filteredVouchers[selectedIdx]) {
        e.preventDefault();
        handleDuplicate(filteredVouchers[selectedIdx].id);
      } else if (e.altKey && e.key.toLowerCase() === "x" && filteredVouchers[selectedIdx]) {
        e.preventDefault();
        handleAction(filteredVouchers[selectedIdx].id, "CANCEL");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredVouchers, selectedIdx, router, openEditLog, handleDuplicate, handleAction, editLogModal]);

  const columns: ColumnDef<VoucherRow>[] = [
    {
      accessorKey: "voucherNumber",
      header: "Voucher #",
      cell: ({ row }) => {
        const isSel = filteredVouchers[selectedIdx]?.id === row.original.id;
        return (
          <Link
            href={`/accounting/vouchers/new?editId=${row.original.id}`}
            className={`font-mono text-xs font-semibold hover:underline ${
              isSel ? "text-primary underline" : "text-foreground"
            }`}
          >
            {row.original.voucherNumber}
          </Link>
        );
      },
    },
    {
      accessorKey: "voucherType",
      header: "Type",
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <Badge variant="outline">{humanizeEnum(row.original.voucherType)}</Badge>
          {row.original.entryMode && row.original.entryMode !== "STANDARD" && (
            <Badge variant="warning">{humanizeEnum(row.original.entryMode)}</Badge>
          )}
        </div>
      ),
    },
    {
      accessorKey: "postingDate",
      header: "Date",
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {row.original.postingDate.slice(0, 10)}
        </span>
      ),
    },
    {
      id: "accounts",
      header: "Particulars",
      cell: ({ row }) => (
        <span className="block max-w-[260px] truncate text-foreground">
          {row.original.lines
            .map((l) => `${l.account.code} ${l.account.name}`)
            .slice(0, 2)
            .join(" / ")}
        </span>
      ),
    },
    {
      accessorKey: "currencyCode",
      header: "Curr",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.currencyCode}
        </span>
      ),
    },
    {
      accessorKey: "totalBaseDebit",
      header: "Base Debit",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums">
          {formatCurrency(row.original.totalBaseDebit, organization.baseCurrencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "totalBaseCredit",
      header: "Base Credit",
      meta: { align: "right" },
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums">
          {formatCurrency(row.original.totalBaseCredit, organization.baseCurrencyCode)}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const s = row.original.status;
        const variant =
          s === "POSTED" ? "success" : s === "CANCELLED" ? "destructive" : "warning";
        return (
          <Badge variant={variant} dot>
            {humanizeEnum(s)}
          </Badge>
        );
      },
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Link href={`/accounting/vouchers/new?editId=${row.original.id}`}>
            <Button size="xs" variant="outline" className="h-6 px-2 text-[11px]">
              Alter
            </Button>
          </Link>
          {row.original.status === "DRAFT" && (
            <Button
              size="xs"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => handleAction(row.original.id, "POST")}
            >
              Post
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={() => handleDuplicate(row.original.id)}
            title="Duplicate (Alt+2)"
          >
            Dup
          </Button>
          {row.original.status !== "CANCELLED" && (
            <Button
              size="xs"
              variant="ghost"
              className="h-6 px-2 text-[11px] text-destructive hover:text-destructive"
              onClick={() => handleAction(row.original.id, "CANCEL")}
              title="Cancel (Alt+X)"
            >
              Cancel
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={() => openEditLog(row.original.id, row.original.voucherNumber)}
            title="View Edit Log (Alt+Q)"
          >
            Log
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Day Book & Vouchers"
        description="Chronological double-entry journal register. Use ↑/↓ to highlight, Enter to alter, Alt+2 to duplicate, Alt+X to cancel, and Alt+Q for MCA audit log."
        actions={
          <Link href="/accounting/vouchers/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              New Voucher (F7)
            </Button>
          </Link>
        }
      />

      {statusMsg && (
        <div
          role="status"
          className="rounded-md border border-primary/25 bg-primary/10 px-3.5 py-2 text-xs text-primary dark:text-indigo-300"
        >
          {statusMsg}
        </div>
      )}

      {/* Exposed Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {STATUS_FILTERS.map((st) => {
          const active = statusFilter === st;
          const count = counts[st] ?? 0;
          return (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setSelectedIdx(0);
              }}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{st === "ALL" ? "All Vouchers" : humanizeEnum(st)}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 text-[10px] tabular-nums"
                    : "rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground"
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <DataGrid
        columns={columns}
        data={filteredVouchers}
        loading={loading}
        searchPlaceholder="Filter by voucher #, particulars, type, or date..."
        emptyTitle="No vouchers recorded"
        emptyDescription="Post your first double-entry journal, payment, or receipt voucher."
        emptyAction={
          <Link href="/accounting/vouchers/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              New Voucher
            </Button>
          </Link>
        }
      />

      {editLogModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setEditLogModal(null)}
          role="dialog"
          aria-modal="true"
          aria-label="MCA Edit Log"
        >
          <div
            className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span>MCA Audit Trail — {editLogModal.voucherNumber}</span>
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                  Alt+Q
                </kbd>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setEditLogModal(null)}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="erp-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5 text-xs">
              {editLogModal.logs.length === 0 && (
                <p className="py-6 text-center text-muted-foreground">
                  No edit history recorded yet.
                </p>
              )}
              {editLogModal.logs.map((l) => (
                <div key={l.id} className="space-y-2 rounded-lg border border-border bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge variant="default">
                      {humanizeEnum(l.action)} · v{l.version}
                    </Badge>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {l.actor ? `${l.actor.fullName} (${l.actor.role})` : "System"} ·{" "}
                      {l.createdAt.slice(0, 19).replace("T", " ")}
                    </span>
                  </div>
                  {l.reason && <div className="text-foreground">{l.reason}</div>}
                  <div className="grid gap-2 font-mono text-[10px] text-muted-foreground md:grid-cols-2">
                    <div className="erp-scroll overflow-x-auto rounded border border-border bg-muted/40 p-2">
                      Prev: {JSON.stringify(l.previousJson ?? {})}
                    </div>
                    <div className="erp-scroll overflow-x-auto rounded border border-border bg-muted/40 p-2">
                      Next: {JSON.stringify(l.nextJson ?? {})}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
