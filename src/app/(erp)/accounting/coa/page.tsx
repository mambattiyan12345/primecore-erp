"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";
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

export default function CoaPage() {
  const [groups, setGroups] = useState<AccountGroup[]>([]);
  const [accounts, setAccounts] = useState<LedgerAccountRow[]>([]);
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

  async function load() {
    const res = await fetch("/api/accounting/accounts");
    if (res.ok) {
      const data = await res.json();
      setGroups(data.groups);
      setAccounts(data.accounts);
      if (!groupId && data.groups[0]) {
        setGroupId(data.groups[0].id);
      }
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
        taxCode: taxCode || null,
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
    await load();
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
    await load();
  }

  async function handleToggleBankFlag(row: LedgerAccountRow) {
    await fetch("/api/accounting/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: row.id, isBankOrCash: !row.isBankOrCash }),
    });
    await load();
  }

  const columns: ColumnDef<LedgerAccountRow>[] = [
    { accessorKey: "code", header: "Code" },
    { accessorKey: "name", header: "Ledger Name" },
    { id: "group", header: "Account Group", cell: ({ row }) => row.original.group.name },
    {
      id: "nature",
      header: "Nature",
      cell: ({ row }) => <Badge variant="outline">{row.original.group.nature}</Badge>,
    },
    { id: "scheduleIII", header: "Schedule III", cell: ({ row }) => row.original.group.scheduleIIICode ?? "—" },
    { accessorKey: "currencyCode", header: "Curr" },
    {
      id: "flags",
      header: "Bank / Tax",
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={row.original.isBankOrCash ? "default" : "outline"}
            className="h-6 px-2 text-[10px]"
            onClick={() => handleToggleBankFlag(row.original)}
          >
            {row.original.isBankOrCash ? "Bank/Cash" : "Regular"}
          </Button>
          {row.original.taxCode && <Badge variant="outline">{row.original.taxCode}</Badge>}
        </div>
      ),
    },
    {
      id: "opening",
      header: "Opening Balance",
      cell: ({ row }) => `${Number(row.original.openingBalance).toFixed(2)} ${row.original.openingSide}`,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Chart of Accounts (Schedule III &amp; Hierarchical Groups)</h1>
        <p className="text-xs text-muted-foreground">
          Multi-currency ledgers &amp; custom Account Groups mapped to Schedule III lines
        </p>
      </div>

      {error && (
        <div className="rounded border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Create Ledger Account</CardTitle>
            <CardDescription>Full flags: Bank/Cash, Control Account, Opening Balance &amp; Tax Code</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-4 text-xs">
              <Input required placeholder="Code (e.g. 1025)" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Ledger Name" value={name} onChange={(e) => setName(e.target.value)} className="md:col-span-2" />
              <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.nature})
                  </option>
                ))}
              </Select>
              <Input placeholder="Currency (INR/USD)" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} />
              <Input placeholder="Opening Balance" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} />
              <Select value={openingSide} onChange={(e) => setOpeningSide(e.target.value as "DR" | "CR")}>
                <option value="DR">DR</option>
                <option value="CR">CR</option>
              </Select>
              <Input placeholder="Tax Code (opt)" value={taxCode} onChange={(e) => setTaxCode(e.target.value)} />
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={isBankOrCash} onChange={(e) => setIsBankOrCash(e.target.checked)} />
                Is Bank/Cash Ledger
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={isControlAccount} onChange={(e) => setIsControlAccount(e.target.checked)} />
                Control Account
              </label>
              <Button type="submit" className="md:col-span-2">Create Ledger</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Create Account Group</CardTitle>
            <CardDescription>Extend the 28 hierarchical Tally groups</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateGroup} className="space-y-2 text-xs">
              <Input required placeholder="Group Code (e.g. GRP-IND-1)" value={grpCode} onChange={(e) => setGrpCode(e.target.value)} />
              <Input required placeholder="Group Name" value={grpName} onChange={(e) => setGrpName(e.target.value)} />
              <Select value={grpNature} onChange={(e) => setGrpNature(e.target.value as typeof grpNature)}>
                <option value="ASSET">ASSET</option>
                <option value="LIABILITY">LIABILITY</option>
                <option value="EQUITY">EQUITY</option>
                <option value="INCOME">INCOME</option>
                <option value="EXPENSE">EXPENSE</option>
              </Select>
              <Button type="submit" className="w-full" variant="outline">Add Group</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <DataGrid columns={columns} data={accounts} searchPlaceholder="Search accounts..." />
    </div>
  );
}
