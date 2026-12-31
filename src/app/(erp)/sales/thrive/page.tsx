"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Award,
  Coins,
  Gift,
  Plus,
  Settings2,
  Sparkles,
  UserPlus,
} from "lucide-react";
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
  formatDateTimeShort,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface LoyaltyProgramRow {
  id: string;
  name: string;
  earnRatePerCurrency: string;
  redemptionValuePerPoint: string;
  isActive: boolean;
  tiersConfig: {
    expiryDays: number;
    referralBonusPoints: number;
    tiers: Array<{ name: string; minLifetimePoints: number; earnMultiplier: string; perk?: string }>;
  };
  liabilityAccount?: { code: string; name: string } | null;
  _count: { accounts: number };
}

interface LoyaltyAccountRow {
  id: string;
  pointsBalance: number;
  lifetimePoints: number;
  tierName: string;
  referralCode: string;
  party: { id: string; code: string; name: string; email: string | null };
  program: { id: string; name: string; redemptionValuePerPoint: string };
}

interface LoyaltyEntryRow {
  id: string;
  entryType: string;
  pointsDelta: number;
  monetaryValue: string;
  sourceType: string | null;
  notes: string | null;
  createdAt: string;
  account: {
    referralCode: string;
    party: { code: string; name: string };
  };
  voucher?: { voucherNumber: string } | null;
}

interface CustomerOption {
  id: string;
  code: string;
  name: string;
}

export default function SalesThriveLoyaltyPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [programs, setPrograms] = useState<LoyaltyProgramRow[]>([]);
  const [accounts, setAccounts] = useState<LoyaltyAccountRow[]>([]);
  const [entries, setEntries] = useState<LoyaltyEntryRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [summary, setSummary] = useState({
    totalOutstandingPoints: 0,
    totalLiabilityValue: "0.00",
    totalRedeemedValue: "0.00",
    totalBreakageRecognized: "0.00",
  });
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"MEMBERS" | "LEDGER" | "PROGRAMS">("MEMBERS");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Program Drawer
  const [programDrawerOpen, setProgramDrawerOpen] = useState(false);
  const [progName, setProgName] = useState("PrimeCore VIP Rewards");
  const [earnRate, setEarnRate] = useState("2");
  const [redeemVal, setRedeemVal] = useState("1");
  const [expiryDays, setExpiryDays] = useState("365");
  const [referralBonus, setReferralBonus] = useState("100");

  // Enroll Drawer
  const [enrollDrawerOpen, setEnrollDrawerOpen] = useState(false);
  const [selProgramId, setSelProgramId] = useState("");
  const [selPartyId, setSelPartyId] = useState("");
  const [referredByCode, setReferredByCode] = useState("");

  // Post Entry Drawer
  const [entryAccount, setEntryAccount] = useState<LoyaltyAccountRow | null>(null);
  const [entryType, setEntryType] = useState<"EARN" | "REDEEM" | "EXPIRE_BREAKAGE">("EARN");
  const [entryPoints, setEntryPoints] = useState("100");
  const [entryNotes, setEntryNotes] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/loyalty");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Thrive Loyalty data." });
        return;
      }
      const nextProgs: LoyaltyProgramRow[] = data.programs ?? [];
      setPrograms(nextProgs);
      setAccounts(data.accounts ?? []);
      setEntries(data.entries ?? []);
      setCustomers(data.customers ?? []);
      if (data.summary) setSummary(data.summary);
      setSelProgramId((prev) => prev || nextProgs[0]?.id || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSaveProgram(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/loyalty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "PROGRAM",
          name: progName,
          earnRatePerCurrency: earnRate,
          redemptionValuePerPoint: redeemVal,
          expiryDays: Number(expiryDays) || 365,
          referralBonusPoints: Number(referralBonus) || 0,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to save loyalty program." });
        return;
      }
      setProgramDrawerOpen(false);
      setFeedback({
        type: "success",
        text: `Saved Thrive Loyalty program "${data.program.name}" linked to GL 2230.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/loyalty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "ENROLL",
          programId: selProgramId,
          partyId: selPartyId,
          referredByCode: referredByCode.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to enroll customer." });
        return;
      }
      setEnrollDrawerOpen(false);
      setReferredByCode("");
      setFeedback({
        type: "success",
        text: `Enrolled member (${data.account.referralCode})${data.referralAwarded ? ` + awarded ${data.referralAwarded.bonusPoints} referral pts` : ""}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePostPoints(e: React.FormEvent) {
    e.preventDefault();
    if (!entryAccount) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/loyalty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "POINTS_ENTRY",
          accountId: entryAccount.id,
          entryType,
          points: Number(entryPoints),
          notes: entryNotes.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to post loyalty points entry." });
        return;
      }
      setEntryAccount(null);
      setEntryNotes("");
      setFeedback({
        type: "success",
        text: `Posted ${humanizeEnum(entryType)} (${formatCurrency(data.monetaryValue, currencyCode)})${data.voucher ? ` · Voucher ${data.voucher.voucherNumber}` : ""}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const memberColumns = useMemo<ColumnDef<LoyaltyAccountRow, unknown>[]>(
    () => [
      {
        id: "customer",
        header: "Member",
        accessorFn: (r) => `${r.party.code} ${r.party.name}`,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.party.name}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {row.original.party.code} · {row.original.program.name}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "tierName",
        header: "VIP Tier",
        cell: ({ row }) => (
          <Badge variant={row.original.tierName === "PLATINUM" || row.original.tierName === "GOLD" ? "success" : "outline"}>
            {humanizeEnum(row.original.tierName)}
          </Badge>
        ),
      },
      {
        accessorKey: "referralCode",
        header: "Referral Code",
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.referralCode}</span>,
      },
      {
        accessorKey: "pointsBalance",
        header: "Available Pts",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatQuantity(row.original.pointsBalance, 0)}
          </span>
        ),
      },
      {
        accessorKey: "lifetimePoints",
        header: "Lifetime Pts",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-muted-foreground">
            {formatQuantity(row.original.lifetimePoints, 0)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setEntryAccount(row.original);
              setEntryType("EARN");
              setEntryPoints("100");
            }}
          >
            <Coins className="h-3 w-3" />
            Post GL Points
          </Button>
        ),
      },
    ],
    []
  );

  const ledgerColumns = useMemo<ColumnDef<LoyaltyEntryRow, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: "Timestamp",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateTimeShort(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "member",
        header: "Customer",
        accessorFn: (r) => r.account.party.name,
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.account.party.name}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {row.original.account.referralCode}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "entryType",
        header: "Entry Type",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.entryType === "EARN" ? "ACTIVE" : row.original.entryType === "REDEEM" ? "POSTED" : "WARNING")} dot>
            {humanizeEnum(row.original.entryType)}
          </Badge>
        ),
      },
      {
        accessorKey: "pointsDelta",
        header: "Points",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span
            className={cn(
              "font-mono font-semibold tabular-nums",
              row.original.pointsDelta > 0
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-amber-700 dark:text-amber-400"
            )}
          >
            {row.original.pointsDelta > 0 ? `+${row.original.pointsDelta}` : row.original.pointsDelta}
          </span>
        ),
      },
      {
        accessorKey: "monetaryValue",
        header: "GL Value",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.monetaryValue, currencyCode)}
          </span>
        ),
      },
      {
        id: "voucher",
        header: "Journal Voucher",
        cell: ({ row }) =>
          row.original.voucher ? (
            <Badge variant="secondary" className="font-mono text-[10px]">
              {row.original.voucher.voucherNumber}
            </Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Thrive — Loyalty, Referrals & GL Liability Engine"
        description="Ind AS 115 deferred loyalty liability (GL 2230), CGST Sec 15(3) redemptions (GL 4000), breakage income (GL 4210), and live POS sync."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setProgramDrawerOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" />
              Configure Program
            </Button>
            <Button
              size="sm"
              disabled={programs.length === 0}
              onClick={() => setEnrollDrawerOpen(true)}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Enroll Member
            </Button>
          </>
        }
      />

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-xs",
            feedback.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
          )}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Deferred Liability (GL 2230)</span>
                <Coins className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(summary.totalLiabilityValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {formatQuantity(summary.totalOutstandingPoints, 0)} unredeemed pts
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Enrolled Members</span>
                <Award className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {accounts.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {programs.length} active loyalty program(s)
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Redeemed Value (GL 4000)</span>
                <Gift className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(summary.totalRedeemedValue, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Released to revenue on redemption
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Breakage Income (GL 4210)</span>
                <Sparkles className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(summary.totalBreakageRecognized, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Expired points recognized to P&amp;L
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "MEMBERS", label: "Member Accounts", count: accounts.length },
            { id: "LEDGER", label: "Points & GL Vouchers", count: entries.length },
            { id: "PROGRAMS", label: "Programs & VIP Tiers", count: programs.length },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {activeTab === "MEMBERS" && (
        <DataGrid
          columns={memberColumns}
          data={accounts}
          loading={loading}
          searchPlaceholder="Filter members by customer, tier, or referral code..."
          emptyTitle="No loyalty members enrolled"
          emptyDescription="Configure a Thrive Loyalty program and enroll customers to begin tracking points and GL 2230 deferred liability."
          emptyAction={
            programs.length === 0 ? (
              <Button size="sm" onClick={() => setProgramDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Create Program
              </Button>
            ) : (
              <Button size="sm" onClick={() => setEnrollDrawerOpen(true)}>
                <UserPlus className="h-3.5 w-3.5" />
                Enroll Member
              </Button>
            )
          }
        />
      )}

      {activeTab === "LEDGER" && (
        <DataGrid
          columns={ledgerColumns}
          data={entries}
          loading={loading}
          searchPlaceholder="Filter loyalty ledger entries by member, type, or voucher..."
          emptyTitle="No loyalty transactions posted"
          emptyDescription="Earn, redeem, or expire points to automatically post balanced double-entry journal vouchers."
        />
      )}

      {activeTab === "PROGRAMS" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {programs.map((prog) => (
            <Card key={prog.id}>
              <CardContent className="space-y-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-foreground">{prog.name}</div>
                    <div className="text-xs text-muted-foreground">
                      GL Liability: {prog.liabilityAccount?.code ?? "2230"} —{" "}
                      {prog.liabilityAccount?.name ?? "Customer Loyalty Points Liability"}
                    </div>
                  </div>
                  <Badge variant={prog.isActive ? "success" : "secondary"} dot>
                    {prog.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs sm:grid-cols-3">
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Earn Rate</div>
                    <div className="font-mono font-semibold tabular-nums">
                      {prog.earnRatePerCurrency} pts / 100
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Point Value</div>
                    <div className="font-mono font-semibold tabular-nums">
                      {formatCurrency(prog.redemptionValuePerPoint, currencyCode)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">Referral Bonus</div>
                    <div className="font-mono font-semibold tabular-nums">
                      +{prog.tiersConfig.referralBonusPoints} pts
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {prog.tiersConfig.tiers.map((tier) => (
                    <Badge key={tier.name} variant="outline" className="font-mono text-[10px]">
                      {humanizeEnum(tier.name)} ({tier.minLifetimePoints}+ pts · {tier.earnMultiplier}x)
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Program Config SlideOver */}
      <SlideOver
        open={programDrawerOpen}
        onClose={() => setProgramDrawerOpen(false)}
        title="Configure Thrive Loyalty Program"
        description="Maps points liability automatically to GL 2230 and breakage income to GL 4210."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setProgramDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="loyalty-prog-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Program"}
            </Button>
          </>
        }
      >
        <form id="loyalty-prog-form" onSubmit={handleSaveProgram} className="space-y-4">
          <Field label="Program Name" htmlFor="lp-name" required>
            <Input
              id="lp-name"
              required
              value={progName}
              onChange={(e) => setProgName(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Earn Rate (pts per 100 spend)" htmlFor="lp-earn" required>
              <Input
                id="lp-earn"
                required
                value={earnRate}
                onChange={(e) => setEarnRate(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label={`Value / Point (${currencyCode})`} htmlFor="lp-val" required>
              <Input
                id="lp-val"
                required
                value={redeemVal}
                onChange={(e) => setRedeemVal(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Point Expiry (Days)" htmlFor="lp-exp">
              <Input
                id="lp-exp"
                type="number"
                min={0}
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Referral Bonus (Pts)" htmlFor="lp-ref">
              <Input
                id="lp-ref"
                type="number"
                min={0}
                value={referralBonus}
                onChange={(e) => setReferralBonus(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      {/* Enroll Member SlideOver */}
      <SlideOver
        open={enrollDrawerOpen}
        onClose={() => setEnrollDrawerOpen(false)}
        title="Enroll Customer in Thrive Loyalty"
        description="Generates a unique referral code and awards optional referrer bonus points."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setEnrollDrawerOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="loyalty-enroll-form"
              size="sm"
              disabled={submitting || !selProgramId || !selPartyId}
            >
              {submitting ? "Enrolling..." : "Enroll Customer"}
            </Button>
          </>
        }
      >
        <form id="loyalty-enroll-form" onSubmit={handleEnroll} className="space-y-4">
          <Field label="Loyalty Program" htmlFor="le-prog" required>
            <Select
              id="le-prog"
              value={selProgramId}
              onChange={(e) => setSelProgramId(e.target.value)}
              required
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Customer Party" htmlFor="le-party" required>
            <Select
              id="le-party"
              value={selPartyId}
              onChange={(e) => setSelPartyId(e.target.value)}
              required
            >
              <option value="">Select customer...</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Referred By Code (Optional)"
            htmlFor="le-ref"
            hint="If valid, automatically posts referral bonus journal to the referring customer"
          >
            <Input
              id="le-ref"
              placeholder="e.g. THRIVE-A1B2C3D4"
              value={referredByCode}
              onChange={(e) => setReferredByCode(e.target.value)}
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>

      {/* Post Points Entry SlideOver */}
      <SlideOver
        open={Boolean(entryAccount)}
        onClose={() => setEntryAccount(null)}
        title="Post Loyalty Points & GL Voucher"
        description={
          entryAccount
            ? `${entryAccount.party.name} · Current Balance: ${entryAccount.pointsBalance} pts`
            : ""
        }
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setEntryAccount(null)}>
              Cancel
            </Button>
            <Button type="submit" form="loyalty-entry-form" size="sm" disabled={submitting}>
              {submitting ? "Posting GL..." : "Post Entry"}
            </Button>
          </>
        }
      >
        <form id="loyalty-entry-form" onSubmit={handlePostPoints} className="space-y-4">
          <Field label="Accounting Entry Type" htmlFor="lpe-type" required>
            <Select
              id="lpe-type"
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as typeof entryType)}
            >
              <option value="EARN">Earn Points (Dr 4000 Revenue / Cr 2230 Liability)</option>
              <option value="REDEEM">Redeem Points (Dr 2230 Liability / Cr 4000 Revenue)</option>
              <option value="EXPIRE_BREAKAGE">
                Expire Breakage (Dr 2230 Liability / Cr 4210 Breakage Income)
              </option>
            </Select>
          </Field>
          <Field label="Points" htmlFor="lpe-pts" required>
            <Input
              id="lpe-pts"
              type="number"
              min={1}
              required
              value={entryPoints}
              onChange={(e) => setEntryPoints(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
          <Field label="Narration / Notes" htmlFor="lpe-notes">
            <Input
              id="lpe-notes"
              placeholder="Campaign reward, invoice redemption, or annual expiry batch"
              value={entryNotes}
              onChange={(e) => setEntryNotes(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
