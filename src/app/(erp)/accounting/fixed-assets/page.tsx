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
  salvageValue: string;
  accumulatedDepr: string;
  currentBookValue: string;
  location: string | null;
  serialTag: string | null;
  status: string;
  category: { name: string; method: string };
}

export default function FixedAssetsPage() {
  const [categories, setCategories] = useState<Array<{ id: string; name: string; method: string }>>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [costCentres, setCostCentres] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [categoryId, setCategoryId] = useState("");
  const [assetCode, setAssetCode] = useState("");
  const [name, setName] = useState("");
  const [acquisitionDate, setAcquisitionDate] = useState(new Date().toISOString().slice(0, 10));
  const [acquisitionCost, setAcquisitionCost] = useState("120000");
  const [salvageValue, setSalvageValue] = useState("0");
  const [costCentreId, setCostCentreId] = useState("");
  const [location, setLocation] = useState("");
  const [serialTag, setSerialTag] = useState("");
  const [periodDate, setPeriodDate] = useState(new Date().toISOString().slice(0, 10));

  const [catName, setCatName] = useState("");
  const [catMethod, setCatMethod] = useState<"SLM" | "WDV">("SLM");
  const [catRate, setCatRate] = useState("15");
  const [catMonths, setCatMonths] = useState("60");
  const [assetAccountId, setAssetAccountId] = useState("");
  const [accumAccountId, setAccumAccountId] = useState("");
  const [deprAccountId, setDeprAccountId] = useState("");

  const [disposeAssetId, setDisposeAssetId] = useState("");
  const [saleProceeds, setSaleProceeds] = useState("45000");
  const [bankOrDebtorAccountId, setBankOrDebtorAccountId] = useState("");
  const [gainLossAccountId, setGainLossAccountId] = useState("");

  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const [faRes, accRes, ccRes] = await Promise.all([
        fetch("/api/accounting/fixed-assets"),
        fetch("/api/accounting/accounts"),
        fetch("/api/accounting/cost-centres"),
      ]);
      if (faRes.ok) {
        const data = await faRes.json();
        setCategories(data.categories ?? []);
        setAssets(data.assets ?? []);
        if (!categoryId && data.categories?.[0]) setCategoryId(data.categories[0].id);
        const activeFirst = (data.assets ?? []).find((a: AssetRow) => a.status === "ACTIVE");
        if (!disposeAssetId && activeFirst) setDisposeAssetId(activeFirst.id);
      }
      if (accRes.ok) {
        const ad = await accRes.json();
        const accs = ad.accounts ?? [];
        setAccounts(accs);
        if (accs.length > 0) {
          if (!assetAccountId) setAssetAccountId(accs[0].id);
          if (!accumAccountId) setAccumAccountId(accs[0].id);
          if (!deprAccountId) setDeprAccountId(accs[accs.length - 1].id);
          if (!bankOrDebtorAccountId) setBankOrDebtorAccountId(accs[0].id);
          if (!gainLossAccountId) setGainLossAccountId(accs[accs.length - 1].id);
        }
      }
      if (ccRes.ok) {
        const cd = await ccRes.json();
        setCostCentres(cd.costCentres ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/accounting/fixed-assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_CATEGORY",
        name: catName,
        method: catMethod,
        ratePercent: catRate,
        usefulLifeMonths: Number(catMonths),
        assetAccountId,
        accumDeprAccountId: accumAccountId,
        deprExpenseAccountId: deprAccountId,
      }),
    });
    const d = await res.json();
    setMessage(res.ok ? `Created category ${d.category.name}` : d.error ?? "Failed");
    if (res.ok) {
      setCatName("");
      await load();
    }
  }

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
        costCentreId: costCentreId || null,
        location: location || null,
        serialTag: serialTag || null,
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

  async function handleDisposeAsset(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    const res = await fetch("/api/accounting/fixed-assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "DISPOSE",
        assetId: disposeAssetId,
        disposalDate: periodDate,
        saleProceeds,
        bankOrDebtorAccountId,
        gainLossAccountId,
      }),
    });
    const d = await res.json();
    setMessage(
      res.ok
        ? `Disposed asset via Voucher ${d.voucher.voucherNumber} (Gain/Loss: ${d.disposal.gainOrLoss})`
        : d.error ?? "Disposal failed"
    );
    await load();
  }

  const columns: ColumnDef<AssetRow>[] = [
    { accessorKey: "assetCode", header: "Code" },
    { accessorKey: "name", header: "Asset Name" },
    { id: "cat", header: "Category", cell: ({ row }) => `${row.original.category.name} (${row.original.category.method})` },
    { accessorKey: "acquisitionCost", header: "Cost" },
    { accessorKey: "salvageValue", header: "Salvage" },
    { accessorKey: "accumulatedDepr", header: "Accum. Depr." },
    { accessorKey: "currentBookValue", header: "Book Value" },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge variant={row.original.status === "ACTIVE" ? "success" : "destructive"}>
          {row.original.status}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Fixed Assets, Depreciation &amp; Disposal</h1>
          <p className="text-xs text-muted-foreground">SLM &amp; WDV depreciation + Gain/Loss disposal vouchers</p>
        </div>
        <div className="flex items-center gap-2">
          <Input type="date" className="w-40" value={periodDate} onChange={(e) => setPeriodDate(e.target.value)} />
          <Button onClick={handleRunDepreciation}>Run Monthly Depreciation</Button>
        </div>
      </div>

      {message && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
          {message}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Create Asset Category</CardTitle>
            <CardDescription>Map Asset, Accumulated Depreciation &amp; Depreciation Expense Ledgers</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateCategory} className="grid gap-2 md:grid-cols-3 text-xs">
              <Input required placeholder="Category Name" value={catName} onChange={(e) => setCatName(e.target.value)} />
              <Select value={catMethod} onChange={(e) => setCatMethod(e.target.value as "SLM" | "WDV")}>
                <option value="SLM">SLM</option>
                <option value="WDV">WDV</option>
              </Select>
              <Input placeholder="Rate %" value={catRate} onChange={(e) => setCatRate(e.target.value)} />
              <Select value={assetAccountId} onChange={(e) => setAssetAccountId(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>Asset: {a.code} {a.name}</option>)}
              </Select>
              <Select value={accumAccountId} onChange={(e) => setAccumAccountId(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>Accum: {a.code} {a.name}</option>)}
              </Select>
              <Select value={deprAccountId} onChange={(e) => setDeprAccountId(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>Depr Exp: {a.code} {a.name}</option>)}
              </Select>
              <Input placeholder="Life (months)" value={catMonths} onChange={(e) => setCatMonths(e.target.value)} />
              <Button type="submit" className="md:col-span-2" variant="outline">Add Category</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Dispose Fixed Asset</CardTitle>
            <CardDescription>Computes Gain/Loss vs Book Value and posts balanced Journal Voucher</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleDisposeAsset} className="grid gap-2 md:grid-cols-2 text-xs">
              <Select value={disposeAssetId} onChange={(e) => setDisposeAssetId(e.target.value)}>
                {assets.filter((a) => a.status === "ACTIVE").map((a) => (
                  <option key={a.id} value={a.id}>{a.assetCode} — {a.name} (BV {a.currentBookValue})</option>
                ))}
              </Select>
              <Input required placeholder="Sale Proceeds" value={saleProceeds} onChange={(e) => setSaleProceeds(e.target.value)} />
              <Select value={bankOrDebtorAccountId} onChange={(e) => setBankOrDebtorAccountId(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>Proceeds To: {a.code} {a.name}</option>)}
              </Select>
              <Select value={gainLossAccountId} onChange={(e) => setGainLossAccountId(e.target.value)}>
                {accounts.map((a) => <option key={a.id} value={a.id}>Gain/Loss: {a.code} {a.name}</option>)}
              </Select>
              <Button type="submit" variant="destructive" className="md:col-span-2" disabled={!disposeAssetId}>
                Dispose Asset &amp; Post Voucher
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Register Fixed Asset</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateAsset} className="grid gap-3 md:grid-cols-4 text-xs">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.method})</option>)}
            </Select>
            <Input value={assetCode} onChange={(e) => setAssetCode(e.target.value)} placeholder="FA-001" required />
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Asset Name" required />
            <Input type="date" value={acquisitionDate} onChange={(e) => setAcquisitionDate(e.target.value)} required />
            <Input value={acquisitionCost} onChange={(e) => setAcquisitionCost(e.target.value)} placeholder="Cost" required />
            <Input value={salvageValue} onChange={(e) => setSalvageValue(e.target.value)} placeholder="Salvage Value" />
            <Select value={costCentreId} onChange={(e) => setCostCentreId(e.target.value)}>
              <option value="">No Cost Centre</option>
              {costCentres.map((cc) => <option key={cc.id} value={cc.id}>{cc.code} — {cc.name}</option>)}
            </Select>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location / Serial Tag" />
            <Input value={serialTag} onChange={(e) => setSerialTag(e.target.value)} placeholder="Serial Tag" />
            <Button type="submit" className="md:col-span-3">Add Fixed Asset</Button>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={assets} loading={loading} />
    </div>
  );
}
