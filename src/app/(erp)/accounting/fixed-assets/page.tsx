"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Building2, Calculator, FolderPlus, Layers, Plus, TrendingDown, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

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
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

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

  const [assetDrawerOpen, setAssetDrawerOpen] = useState(false);
  const [catDrawerOpen, setCatDrawerOpen] = useState(false);
  const [disposeDrawerOpen, setDisposeDrawerOpen] = useState(false);
  const [deprModalOpen, setDeprModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [faRes, accRes, ccRes] = await Promise.all([
        fetch("/api/accounting/fixed-assets"),
        fetch("/api/accounting/accounts"),
        fetch("/api/accounting/cost-centres"),
      ]);
      if (faRes.ok) {
        const data = await faRes.json();
        const cats = data.categories ?? [];
        const rows: AssetRow[] = data.assets ?? [];
        setCategories(cats);
        setAssets(rows);
        setCategoryId((prev) => prev || cats[0]?.id || "");
        const activeFirst = rows.find((a) => a.status === "ACTIVE");
        setDisposeAssetId((prev) => prev || activeFirst?.id || "");
      }
      if (accRes.ok) {
        const ad = await accRes.json();
        const accs: Array<{ id: string; code: string; name: string }> = ad.accounts ?? [];
        setAccounts(accs);
        if (accs.length > 0) {
          setAssetAccountId((prev) => prev || accs[0].id);
          setAccumAccountId((prev) => prev || accs[0].id);
          setDeprAccountId((prev) => prev || accs[accs.length - 1].id);
          setBankOrDebtorAccountId((prev) => prev || accs[0].id);
          setGainLossAccountId((prev) => prev || accs[accs.length - 1].id);
        }
      }
      if (ccRes.ok) {
        const cd = await ccRes.json();
        setCostCentres(cd.costCentres ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        setMessage({ type: "error", text: d.error ?? "Failed to create category." });
        return;
      }
      setMessage({ type: "success", text: `Created asset category "${d.category.name}".` });
      setCatName("");
      setCatDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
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
      const d = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: d.error ?? "Failed to register fixed asset." });
        return;
      }
      setAssetCode("");
      setName("");
      setLocation("");
      setSerialTag("");
      setAssetDrawerOpen(false);
      setMessage({ type: "success", text: `Registered fixed asset "${name}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRunDepreciation(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/accounting/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RUN_DEPRECIATION", periodDate }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "Depreciation run failed." });
        return;
      }
      setDeprModalOpen(false);
      setMessage({
        type: "success",
        text: data.postedVoucher
          ? `Posted Depreciation Voucher ${data.postedVoucher.voucherNumber} for ${data.schedulesCreated.length} assets.`
          : "No eligible assets required depreciation for this period.",
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDisposeAsset(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        setMessage({ type: "error", text: d.error ?? "Asset disposal failed." });
        return;
      }
      setDisposeDrawerOpen(false);
      setMessage({
        type: "success",
        text: `Disposed asset via Voucher ${d.voucher.voucherNumber} (Gain/Loss: ${formatCurrency(
          d.disposal.gainOrLoss,
          currencyCode
        )}).`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const kpis = useMemo(() => {
    let grossCost = 0;
    let accumDepr = 0;
    let bookValue = 0;
    let activeCount = 0;
    for (const a of assets) {
      grossCost += Number(a.acquisitionCost) || 0;
      accumDepr += Number(a.accumulatedDepr) || 0;
      bookValue += Number(a.currentBookValue) || 0;
      if (a.status === "ACTIVE") activeCount += 1;
    }
    return { grossCost, accumDepr, bookValue, activeCount };
  }, [assets]);

  const activeAssets = useMemo(() => assets.filter((a) => a.status === "ACTIVE"), [assets]);

  const columns = useMemo<ColumnDef<AssetRow, unknown>[]>(
    () => [
      {
        accessorKey: "assetCode",
        header: "Asset Code",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">{row.original.assetCode}</span>
        ),
      },
      {
        accessorKey: "name",
        header: "Asset Name",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="font-medium text-foreground">{row.original.name}</div>
            {(row.original.location || row.original.serialTag) && (
              <div className="text-[11px] text-muted-foreground">
                {[row.original.location, row.original.serialTag].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
        ),
      },
      {
        id: "category",
        header: "Category",
        accessorFn: (r) => `${r.category.name} ${r.category.method}`,
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            <span>{row.original.category.name}</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {humanizeEnum(row.original.category.method)}
            </Badge>
          </div>
        ),
      },
      {
        accessorKey: "acquisitionDate",
        header: "Acquired",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.acquisitionDate)}
          </span>
        ),
      },
      {
        accessorKey: "acquisitionCost",
        header: "Gross Cost",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.acquisitionCost, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "accumulatedDepr",
        header: "Accum. Depr.",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-muted-foreground">
            {formatCurrency(row.original.accumulatedDepr, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "currentBookValue",
        header: "Net Book Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums text-foreground">
            {formatCurrency(row.original.currentBookValue, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)} dot>
            {humanizeEnum(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.status === "ACTIVE" ? (
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => {
                setDisposeAssetId(row.original.id);
                setDisposeDrawerOpen(true);
              }}
            >
              Dispose
            </Button>
          ) : null,
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fixed Assets & Depreciation"
        description="Manage PPE categories, SLM & WDV depreciation schedules, and gain/loss disposal vouchers."
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {kpis.activeCount} active
          </Badge>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setCatDrawerOpen(true)}>
              <FolderPlus className="h-3.5 w-3.5" />
              New Category
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={activeAssets.length === 0}
              onClick={() => setDisposeDrawerOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Dispose Asset
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDeprModalOpen(true)}>
              <Calculator className="h-3.5 w-3.5" />
              Run Depreciation
            </Button>
            <Button size="sm" onClick={() => setAssetDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Register Asset
            </Button>
          </>
        }
      />

      {message && (
        <div
          role={message.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            message.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {message.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Registered Assets</span>
                <Building2 className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {assets.length}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {kpis.activeCount} active · {categories.length} categories
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gross Acquisition Cost</span>
                <Layers className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis.grossCost, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Historical capitalized cost</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Accumulated Depreciation</span>
                <TrendingDown className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(kpis.accumDepr, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Cumulative depreciation posted</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Net Book Value</span>
                <Building2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(kpis.bookValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Carrying value on Balance Sheet</p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={assets}
        loading={loading}
        searchPlaceholder="Search assets by code, name, category, or serial..."
        emptyTitle="No fixed assets registered"
        emptyDescription="Create an asset category and register property, plant, or equipment."
        emptyAction={
          <Button size="sm" onClick={() => setAssetDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Register Asset
          </Button>
        }
      />

      {/* Register Fixed Asset Drawer */}
      <SlideOver
        open={assetDrawerOpen}
        onClose={() => setAssetDrawerOpen(false)}
        title="Register Fixed Asset"
        description="Capitalize a new asset and assign its depreciation category and cost centre."
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setAssetDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-asset-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Fixed Asset"}
            </Button>
          </>
        }
      >
        <form id="create-asset-form" onSubmit={handleCreateAsset} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Asset Category" htmlFor="fa-cat" required>
              <Select
                id="fa-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({humanizeEnum(c.method)})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Asset Code" htmlFor="fa-code" required>
              <Input
                id="fa-code"
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value)}
                placeholder="e.g. FA-001"
                className="font-mono"
                required
              />
            </Field>
          </div>

          <Field label="Asset Name" htmlFor="fa-name" required>
            <Input
              id="fa-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. CNC Milling Machine #4"
              required
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Acquisition Date" htmlFor="fa-acq-date" required>
              <Input
                id="fa-acq-date"
                type="date"
                value={acquisitionDate}
                onChange={(e) => setAcquisitionDate(e.target.value)}
                required
              />
            </Field>
            <Field label={`Acquisition Cost (${currencyCode})`} htmlFor="fa-cost" required>
              <Input
                id="fa-cost"
                value={acquisitionCost}
                onChange={(e) => setAcquisitionCost(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label={`Salvage Value (${currencyCode})`} htmlFor="fa-salvage">
              <Input
                id="fa-salvage"
                value={salvageValue}
                onChange={(e) => setSalvageValue(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Cost Centre" htmlFor="fa-cc">
              <Select
                id="fa-cc"
                value={costCentreId}
                onChange={(e) => setCostCentreId(e.target.value)}
              >
                <option value="">No Cost Centre</option>
                {costCentres.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} — {cc.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Location" htmlFor="fa-loc">
              <Input
                id="fa-loc"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Plant A — Bay 2"
              />
            </Field>
          </div>

          <Field label="Serial / Asset Tag" htmlFor="fa-serial">
            <Input
              id="fa-serial"
              value={serialTag}
              onChange={(e) => setSerialTag(e.target.value)}
              placeholder="e.g. SN-2026-9941"
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>

      {/* Create Asset Category Drawer */}
      <SlideOver
        open={catDrawerOpen}
        onClose={() => setCatDrawerOpen(false)}
        title="Create Asset Category"
        description="Configure SLM/WDV depreciation rates and map GL Asset, Accum. Depr., and Expense ledgers."
        size="lg"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCatDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-cat-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Category"}
            </Button>
          </>
        }
      >
        <form id="create-cat-form" onSubmit={handleCreateCategory} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Category Name" htmlFor="cat-name" required>
              <Input
                id="cat-name"
                required
                placeholder="e.g. Plant & Machinery"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
            </Field>
            <Field label="Depreciation Method" htmlFor="cat-method" required>
              <Select
                id="cat-method"
                value={catMethod}
                onChange={(e) => setCatMethod(e.target.value as "SLM" | "WDV")}
              >
                <option value="SLM">Straight Line Method (SLM)</option>
                <option value="WDV">Written Down Value (WDV)</option>
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Annual Rate (%)" htmlFor="cat-rate" required>
              <Input
                id="cat-rate"
                value={catRate}
                onChange={(e) => setCatRate(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Useful Life (Months)" htmlFor="cat-months" required>
              <Input
                id="cat-months"
                type="number"
                min={1}
                value={catMonths}
                onChange={(e) => setCatMonths(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>

          <Field label="Asset Ledger Account" htmlFor="cat-acc-asset" required>
            <Select
              id="cat-acc-asset"
              value={assetAccountId}
              onChange={(e) => setAssetAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Accumulated Depreciation Account" htmlFor="cat-acc-accum" required>
            <Select
              id="cat-acc-accum"
              value={accumAccountId}
              onChange={(e) => setAccumAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Depreciation Expense Account" htmlFor="cat-acc-depr" required>
            <Select
              id="cat-acc-depr"
              value={deprAccountId}
              onChange={(e) => setDeprAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </SlideOver>

      {/* Dispose Fixed Asset Drawer */}
      <SlideOver
        open={disposeDrawerOpen}
        onClose={() => setDisposeDrawerOpen(false)}
        title="Dispose Fixed Asset"
        description="Computes Gain or Loss vs current Net Book Value and posts a balanced Journal Voucher."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDisposeDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="dispose-asset-form"
              variant="destructive"
              size="sm"
              disabled={!disposeAssetId || submitting}
            >
              {submitting ? "Disposing..." : "Dispose & Post Voucher"}
            </Button>
          </>
        }
      >
        <form id="dispose-asset-form" onSubmit={handleDisposeAsset} className="space-y-4">
          <Field label="Active Asset" htmlFor="disp-asset" required>
            <Select
              id="disp-asset"
              value={disposeAssetId}
              onChange={(e) => setDisposeAssetId(e.target.value)}
              required
            >
              {activeAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetCode} — {a.name} (NBV {formatCurrency(a.currentBookValue, currencyCode)})
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Disposal Date" htmlFor="disp-date" required>
              <Input
                id="disp-date"
                type="date"
                value={periodDate}
                onChange={(e) => setPeriodDate(e.target.value)}
                required
              />
            </Field>
            <Field label={`Sale Proceeds (${currencyCode})`} htmlFor="disp-proceeds" required>
              <Input
                id="disp-proceeds"
                required
                value={saleProceeds}
                onChange={(e) => setSaleProceeds(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          <Field label="Bank / Receivable Account" htmlFor="disp-bank" required>
            <Select
              id="disp-bank"
              value={bankOrDebtorAccountId}
              onChange={(e) => setBankOrDebtorAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Gain / Loss on Disposal Account" htmlFor="disp-gl" required>
            <Select
              id="disp-gl"
              value={gainLossAccountId}
              onChange={(e) => setGainLossAccountId(e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </SlideOver>

      {/* Run Monthly Depreciation Modal */}
      <Modal
        open={deprModalOpen}
        onClose={() => setDeprModalOpen(false)}
        title="Run Monthly Depreciation"
        description="Calculates depreciation schedules for all active assets and posts a balanced Journal Voucher."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeprModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="run-depr-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Post Depreciation"}
            </Button>
          </>
        }
      >
        <form id="run-depr-form" onSubmit={handleRunDepreciation} className="space-y-4">
          <Field
            label="Depreciation Period Date"
            htmlFor="depr-period-date"
            hint="Journal voucher posting date for this monthly depreciation run."
            required
          >
            <Input
              id="depr-period-date"
              type="date"
              value={periodDate}
              onChange={(e) => setPeriodDate(e.target.value)}
              required
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
