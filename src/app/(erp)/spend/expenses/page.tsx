"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CreditCard, FolderPlus, Plane, Plus, Receipt, Wallet } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface ExpenseCategory {
  id: string;
  code: string;
  name: string;
  policyLimit: string | null;
}

interface ExpenseClaimRow {
  id: string;
  claimNumber: string;
  claimDate: string;
  totalAmount: string;
  status: string;
  claimant: { fullName: string };
  voucher: { voucherNumber: string } | null;
}

interface CardRow {
  id: string;
  cardLabel: string;
  last4: string;
  holderName: string;
  monthlyLimit: string;
  transactions: Array<{
    id: string;
    txnDate: string;
    merchant: string;
    amount: string;
    isReconciled: boolean;
  }>;
}

interface TripRow {
  id: string;
  tripNumber: string;
  employeeName: string;
  destination: string;
  estimatedBudget: string;
  status: string;
}

export default function SpendExpensesPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [claims, setClaims] = useState<ExpenseClaimRow[]>([]);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"CLAIMS" | "CARDS" | "TRIPS" | "CATEGORIES">("CLAIMS");

  const [categoryId, setCategoryId] = useState("");
  const [merchant, setMerchant] = useState("IndiGo Airlines");
  const [amount, setAmount] = useState("4500");
  const [notes, setNotes] = useState("Client site travel");

  const [catCode, setCatCode] = useState("");
  const [catName, setCatName] = useState("");
  const [catLimit, setCatLimit] = useState("10000");

  const [cardLabel, setCardLabel] = useState("Corp Visa");
  const [last4, setLast4] = useState("4422");
  const [holderName, setHolderName] = useState("Travel Desk");
  const [cardLimit, setCardLimit] = useState("200000");
  const [txnCardId, setTxnCardId] = useState("");
  const [txnMerchant, setTxnMerchant] = useState("AWS Cloud");
  const [txnAmt, setTxnAmt] = useState("8500");

  const [tripEmp, setTripEmp] = useState("Aarav Mehta");
  const [tripDest, setTripDest] = useState("Bengaluru");
  const [tripBudget, setTripBudget] = useState("25000");

  const [claimDrawerOpen, setClaimDrawerOpen] = useState(false);
  const [catDrawerOpen, setCatDrawerOpen] = useState(false);
  const [tripDrawerOpen, setTripDrawerOpen] = useState(false);
  const [cardDrawerOpen, setCardDrawerOpen] = useState(false);
  const [cardDrawerMode, setCardDrawerMode] = useState<"CARD" | "TXN">("CARD");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [eRes, aRes] = await Promise.all([
        fetch("/api/spend/expenses"),
        fetch("/api/accounting/accounts"),
      ]);
      if (eRes.ok) {
        const ed = await eRes.json();
        const cats: ExpenseCategory[] = ed.categories ?? [];
        const cardList: CardRow[] = ed.cards ?? [];
        setCategories(cats);
        setClaims(ed.claims ?? []);
        setCards(cardList);
        setTrips(ed.trips ?? []);
        setCategoryId((prev) => prev || cats[0]?.id || "");
        setTxnCardId((prev) => prev || cardList[0]?.id || "");
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAccounts(ad.accounts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSubmitClaim(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const bankAcc = accounts.find((a) => a.code === "1010")?.id ?? accounts[0]?.id;
      const res = await fetch("/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CLAIM",
          claimDate: today,
          currencyCode,
          settlementAccountId: bankAcc,
          notes,
          lines: [{ categoryId, expenseDate: today, merchant, amount }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to submit claim." });
        return;
      }
      setClaimDrawerOpen(false);
      setFeedback({ type: "success", text: "Expense claim submitted and payment voucher posted." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const expAcc =
        accounts.find((a) => a.code.startsWith("6") || a.code.startsWith("5"))?.id ?? accounts[0]?.id;
      const res = await fetch("/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CATEGORY",
          code: catCode,
          name: catName,
          accountId: expAcc,
          policyLimit: catLimit,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create category." });
        return;
      }
      setCatCode("");
      setCatName("");
      setCatDrawerOpen(false);
      setFeedback({ type: "success", text: `Created expense category "${catName}".` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddCard(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CARD",
          cardLabel,
          last4,
          holderName,
          monthlyLimit: cardLimit,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to add corporate card." });
        return;
      }
      setCardDrawerOpen(false);
      setFeedback({ type: "success", text: `Added corporate card ${cardLabel} (••${last4}).` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddCardTxn(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CARD_TXN",
          cardId: txnCardId,
          txnDate: new Date().toISOString().slice(0, 10),
          merchant: txnMerchant,
          amount: txnAmt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to log card transaction." });
        return;
      }
      setCardDrawerOpen(false);
      setFeedback({ type: "success", text: `Logged card charge at ${txnMerchant}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddTrip(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await fetch("/api/spend/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TRIP",
          employeeName: tripEmp,
          destination: tripDest,
          startDate: today,
          endDate: today,
          estimatedBudget: tripBudget,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to log travel trip." });
        return;
      }
      setTripDrawerOpen(false);
      setFeedback({ type: "success", text: `Logged travel trip to ${tripDest} for ${tripEmp}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalClaimed = useMemo(
    () => claims.reduce((sum, c) => sum + (Number(c.totalAmount) || 0), 0),
    [claims]
  );

  const claimColumns = useMemo<ColumnDef<ExpenseClaimRow, unknown>[]>(
    () => [
      {
        accessorKey: "claimNumber",
        header: "Claim #",
        cell: ({ row }) => (
          <span className="font-mono font-medium text-foreground">{row.original.claimNumber}</span>
        ),
      },
      {
        accessorKey: "claimDate",
        header: "Date",
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-muted-foreground">
            {formatDateShort(row.original.claimDate)}
          </span>
        ),
      },
      {
        id: "claimant",
        header: "Claimant",
        accessorFn: (r) => r.claimant.fullName,
        cell: ({ row }) => <span className="font-medium">{row.original.claimant.fullName}</span>,
      },
      {
        id: "voucher",
        header: "Payment Voucher",
        accessorFn: (r) => r.voucher?.voucherNumber ?? "",
        cell: ({ row }) => (
          <span className="font-mono text-muted-foreground">
            {row.original.voucher?.voucherNumber ?? "—"}
          </span>
        ),
      },
      {
        accessorKey: "totalAmount",
        header: "Amount",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono font-semibold tabular-nums">
            {formatCurrency(row.original.totalAmount, currencyCode)}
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
    ],
    [currencyCode]
  );

  const tripColumns = useMemo<ColumnDef<TripRow, unknown>[]>(
    () => [
      {
        accessorKey: "tripNumber",
        header: "Trip #",
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.tripNumber}</span>,
      },
      {
        accessorKey: "employeeName",
        header: "Employee",
        cell: ({ row }) => <span className="font-medium">{row.original.employeeName}</span>,
      },
      {
        accessorKey: "destination",
        header: "Destination",
      },
      {
        accessorKey: "estimatedBudget",
        header: "Estimated Budget",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {formatCurrency(row.original.estimatedBudget, currencyCode)}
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
    ],
    [currencyCode]
  );

  const categoryColumns = useMemo<ColumnDef<ExpenseCategory, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: "Code",
        cell: ({ row }) => <span className="font-mono font-medium">{row.original.code}</span>,
      },
      {
        accessorKey: "name",
        header: "Category Name",
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      {
        accessorKey: "policyLimit",
        header: "Policy Cap",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {row.original.policyLimit
              ? formatCurrency(row.original.policyLimit, currencyCode)
              : "No cap"}
          </span>
        ),
      },
    ],
    [currencyCode]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spend, Travel & Corporate Cards"
        description="Enforce per-category policy limits, post expense payment vouchers, and track business trips & corporate card feeds."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setCatDrawerOpen(true)}>
              <FolderPlus className="h-3.5 w-3.5" />
              Category
            </Button>
            <Button variant="outline" size="sm" onClick={() => setTripDrawerOpen(true)}>
              <Plane className="h-3.5 w-3.5" />
              Log Trip
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCardDrawerMode("CARD");
                setCardDrawerOpen(true);
              }}
            >
              <CreditCard className="h-3.5 w-3.5" />
              Cards &amp; Feed
            </Button>
            <Button size="sm" onClick={() => setClaimDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Submit Claim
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Expense Claims</span>
                <Wallet className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(totalClaimed, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                Across {claims.length} submitted claims
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Corporate Cards</span>
                <CreditCard className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {cards.length}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {cards.reduce((s, c) => s + c.transactions.length, 0)} card feed entries
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Business Trips</span>
                <Plane className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {trips.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active travel itineraries</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Policy Categories</span>
                <Receipt className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {categories.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">With automated spend caps</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "CLAIMS", label: "Expense Claims", count: claims.length },
            { id: "CARDS", label: "Corporate Cards", count: cards.length },
            { id: "TRIPS", label: "Travel Trips", count: trips.length },
            { id: "CATEGORIES", label: "Policy Categories", count: categories.length },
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

      {activeTab === "CLAIMS" && (
        <DataGrid
          columns={claimColumns}
          data={claims}
          loading={loading}
          searchPlaceholder="Filter claims by number, claimant, voucher, or status..."
          emptyTitle="No expense claims submitted"
          emptyDescription="Submit an employee expense claim to check policy caps and post a payment voucher."
          emptyAction={
            <Button size="sm" onClick={() => setClaimDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Submit Claim
            </Button>
          }
        />
      )}

      {activeTab === "CARDS" && (
        <div className="space-y-4">
          {cards.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <div className="text-sm font-medium text-foreground">No corporate cards registered</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Issue corporate cards to track monthly spend limits and merchant feeds.
                </p>
                <Button
                  size="sm"
                  className="mt-4"
                  onClick={() => {
                    setCardDrawerMode("CARD");
                    setCardDrawerOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Corporate Card
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {cards.map((c) => (
                <Card key={c.id}>
                  <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                    <div>
                      <CardTitle>
                        {c.cardLabel}{" "}
                        <span className="font-mono text-muted-foreground">••{c.last4}</span>
                      </CardTitle>
                      <CardDescription>Holder: {c.holderName}</CardDescription>
                    </div>
                    <Badge variant="outline" className="font-mono tabular-nums">
                      Limit {formatCurrency(c.monthlyLimit, currencyCode)}
                    </Badge>
                  </CardHeader>
                  <CardContent>
                    {c.transactions.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No card transactions logged.</p>
                    ) : (
                      <div className="erp-scroll overflow-x-auto rounded-md border border-border">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                            <tr>
                              <th className="px-3 py-1.5">Date</th>
                              <th className="px-3 py-1.5">Merchant</th>
                              <th className="px-3 py-1.5 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/70">
                            {c.transactions.map((t) => (
                              <tr key={t.id}>
                                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-muted-foreground">
                                  {formatDateShort(t.txnDate)}
                                </td>
                                <td className="px-3 py-1.5 font-medium">{t.merchant}</td>
                                <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono tabular-nums">
                                  {formatCurrency(t.amount, currencyCode)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === "TRIPS" && (
        <DataGrid
          columns={tripColumns}
          data={trips}
          loading={loading}
          searchPlaceholder="Filter trips by number, employee, or destination..."
          emptyTitle="No travel trips logged"
          emptyDescription="Log employee business travel itineraries and estimated budgets."
          emptyAction={
            <Button size="sm" onClick={() => setTripDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Log Travel Trip
            </Button>
          }
        />
      )}

      {activeTab === "CATEGORIES" && (
        <DataGrid
          columns={categoryColumns}
          data={categories}
          loading={loading}
          searchPlaceholder="Filter expense categories..."
          emptyTitle="No expense categories configured"
          emptyDescription="Create expense categories mapped to GL expense accounts with policy caps."
          emptyAction={
            <Button size="sm" onClick={() => setCatDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Category
            </Button>
          }
        />
      )}

      {/* Submit Expense Claim Drawer */}
      <SlideOver
        open={claimDrawerOpen}
        onClose={() => setClaimDrawerOpen(false)}
        title="Submit Expense Claim"
        description="Validates category spend policy caps and posts a balanced PAYMENT voucher."
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setClaimDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="submit-claim-form" size="sm" disabled={submitting}>
              {submitting ? "Posting..." : "Submit & Post Claim"}
            </Button>
          </>
        }
      >
        <form id="submit-claim-form" onSubmit={handleSubmitClaim} className="space-y-4">
          <Field label="Expense Category" htmlFor="claim-cat" required>
            <Select
              id="claim-cat"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}{" "}
                  {c.policyLimit ? `(Cap ${formatCurrency(c.policyLimit, currencyCode)})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Merchant / Vendor" htmlFor="claim-merchant" required>
              <Input
                id="claim-merchant"
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
                placeholder="e.g. IndiGo Airlines"
                required
              />
            </Field>
            <Field label={`Amount (${currencyCode})`} htmlFor="claim-amt" required>
              <Input
                id="claim-amt"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
          <Field label="Business Purpose / Notes" htmlFor="claim-notes">
            <Input
              id="claim-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Client site visit"
            />
          </Field>
        </form>
      </SlideOver>

      {/* Create Expense Category Drawer */}
      <SlideOver
        open={catDrawerOpen}
        onClose={() => setCatDrawerOpen(false)}
        title="Create Expense Category"
        description="Configure an expense category and maximum per-claim policy cap."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCatDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-exp-cat-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Category"}
            </Button>
          </>
        }
      >
        <form id="create-exp-cat-form" onSubmit={handleCreateCategory} className="space-y-4">
          <Field label="Category Code" htmlFor="exp-cat-code" required>
            <Input
              id="exp-cat-code"
              required
              placeholder="e.g. TRV"
              value={catCode}
              onChange={(e) => setCatCode(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Category Name" htmlFor="exp-cat-name" required>
            <Input
              id="exp-cat-name"
              required
              placeholder="e.g. Air Travel & Lodging"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
            />
          </Field>
          <Field label={`Policy Limit (${currencyCode})`} htmlFor="exp-cat-limit">
            <Input
              id="exp-cat-limit"
              value={catLimit}
              onChange={(e) => setCatLimit(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
        </form>
      </SlideOver>

      {/* Log Travel Trip Drawer */}
      <SlideOver
        open={tripDrawerOpen}
        onClose={() => setTripDrawerOpen(false)}
        title="Log Business Travel Trip"
        description="Register an employee itinerary and pre-approved travel budget."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setTripDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="log-trip-form" size="sm" disabled={submitting}>
              {submitting ? "Logging..." : "Log Trip"}
            </Button>
          </>
        }
      >
        <form id="log-trip-form" onSubmit={handleAddTrip} className="space-y-4">
          <Field label="Employee Name" htmlFor="trip-emp" required>
            <Input
              id="trip-emp"
              required
              value={tripEmp}
              onChange={(e) => setTripEmp(e.target.value)}
            />
          </Field>
          <Field label="Destination" htmlFor="trip-dest" required>
            <Input
              id="trip-dest"
              required
              value={tripDest}
              onChange={(e) => setTripDest(e.target.value)}
            />
          </Field>
          <Field label={`Estimated Budget (${currencyCode})`} htmlFor="trip-budget" required>
            <Input
              id="trip-budget"
              required
              value={tripBudget}
              onChange={(e) => setTripBudget(e.target.value)}
              className="text-right font-mono tabular-nums"
            />
          </Field>
        </form>
      </SlideOver>

      {/* Corporate Cards & Feed Drawer */}
      <SlideOver
        open={cardDrawerOpen}
        onClose={() => setCardDrawerOpen(false)}
        title="Corporate Cards & Transaction Feed"
        description="Register a corporate card or record a merchant transaction."
        size="sm"
      >
        <div className="space-y-5">
          <div className="flex gap-1.5 border-b border-border pb-3">
            {(
              [
                { id: "CARD", label: "Add Corporate Card" },
                { id: "TXN", label: "Log Card Transaction" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setCardDrawerMode(m.id)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                  cardDrawerMode === m.id
                    ? "bg-primary/10 text-primary dark:bg-primary/15 dark:text-indigo-300"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                {m.label}
              </button>
            ))}
          </div>

          {cardDrawerMode === "CARD" ? (
            <form onSubmit={handleAddCard} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Card Label" htmlFor="card-label" required>
                  <Input
                    id="card-label"
                    value={cardLabel}
                    onChange={(e) => setCardLabel(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Last 4 Digits" htmlFor="card-last4" required>
                  <Input
                    id="card-last4"
                    value={last4}
                    onChange={(e) => setLast4(e.target.value)}
                    maxLength={4}
                    className="font-mono"
                    required
                  />
                </Field>
              </div>
              <Field label="Cardholder Name" htmlFor="card-holder" required>
                <Input
                  id="card-holder"
                  value={holderName}
                  onChange={(e) => setHolderName(e.target.value)}
                  required
                />
              </Field>
              <Field label={`Monthly Limit (${currencyCode})`} htmlFor="card-limit" required>
                <Input
                  id="card-limit"
                  value={cardLimit}
                  onChange={(e) => setCardLimit(e.target.value)}
                  className="text-right font-mono tabular-nums"
                  required
                />
              </Field>
              <Button type="submit" size="sm" className="w-full" disabled={submitting}>
                {submitting ? "Adding..." : "Add Corporate Card"}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleAddCardTxn} className="space-y-4">
              <Field label="Corporate Card" htmlFor="txn-card" required>
                <Select
                  id="txn-card"
                  value={txnCardId}
                  onChange={(e) => setTxnCardId(e.target.value)}
                  required
                >
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.cardLabel} (••{c.last4})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Merchant" htmlFor="txn-merchant" required>
                <Input
                  id="txn-merchant"
                  value={txnMerchant}
                  onChange={(e) => setTxnMerchant(e.target.value)}
                  required
                />
              </Field>
              <Field label={`Amount (${currencyCode})`} htmlFor="txn-amt" required>
                <Input
                  id="txn-amt"
                  value={txnAmt}
                  onChange={(e) => setTxnAmt(e.target.value)}
                  className="text-right font-mono tabular-nums"
                  required
                />
              </Field>
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={cards.length === 0 || submitting}
              >
                {submitting ? "Logging..." : "Log Card Transaction"}
              </Button>
            </form>
          )}
        </div>
      </SlideOver>
    </div>
  );
}
