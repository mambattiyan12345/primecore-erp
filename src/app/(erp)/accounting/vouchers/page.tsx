"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { DataGrid } from "@/components/shared/DataGrid";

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

export default function VouchersPage() {
  const router = useRouter();
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [editLogModal, setEditLogModal] = useState<{ voucherNumber: string; logs: EditLogRow[] } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/accounting/vouchers");
    const d = await r.json();
    setVouchers(d.vouchers ?? []);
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

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (vouchers.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(vouchers.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && vouchers[selectedIdx]) {
        e.preventDefault();
        router.push(`/accounting/vouchers/new?editId=${vouchers[selectedIdx].id}`);
      } else if (e.altKey && e.key.toLowerCase() === "q" && vouchers[selectedIdx]) {
        e.preventDefault();
        openEditLog(vouchers[selectedIdx].id, vouchers[selectedIdx].voucherNumber);
      } else if (e.altKey && e.key === "2" && vouchers[selectedIdx]) {
        e.preventDefault();
        handleDuplicate(vouchers[selectedIdx].id);
      } else if (e.altKey && e.key.toLowerCase() === "x" && vouchers[selectedIdx]) {
        e.preventDefault();
        handleAction(vouchers[selectedIdx].id, "CANCEL");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [vouchers, selectedIdx, router, openEditLog, handleDuplicate, handleAction]);

  const columns: ColumnDef<VoucherRow>[] = [
    {
      accessorKey: "voucherNumber",
      header: "Voucher #",
      cell: ({ row }) => {
        const isSel = vouchers[selectedIdx]?.id === row.original.id;
        return (
          <Link
            href={`/accounting/vouchers/new?editId=${row.original.id}`}
            className={`font-semibold hover:underline ${isSel ? "text-primary underline" : ""}`}
          >
            {row.original.voucherNumber}
          </Link>
        );
      },
    },
    {
      accessorKey: "voucherType",
      header: "Type / Mode",
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Badge variant="outline">{row.original.voucherType}</Badge>
          {row.original.entryMode && row.original.entryMode !== "STANDARD" && (
            <Badge variant="warning">{row.original.entryMode}</Badge>
          )}
        </div>
      ),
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
          s === "POSTED" ? "success" : s === "CANCELLED" ? "destructive" : "warning";
        return <Badge variant={variant}>{s}</Badge>;
      },
    },
    {
      id: "actions",
      header: "Actions",
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          <Link href={`/accounting/vouchers/new?editId=${row.original.id}`}>
            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]">
              Alter
            </Button>
          </Link>
          {row.original.status === "DRAFT" && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => handleAction(row.original.id, "POST")}
            >
              Post
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px]"
            onClick={() => handleDuplicate(row.original.id)}
            title="Duplicate (Alt+2)"
          >
            Dup
          </Button>
          {row.original.status !== "CANCELLED" && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px] text-destructive"
              onClick={() => handleAction(row.original.id, "CANCEL")}
              title="Cancel (Alt+X)"
            >
              Cancel
            </Button>
          )}
          <Button
            size="sm"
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Day Book & Accounting Vouchers</h1>
          <p className="text-xs text-muted-foreground">
            Keys: Up/Down select • Enter Alter • Alt+2 Duplicate • Alt+X Cancel • Alt+Q Edit Log
          </p>
        </div>
        <Link href="/accounting/vouchers/new">
          <Button size="sm">+ New Voucher (F7)</Button>
        </Link>
      </div>

      {statusMsg && (
        <div className="rounded border bg-muted/40 px-3 py-1.5 text-xs">{statusMsg}</div>
      )}

      <DataGrid columns={columns} data={vouchers} searchPlaceholder="Filter Day Book..." />

      {editLogModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setEditLogModal(null)}
        >
          <div
            className="w-full max-w-xl rounded-lg border bg-card p-4 shadow-xl space-y-3 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <span className="font-semibold uppercase text-primary">
                Alt+Q — MCA Edit Log for {editLogModal.voucherNumber}
              </span>
              <button type="button" onClick={() => setEditLogModal(null)}>
                Close
              </button>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {editLogModal.logs.length === 0 && (
                <p className="text-muted-foreground">No edit history recorded yet.</p>
              )}
              {editLogModal.logs.map((l) => (
                <div key={l.id} className="rounded border p-2.5 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>[{l.action}] v{l.version}</span>
                    <span className="text-muted-foreground">
                      {l.actor ? `${l.actor.fullName} (${l.actor.role})` : "System"} •{" "}
                      {l.createdAt.slice(0, 19).replace("T", " ")}
                    </span>
                  </div>
                  {l.reason && <div>{l.reason}</div>}
                  <div className="grid gap-2 md:grid-cols-2 font-mono text-[10px] text-muted-foreground">
                    <div className="rounded bg-muted/40 p-1.5 overflow-x-auto">
                      Prev: {JSON.stringify(l.previousJson ?? {})}
                    </div>
                    <div className="rounded bg-muted/40 p-1.5 overflow-x-auto">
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
