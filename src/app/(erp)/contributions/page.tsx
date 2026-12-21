"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { HeartHandshake, Landmark, Plus, Receipt, UserPlus, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  formatDateShort,
  formatPercent,
  humanizeEnum,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface FundRow {
  id: string;
  code: string;
  name: string;
  targetAmount: string;
  collectedTotal: string;
  isRestricted: boolean;
}

interface DonorRow {
  id: string;
  name: string;
  donorType: string;
  panOrTaxId: string | null;
  isForeign: boolean;
}

interface DonationRow {
  id: string;
  receiptNumber: string;
  donationDate: string;
  amount: string;
  currencyCode: string;
  form10bdRef: string | null;
  fund: { name: string };
  donor: { name: string };
}

export default function ContributionsPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [funds, setFunds] = useState<FundRow[]>([]);
  const [donors, setDonors] = useState<DonorRow[]>([]);
  const [donations, setDonations] = useState<DonationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"RECEIPTS" | "FUNDS" | "DONORS">("RECEIPTS");

  const [fundCode, setFundCode] = useState("");
  const [fundName, setFundName] = useState("");
  const [targetAmount, setTargetAmount] = useState("500000");

  const [donorName, setDonorName] = useState("");
  const [donorPan, setDonorPan] = useState("");
  const [donorType, setDonorType] = useState("INDIVIDUAL");

  const [selFundId, setSelFundId] = useState("");
  const [selDonorId, setSelDonorId] = useState("");
  const [donationAmount, setDonationAmount] = useState("25000");

  const [fundDrawerOpen, setFundDrawerOpen] = useState(false);
  const [donorDrawerOpen, setDonorDrawerOpen] = useState(false);
  const [receiptDrawerOpen, setReceiptDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/contributions");
      if (res.ok) {
        const d = await res.json();
        const nextFunds: FundRow[] = d.funds ?? [];
        const nextDonors: DonorRow[] = d.donors ?? [];
        setFunds(nextFunds);
        setDonors(nextDonors);
        setDonations(d.donations ?? []);
        setSelFundId((prev) => prev || nextFunds[0]?.id || "");
        setSelDonorId((prev) => prev || nextDonors[0]?.id || "");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function submitAction(payload: Record<string, unknown>, okText: string) {
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/contributions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        setMessage({ type: "success", text: okText });
        await load();
        return true;
      }
      setMessage({ type: "error", text: d.error ?? "Operation failed." });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  const totalRaised = useMemo(
    () => funds.reduce((sum, f) => sum + (Number(f.collectedTotal) || 0), 0),
    [funds]
  );

  const receiptColumns = useMemo<ColumnDef<DonationRow, unknown>[]>(
    () => [
      {
        accessorKey: "receiptNumber",
        header: "Receipt #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">
            {row.original.receiptNumber}
          </span>
        ),
      },
      {
        accessorKey: "donationDate",
        header: "Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.donationDate)}
          </span>
        ),
      },
      {
        id: "donor",
        header: "Donor / CSR Partner",
        accessorFn: (r) => r.donor.name,
        cell: ({ row }) => <span className="font-medium">{row.original.donor.name}</span>,
      },
      {
        id: "fund",
        header: "Allocated Fund",
        accessorFn: (r) => r.fund.name,
        cell: ({ row }) => <Badge variant="outline">{row.original.fund.name}</Badge>,
      },
      {
        accessorKey: "form10bdRef",
        header: "80G / Form 10BD",
        cell: ({ row }) => (
          <Badge variant="secondary" className="font-mono text-[10px]">
            {row.original.form10bdRef ?? "80G"}
          </Badge>
        ),
      },
      {
        accessorKey: "amount",
        header: "Amount",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatCurrency(row.original.amount, row.original.currencyCode || currencyCode)}
          </span>
        ),
      },
    ],
    [currencyCode]
  );

  const fundColumns = useMemo<ColumnDef<FundRow, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: "Fund Code",
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
      },
      {
        accessorKey: "name",
        header: "Fund Name",
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
      },
      {
        accessorKey: "isRestricted",
        header: "Restriction",
        cell: ({ row }) => (
          <Badge variant={row.original.isRestricted ? "default" : "secondary"}>
            {row.original.isRestricted ? "Restricted" : "Unrestricted"}
          </Badge>
        ),
      },
      {
        accessorKey: "collectedTotal",
        header: "Raised",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.collectedTotal, currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "targetAmount",
        header: "Target",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-muted-foreground">
            {formatCurrency(row.original.targetAmount, currencyCode)}
          </span>
        ),
      },
      {
        id: "progress",
        header: "Progress",
        cell: ({ row }) => {
          const target = Number(row.original.targetAmount) || 0;
          const raised = Number(row.original.collectedTotal) || 0;
          const pctRaw = target > 0 ? (raised / target) * 100 : 0;
          const pct = Math.min(100, Math.max(0, pctRaw));
          return (
            <div className="flex min-w-[120px] items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
              </div>
              <span className="w-11 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                {formatPercent(pctRaw, 0)}
              </span>
            </div>
          );
        },
      },
    ],
    [currencyCode]
  );

  const donorColumns = useMemo<ColumnDef<DonorRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Donor / Foundation",
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
      },
      {
        accessorKey: "donorType",
        header: "Donor Type",
        cell: ({ row }) => (
          <Badge variant="outline">{humanizeEnum(row.original.donorType)}</Badge>
        ),
      },
      {
        accessorKey: "panOrTaxId",
        header: "PAN / 80G / Tax ID",
        cell: ({ row }) => (
          <span className="font-mono text-muted-foreground">{row.original.panOrTaxId ?? "—"}</span>
        ),
      },
      {
        accessorKey: "isForeign",
        header: "FCRA / Origin",
        cell: ({ row }) => (
          <Badge variant={row.original.isForeign ? "warning" : "secondary"}>
            {row.original.isForeign ? "Foreign" : "Domestic"}
          </Badge>
        ),
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contributions, Funds & Form 10BD Receipts"
        description="Manage restricted NGO / Trust / CSR funds, donor registries, and 80G / Form 10BD contribution receipts."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setFundDrawerOpen(true)}>
              <Landmark className="h-3.5 w-3.5" />
              New Fund
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDonorDrawerOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Register Donor
            </Button>
            <Button
              size="sm"
              disabled={funds.length === 0 || donors.length === 0}
              onClick={() => setReceiptDrawerOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Issue Receipt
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
                <span>Total Contributions Raised</span>
                <HeartHandshake className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(totalRaised, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Across all active funds</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Contribution Funds</span>
                <Landmark className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {funds.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Restricted &amp; CSR pools</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Registered Donors</span>
                <Users className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {donors.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Individuals, corporates &amp; trusts</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>10BD / 80G Receipts</span>
                <Receipt className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {donations.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Issued tax-exempt receipts</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "RECEIPTS", label: "Contribution Receipts", count: donations.length },
            { id: "FUNDS", label: "Funds Progress", count: funds.length },
            { id: "DONORS", label: "Donor Directory", count: donors.length },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === t.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{t.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "RECEIPTS" && (
        <DataGrid
          columns={receiptColumns}
          data={donations}
          loading={loading}
          searchPlaceholder="Filter receipts by number, donor, fund, or 10BD ref..."
          emptyTitle="No contribution receipts issued"
          emptyDescription="Create a fund and register a donor, then issue your first Form 10BD / 80G receipt."
          emptyAction={
            funds.length === 0 ? (
              <Button size="sm" onClick={() => setFundDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Create Fund
              </Button>
            ) : donors.length === 0 ? (
              <Button size="sm" onClick={() => setDonorDrawerOpen(true)}>
                <UserPlus className="h-3.5 w-3.5" />
                Register Donor
              </Button>
            ) : (
              <Button size="sm" onClick={() => setReceiptDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Issue Receipt
              </Button>
            )
          }
        />
      )}

      {activeTab === "FUNDS" && (
        <DataGrid
          columns={fundColumns}
          data={funds}
          loading={loading}
          searchPlaceholder="Filter funds by code or name..."
          emptyTitle="No contribution funds yet"
          emptyDescription="Create a restricted or CSR fund with a target fundraising goal."
          emptyAction={
            <Button size="sm" onClick={() => setFundDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Fund
            </Button>
          }
        />
      )}

      {activeTab === "DONORS" && (
        <DataGrid
          columns={donorColumns}
          data={donors}
          loading={loading}
          searchPlaceholder="Filter donors by name, type, or PAN/Tax ID..."
          emptyTitle="No donors registered"
          emptyDescription="Register individual, corporate CSR, or foundation donors."
          emptyAction={
            <Button size="sm" onClick={() => setDonorDrawerOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" />
              Register Donor
            </Button>
          }
        />
      )}

      {/* Create Fund Drawer */}
      <SlideOver
        open={fundDrawerOpen}
        onClose={() => setFundDrawerOpen(false)}
        title="Create Contribution Fund"
        description="Establish a restricted NGO, Trust, or CSR fund with a target collection goal."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setFundDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-fund-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Fund"}
            </Button>
          </>
        }
      >
        <form
          id="create-fund-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await submitAction(
                { kind: "FUND", code: fundCode, name: fundName, targetAmount, isRestricted: true },
                "Contribution fund created."
              )
            ) {
              setFundCode("");
              setFundName("");
              setFundDrawerOpen(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Fund Code" htmlFor="fund-code" required>
            <Input
              id="fund-code"
              required
              placeholder="e.g. EDU-CSR"
              value={fundCode}
              onChange={(e) => setFundCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Fund Name" htmlFor="fund-name" required>
            <Input
              id="fund-name"
              required
              placeholder="e.g. Education & Scholarship Fund"
              value={fundName}
              onChange={(e) => setFundName(e.target.value)}
            />
          </Field>
          <Field label={`Target Amount (${currencyCode})`} htmlFor="fund-target" required>
            <Input
              id="fund-target"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
        </form>
      </SlideOver>

      {/* Register Donor Drawer */}
      <SlideOver
        open={donorDrawerOpen}
        onClose={() => setDonorDrawerOpen(false)}
        title="Register Donor / CSR Partner"
        description="Capture donor entity classification and tax ID for Form 10BD & 80G compliance."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setDonorDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-donor-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Donor"}
            </Button>
          </>
        }
      >
        <form
          id="create-donor-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await submitAction(
                { kind: "DONOR", name: donorName, panOrTaxId: donorPan, donorType },
                "Donor registered."
              )
            ) {
              setDonorName("");
              setDonorPan("");
              setDonorDrawerOpen(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Donor / Foundation Name" htmlFor="donor-name" required>
            <Input
              id="donor-name"
              required
              placeholder="e.g. Horizon Foundation"
              value={donorName}
              onChange={(e) => setDonorName(e.target.value)}
            />
          </Field>
          <Field label="PAN / 80G / EIN" htmlFor="donor-pan">
            <Input
              id="donor-pan"
              placeholder="e.g. AABCH1234F"
              value={donorPan}
              onChange={(e) => setDonorPan(e.target.value)}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Donor Classification" htmlFor="donor-type" required>
            <Select
              id="donor-type"
              value={donorType}
              onChange={(e) => setDonorType(e.target.value)}
            >
              <option value="INDIVIDUAL">Individual</option>
              <option value="CORPORATE">Corporate (CSR)</option>
              <option value="FOUNDATION">Foundation</option>
            </Select>
          </Field>
        </form>
      </SlideOver>

      {/* Issue Receipt Drawer */}
      <SlideOver
        open={receiptDrawerOpen}
        onClose={() => setReceiptDrawerOpen(false)}
        title="Record Contribution Receipt"
        description="Auto-generates an 80G / Form 10BD tracking reference and updates fund collection totals."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReceiptDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="issue-receipt-form"
              size="sm"
              disabled={!selFundId || !selDonorId || submitting}
            >
              {submitting ? "Issuing..." : "Issue Receipt"}
            </Button>
          </>
        }
      >
        <form
          id="issue-receipt-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await submitAction(
                {
                  kind: "DONATION",
                  fundId: selFundId,
                  donorId: selDonorId,
                  donationDate: new Date().toISOString().slice(0, 10),
                  amount: donationAmount,
                },
                "Donation receipt recorded."
              )
            ) {
              setReceiptDrawerOpen(false);
            }
          }}
          className="space-y-4"
        >
          <Field label="Destination Fund" htmlFor="don-fund" required>
            <Select
              id="don-fund"
              value={selFundId}
              onChange={(e) => setSelFundId(e.target.value)}
              required
            >
              {funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.code} — {f.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Donor" htmlFor="don-donor" required>
            <Select
              id="don-donor"
              value={selDonorId}
              onChange={(e) => setSelDonorId(e.target.value)}
              required
            >
              {donors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Contribution Amount (${currencyCode})`} htmlFor="don-amt" required>
            <Input
              id="don-amt"
              required
              value={donationAmount}
              onChange={(e) => setDonationAmount(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
