"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";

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
  const [rows, setRows] = useState<CostCentreRow[]>([]);
  const [categoryName, setCategoryName] = useState("Departments");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  async function load() {
    const res = await fetch("/api/accounting/cost-centres");
    if (res.ok) {
      const data = await res.json();
      setRows(data.costCentres ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/accounting/cost-centres", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryName, code, name }),
    });
    if (res.ok) {
      setCode("");
      setName("");
      await load();
    }
  }

  const columns: ColumnDef<CostCentreRow>[] = [
    { accessorKey: "code", header: "Code" },
    { accessorKey: "name", header: "Cost Centre" },
    { accessorKey: "categoryName", header: "Category" },
    { accessorKey: "totalDebit", header: "Total Debit" },
    { accessorKey: "totalCredit", header: "Total Credit" },
    { accessorKey: "netBalance", header: "Net Allocation" },
  ];

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">Cost Centres & Profit/Loss Allocation</h1>
      <Card>
        <CardHeader>
          <CardTitle>Create Cost Centre</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-4">
            <Input
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder="Category"
              required
            />
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code (e.g. CC-RND)"
              required
            />
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Cost Centre Name"
              required
            />
            <Button type="submit">Add Cost Centre</Button>
          </form>
        </CardContent>
      </Card>
      <DataGrid columns={columns} data={rows} />
    </div>
  );
}
