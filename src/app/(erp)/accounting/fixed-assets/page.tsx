"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";

interface AssetRow {
  id: string;
  assetCode: string;
  name: string;
  acquisitionDate: string;
  acquisitionCost: string;
  accumulatedDepr: string;
  currentBookValue: string;
  status: string;
  category: { name: string; method: string };
}

export default function FixedAssetsPage() {
  const [categories, setCategories] = useState<Array<{ id: string; name: string; method: string }>>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);

  const [categoryId, setCategoryId] = useState("");
  const [assetCode, setAssetCode] = useState("");
  const [name, setName] = useState("");
  const [acquisitionDate, setAcquisitionDate] = useState(new Date().toISOString().slice(0, 10));
  const [acquisitionCost, setAcquisitionCost] = useState("120000");
  const [salvageValue, setSalvageValue] = useState("0");
  const [periodDate, setPeriodDate] = useState(new Date().toISOString().slice(0, 10));
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/accounting/fixed-assets");
    if (res.ok) {
      const data = await res.json();
      setCategories(data.categories ?? []);
      setAssets(data.assets ?? []);
      if (!categoryId && data.categories?.[0]) setCategoryId(data.categories[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/accounting/fixed-assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        categoryId,
        assetCode,
        name,
        acquisitionDate,
        acquisitionCost,
        salvageValue,
      }),
    });
    if (res.ok) {
      setAssetCode("");
      setName("");
      await load();
    }
  }

  async function handleRunDepreciation() {
    setMessage(null);
    const res = await fetch("/api/accounting/fixed-assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RUN_DEPRECIATION", periodDate }),
    });
    const data = await res.json();
    if (res.ok) {
      setMessage(
        data.postedVoucher
          ? `Posted Depreciation Voucher ${data.postedVoucher.voucherNumber} for ${data.schedulesCreated.length} assets.`
          : "No eligible assets required depreciation for this period."
      );
      await load();
    }
  }

  const columns: ColumnDef<AssetRow>[] = [
    { accessorKey: "assetCode", header: "Asset Code" },
    { accessorKey: "name", header: "Asset Name" },
    { id: "cat", header: "Category", cell: ({ row }) => `${row.original.category.name} (${row.original.category.method})` },
    { accessorKey: "acquisitionDate", header: "Acquired", cell: ({ row }) => row.original.acquisitionDate.slice(0, 10) },
    { accessorKey: "acquisitionCost", header: "Cost" },
    { accessorKey: "accumulatedDepr", header: "Accum. Depr." },
    { accessorKey: "currentBookValue", header: "Book Value" },
    { accessorKey: "status", header: "Status", cell: ({ row }) => <Badge variant="success">{row.original.status}</Badge> },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Fixed Assets Register & Depreciation Engine</h1>
          <p className="text-xs text-muted-foreground">SLM & WDV depreciation posting balanced DEPRECIATION vouchers</p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="date"
            className="w-40"
            value={periodDate}
            onChange={(e) => setPeriodDate(e.target.value)}
          />
          <Button onClick={handleRunDepreciation}>Run Monthly Depreciation</Button>
        </div>
      </div>

      {message && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800">
          {message}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Register Fixed Asset</CardTitle>
          <CardDescription>Tracks acquisition cost, salvage value, and net book value</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateAsset} className="grid gap-3 md:grid-cols-6">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.method})
                </option>
              ))}
            </Select>
            <Input value={assetCode} onChange={(e) => setAssetCode(e.target.value)} placeholder="FA-001" required />
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Asset Name" required />
            <Input type="date" value={acquisitionDate} onChange={(e) => setAcquisitionDate(e.target.value)} required />
            <Input value={acquisitionCost} onChange={(e) => setAcquisitionCost(e.target.value)} placeholder="Cost" required />
            <Button type="submit">Add Asset</Button>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={assets} />
    </div>
  );
}
