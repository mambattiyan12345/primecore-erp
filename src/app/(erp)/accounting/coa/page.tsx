"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CheckSquare, FolderPlus, Plus } from "lucide-react";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { formatCurrency } from "@/lib/decimal";
import { humanizeEnum } from "@/lib/utils";
import type { ColumnDef } from "@tanstack/react-table";

interface AccountGroup {
  id: string;
  code: string;
  name: string;
  nature: string;
  scheduleIIICode: string | null;
}

interface LedgerAccountRow {
  id: string;
  code: string;
  name: string;
  currencyCode: string;
  openingBalance: string;
  openingSide: string;
  isBankOrCash: boolean;
  isControlAccount: boolean;
  taxCode: string | null;
  group: AccountGroup;
}

const NATURES = ["ALL", "ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] as const;

function natureBadgeVariant(nature: string): "default" | "success" | "warning" | "destructive" | "outline" {
  switch (nature) {
    case "ASSET":
      return "default";
    case "INCOME":
      return "success";
    case "LIABILITY":
      return "warning";
    case "EXPENSE":
      return "destructive";
    default:
      return "outline";
  }
}

export default function CoaPage() {
  const [groups, setGroups] = useState<AccountGroup[]>([]);
  const [accounts, setAccounts] = useState<LedgerAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [natureFilter, setNatureFilter] = useState<(typeof NATURES)[number]>("ALL");

  const [ledgerDrawerOpen, setLedgerDrawerOpen] = useState(false);
  const [groupDrawerOpen, setGroupDrawerOpen] = useState(false);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [openingSide, setOpeningSide] = useState<"DR" | "CR">("DR");
  const [isBankOrCash, setIsBankOrCash] = useState(false);
  const [isControlAccount, setIsControlAccount] = useState(false);
  const [taxCode, setTaxCode] = useState("");

  const [grpCode, setGrpCode] = useState("");
  const [grpName, setGrpName] = useState("");
  const [grpNature, setGrpNature] = useState<"ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE">("EXPENSE");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Bulk Ledger Update state (TallyPrime Multi-Ledger Alter parity)
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkGroupId, setBulkGroupId] = useState("");
  const [bulkCurrency, setBulkCurrency] = useState("");
  const [bulkTaxCode, setBulkTaxCode] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/accounting/accounts");
      if (res.ok) {
        const data = await res.json();
        setGroups(data.groups ?? []);
        setAccounts(data.accounts ?? []);
        setGroupId((prev) => prev || data.groups?.[0]?.id || "");
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          name,
          groupId,
          currencyCode,
          openingBalance,
          openingSide,
          isBankOrCash,
          isControlAccount,
          taxCode: taxCode.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create ledger");
        return;
      }
      setCode("");
      setName("");
      setOpeningBalance("0");
      setTaxCode("");
      setIsBankOrCash(false);
      setIsControlAccount(false);
      setLedgerDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "GROUP", code: grpCode, name: grpName, nature: grpNature }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create group");
        return;
      }
      setGrpCode("");
      setGrpName("");
      setGroupDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleBankFlag(row: LedgerAccountRow) {
    setError(null);
    const res = await fetch("/api/accounting/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: row.id, isBankOrCash: !row.isBankOrCash }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Failed to update ledger classification.");
      return;
    }
    await load();
  }

  const selectedAccountIds = useMemo(
    () => Object.entries(selectedIds).filter(([, v]) => v).map(([k]) => k),
    [selectedIds]
  );

  async function handleBulkUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (selectedAccountIds.length === 0) return;
    const payload: Record<string, unknown> = { accountIds: selectedAccountIds };
    if (bulkGroupId) payload.groupId = bulkGroupId;
    if (bulkCurrency.trim()) payload.currencyCode = bulkCurrency.trim().toUpperCase();
    if (bulkTaxCode.trim()) payload.taxCode = bulkTaxCode.trim();
    if (Object.keys(payload).length <= 1) {
      setError("Select at least one field (Group, Currency, or Tax Code) to apply in bulk.");
      return;
    }
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/accounting/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Bulk ledger update failed.");
        return;
      }
      setNotice(`Bulk updated ${data.updatedCount ?? selectedAccountIds.length} ledger account(s).`);
      setSelectedIds({});
      setBulkGroupId("");
      setBulkCurrency("");
      setBulkTaxCode("");
      await load();
    } finally {
      setBulkBusy(false);
    }
  }

  const filteredAccounts = useMemo(() => {
    if (natureFilter === "ALL") return accounts;
    return accounts.filter((a) => a.group.nature === natureFilter);
  }, [accounts, natureFilter]);

  const countsByNature = useMemo(() => {
    const map: Record<string, number> = { ALL: accounts.length };
    for (const a of accounts) {
      map[a.group.nature] = (map[a.group.nature] ?? 0) + 1;
    }
    return map;
  }, [accounts]);

  const columns: ColumnDef<LedgerAccountRow>[] = [
    {
      id: "select",
      header: () => (
        <input
          type="checkbox"
          aria-label="Select all visible ledgers for bulk update"
          checked={
            filteredAccounts.length > 0 &&
            filteredAccounts.every((a) => Boolean(selectedIds[a.id]))
          }
          onChange={(e) => {
            const checked = e.target.checked;
            const next: Record<string, boolean> = {};
            if (checked) {
              for (const a of filteredAccounts) next[a.id] = true;
            }
            setSelectedIds(next);
          }}
          className="h-3.5 w-3.5 rounded border-input accent-primary"
        />
      ),
      enableSorting: false,
      cell: ({ row }) => (
        <input
          type="checkbox"
          aria-label={`Select ledger ${row.original.code}`}
          checked={Boolean(selectedIds[row.original.id])}
          onChange={(e) =>
            setSelectedIds((prev) => ({
              ...prev,
              [row.original.id]: e.target.checked,
            }))
          }
          className="h-3.5 w-3.5 rounded border-input accent-primary"
        />
      ),
    },
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Ledger Name",
      cell: ({ row }) => (
        <span className="font-medium text-foreground">{row.original.name}</span>
      ),
    },
    {
      id: "group",
      header: "Account Group",
      accessorFn: (row) => row.group.name,
      cell: ({ row }) => (
        <span className="text-muted-foreground">{row.original.group.name}</span>
      ),
    },
    {
      id: "nature",
      header: "Nature",
      accessorFn: (row) => row.group.nature,
      cell: ({ row }) => {
        const nat = row.original.group.nature;
        return (
          <Badge variant={natureBadgeVariant(nat)} dot>
            {humanizeEnum(nat)}
          </Badge>
        );
      },
    },
    {
      id: "scheduleIII",
      header: "Schedule III",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.group.scheduleIIICode ?? "—"}
        </span>
      ),
    },
    {
      accessorKey: "currencyCode",
      header: "Currency",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.currencyCode}
        </span>
      ),
    },
    {
      id: "flags",
      header: "Classification",
      enableSorting: false,
      accessorFn: (row) =>
        [
          row.isBankOrCash ? "Bank / Cash" : "Standard",
          row.isControlAccount ? "Control" : "",
          row.taxCode ?? "",
          humanizeEnum(row.taxCode),
        ]
          .filter(Boolean)
          .join(" "),
      cell: ({ row }) => {
        const taxLabel = humanizeEnum(row.original.taxCode);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={row.original.isBankOrCash ? "default" : "outline"}
              className="h-6 px-2 text-[10px]"
              onClick={() => handleToggleBankFlag(row.original)}
              title="Toggle Bank / Cash ledger classification"
            >
              {row.original.isBankOrCash ? "Bank / Cash" : "Standard"}
            </Button>
            {row.original.isControlAccount && <Badge variant="secondary">Control</Badge>}
            {taxLabel && (
              <Badge variant="outline" title={row.original.taxCode ?? undefined}>
                {taxLabel}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      id: "opening",
      header: "Opening Balance",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.openingBalance),
      cell: ({ row }) => (
        <span className="inline-flex items-center justify-end gap-1.5 font-mono text-xs tabular-nums">
          <span>
            {formatCurrency(row.original.openingBalance, row.original.currencyCode)}
          </span>
          <span className="rounded bg-muted px-1 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {row.original.openingSide}
          </span>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Chart of Accounts"
        description="Multi-currency ledgers and hierarchical account groups mapped to Schedule III financial lines."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {accounts.length} ledgers · {groups.length} groups
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setGroupDrawerOpen(true);
              }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Group
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setLedgerDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Ledger
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {selectedAccountIds.length > 0 && (
        <form
          onSubmit={handleBulkUpdate}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <CheckSquare className="h-4 w-4 text-primary" />
            <span>Bulk Update ({selectedAccountIds.length} selected)</span>
          </div>
          <Field label="Move to Account Group" htmlFor="bulk-grp" className="w-52">
            <Select
              id="bulk-grp"
              value={bulkGroupId}
              onChange={(e) => setBulkGroupId(e.target.value)}
            >
              <option value="">Keep existing group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({humanizeEnum(g.nature)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Currency" htmlFor="bulk-curr" className="w-24">
            <Input
              id="bulk-curr"
              placeholder="e.g. INR"
              value={bulkCurrency}
              onChange={(e) => setBulkCurrency(e.target.value.toUpperCase())}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Tax Code" htmlFor="bulk-tax" className="w-36">
            <Input
              id="bulk-tax"
              placeholder="e.g. GST-18"
              value={bulkTaxCode}
              onChange={(e) => setBulkTaxCode(e.target.value)}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={bulkBusy}>
              {bulkBusy ? "Updating..." : "Apply Bulk Update"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds({})}
            >
              Clear
            </Button>
          </div>
        </form>
      )}

      {/* Exposed Nature Filter Pills with Live Counts */}
      <div className="flex flex-wrap items-center gap-1.5">
        {NATURES.map((nature) => {
          const active = natureFilter === nature;
          const count = countsByNature[nature] ?? 0;
          return (
            <button
              key={nature}
              type="button"
              onClick={() => setNatureFilter(nature)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{nature === "ALL" ? "All Ledgers" : humanizeEnum(nature)}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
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
        data={filteredAccounts}
        loading={loading}
        searchPlaceholder="Search by code, ledger name, group, or Schedule III..."
        emptyTitle="No matching ledger accounts"
        emptyDescription="Try selecting another account nature or create a new ledger."
        emptyAction={
          <Button size="sm" onClick={() => setLedgerDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Ledger
          </Button>
        }
      />

      {/* Progressive Disclosure Drawer: Create Ledger Account */}
      <SlideOver
        open={ledgerDrawerOpen}
        onClose={() => setLedgerDrawerOpen(false)}
        title="Create Ledger Account"
        description="Configure account group, opening balance, currency, and bank/tax classification."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLedgerDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-ledger-form"
              size="sm"
              disabled={submitting || loading || !groupId}
            >
              {submitting ? "Creating..." : "Create Ledger"}
            </Button>
          </>
        }
      >
        <form id="create-ledger-form" onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Ledger Code" htmlFor="coa-code" required>
              <Input
                id="coa-code"
                required
                placeholder="e.g. 1025"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Ledger Name" htmlFor="coa-name" required className="sm:col-span-2">
              <Input
                id="coa-name"
                required
                placeholder="e.g. HDFC Operating Account"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Account Group" htmlFor="coa-group" required>
            <Select
              id="coa-group"
              value={loading ? "" : groupId}
              disabled={loading}
              onChange={(e) => setGroupId(e.target.value)}
            >
              {loading ? (
                <option value="" disabled>
                  Loading groups…
                </option>
              ) : (
                <>
                  {groups.length === 0 && (
                    <option value="" disabled>
                      No account groups available
                    </option>
                  )}
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({humanizeEnum(g.nature)})
                    </option>
                  ))}
                </>
              )}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Currency" htmlFor="coa-currency">
              <Input
                id="coa-currency"
                placeholder="INR"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())}
                className="font-mono uppercase"
              />
            </Field>
            <Field label="Opening Balance" htmlFor="coa-opening">
              <Input
                id="coa-opening"
                placeholder="0.00"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Balance Side" htmlFor="coa-side">
              <Select
                id="coa-side"
                value={openingSide}
                onChange={(e) => setOpeningSide(e.target.value as "DR" | "CR")}
              >
                <option value="DR">Debit (DR)</option>
                <option value="CR">Credit (CR)</option>
              </Select>
            </Field>
          </div>

          <Field
            label="Tax Code"
            htmlFor="coa-tax-code"
            hint="Optional GST / VAT / TDS ledger tag"
          >
            <Input
              id="coa-tax-code"
              placeholder="e.g. GST-18 or TDS-194J"
              value={taxCode}
              onChange={(e) => setTaxCode(e.target.value)}
            />
          </Field>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/25 p-3.5 text-xs">
            <div className="font-medium text-foreground">Ledger Flags</div>
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={isBankOrCash}
                onChange={(e) => setIsBankOrCash(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Bank or Cash Account (eligible for Contra &amp; BRS)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={isControlAccount}
                onChange={(e) => setIsControlAccount(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Control Account (linked to sub-ledger parties)</span>
            </label>
          </div>
        </form>
      </SlideOver>

      {/* Progressive Disclosure Drawer: Create Account Group */}
      <SlideOver
        open={groupDrawerOpen}
        onClose={() => setGroupDrawerOpen(false)}
        title="Create Account Group"
        description="Extend the hierarchical Chart of Accounts structure with a custom group."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setGroupDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-group-form" size="sm" disabled={submitting}>
              {submitting ? "Adding..." : "Add Group"}
            </Button>
          </>
        }
      >
        <form id="create-group-form" onSubmit={handleCreateGroup} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <Field label="Group Code" htmlFor="grp-code" required>
            <Input
              id="grp-code"
              required
              placeholder="e.g. GRP-IND-1"
              value={grpCode}
              onChange={(e) => setGrpCode(e.target.value)}
              className="font-mono"
            />
          </Field>

          <Field label="Group Name" htmlFor="grp-name" required>
            <Input
              id="grp-name"
              required
              placeholder="e.g. Cloud Infrastructure Expenses"
              value={grpName}
              onChange={(e) => setGrpName(e.target.value)}
            />
          </Field>

          <Field label="Account Nature" htmlFor="grp-nature" required>
            <Select
              id="grp-nature"
              value={grpNature}
              onChange={(e) => setGrpNature(e.target.value as typeof grpNature)}
            >
              <option value="ASSET">Asset</option>
              <option value="LIABILITY">Liability</option>
              <option value="EQUITY">Equity</option>
              <option value="INCOME">Income</option>
              <option value="EXPENSE">Expense</option>
            </Select>
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
