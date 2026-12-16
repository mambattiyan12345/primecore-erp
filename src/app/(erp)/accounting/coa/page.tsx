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
    await load();
  }

  const columns: ColumnDef<LedgerAccountRow>[] = [
    { accessorKey: "code", header: "Code" },
    { accessorKey: "name", header: "Ledger Name" },
    {
      id: "group",
      header: "Account Group",
      cell: ({ row }) => row.original.group.name,
    },
    {
      id: "nature",
      header: "Nature",
      cell: ({ row }) => <Badge variant="outline">{row.original.group.nature}</Badge>,
    },
    {
      id: "scheduleIII",
      header: "Schedule III",
      cell: ({ row }) => row.original.group.scheduleIIICode ?? "—",
    },
    { accessorKey: "currencyCode", header: "Currency" },
    {
      id: "opening",
      header: "Opening Balance",
      cell: ({ row }) =>
        `${Number(row.original.openingBalance).toFixed(2)} ${row.original.openingSide}`,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Chart of Accounts (Schedule III &amp; Hierarchical Groups)</h1>
        <p className="text-xs text-muted-foreground">
          Multi-currency ledgers mapped to Schedule III reporting lines
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create Ledger Account</CardTitle>
          <CardDescription>Creates a new ledger with an immutable MCA EditLog entry</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6">
            <Input
              required
              placeholder="Code (e.g. 1025)"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Input
              required
              placeholder="Ledger Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="md:col-span-2"
            />
            <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.nature})
                </option>
              ))}
            </Select>
            <div className="flex gap-1">
              <Select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
              </Select>
              <Input
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                placeholder="Open Bal"
              />
              <Select
                value={openingSide}
                onChange={(e) => setOpeningSide(e.target.value as "DR" | "CR")}
              >
                <option value="DR">DR</option>
                <option value="CR">CR</option>
              </Select>
            </div>
            <Button type="submit">Add Ledger</Button>
          </form>
          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={accounts} searchPlaceholder="Search ledgers by code or name..." />
    </div>
  );
}
