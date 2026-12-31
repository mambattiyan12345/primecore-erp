"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  QrCode,
  Receipt,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface PaymentPageRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  pageType: string;
  amount: string;
  currencyCode: string;
  allowCustomAmount: boolean;
  taxRatePct: string;
  isActive: boolean;
  txnCount: number;
  totalCollected: string;
  brandingJson?: { upiVpa?: string | null; upiUri?: string | null } | null;
  salesInvoice?: { id: string; invoiceNumber: string; balanceDue: string } | null;
  subscriptionPlan?: { id: string; code: string; name: string; price: string } | null;
  fund?: { id: string; code: string; name: string } | null;
}

export default function FinanceCheckoutPage() {
  const { organization } = useErp();
  const currencyCode = organization.baseCurrencyCode;

  const [pages, setPages] = useState<PaymentPageRow[]>([]);
  const [openInvoices, setOpenInvoices] = useState<
    Array<{ id: string; invoiceNumber: string; balanceDue: string; customer: { name: string } }>
  >([]);
  const [plans, setPlans] = useState<Array<{ id: string; code: string; name: string; price: string }>>([]);
  const [funds, setFunds] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingPage, setEditingPage] = useState<PaymentPageRow | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Create form state
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [pageType, setPageType] = useState<"ONE_TIME" | "RECURRING" | "INVOICE_SETTLEMENT" | "DONATION">("ONE_TIME");
  const [amount, setAmount] = useState("2500");
  const [allowCustomAmount, setAllowCustomAmount] = useState(false);
  const [taxRatePct, setTaxRatePct] = useState("18");
  const [salesInvoiceId, setSalesInvoiceId] = useState("");
  const [subscriptionPlanId, setSubscriptionPlanId] = useState("");
  const [fundId, setFundId] = useState("");
  const [upiVpa, setUpiVpa] = useState("");
  const [isRetainerAdvance, setIsRetainerAdvance] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/checkout");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load payment pages." });
        return;
      }
      setPages(data.pages ?? []);
      setOpenInvoices(data.openInvoices ?? []);
      setPlans(data.plans ?? []);
      setFunds(data.funds ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreateDrawer() {
    setEditingPage(null);
    setTitle("");
    setSlug("");
    setDescription("");
    setPageType("ONE_TIME");
    setAmount("2500");
    setAllowCustomAmount(false);
    setTaxRatePct("18");
    setSalesInvoiceId("");
    setSubscriptionPlanId("");
    setFundId("");
    setUpiVpa("");
    setIsRetainerAdvance(false);
    setDrawerOpen(true);
  }

  function openEditDrawer(p: PaymentPageRow) {
    setEditingPage(p);
    setTitle(p.title);
    setSlug(p.slug);
    setDescription(p.description ?? "");
    setPageType(p.pageType as typeof pageType);
    setAmount(new Decimal(p.amount || "0").toDecimalPlaces(2).toFixed(2));
    setAllowCustomAmount(p.allowCustomAmount);
    setTaxRatePct(new Decimal(p.taxRatePct || "0").toDecimalPlaces(2).toFixed(2));
    setUpiVpa(p.brandingJson?.upiVpa ?? "");
    setDrawerOpen(true);
  }

  async function handleSavePage(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const isEdit = Boolean(editingPage);
      const res = await fetch("/api/suites/checkout", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isEdit
            ? {
                id: editingPage!.id,
                title,
                description: description.trim() || null,
                amount,
                allowCustomAmount,
                taxRatePct:
                  pageType === "DONATION" || pageType === "INVOICE_SETTLEMENT" ? "0" : taxRatePct,
                upiVpa: upiVpa.trim() || null,
                isRetainerAdvance,
              }
            : {
                title,
                slug: slug.trim() || undefined,
                description: description.trim() || null,
                pageType,
                amount,
                currencyCode,
                allowCustomAmount,
                taxRatePct:
                  pageType === "DONATION" || pageType === "INVOICE_SETTLEMENT" ? "0" : taxRatePct,
                salesInvoiceId: pageType === "INVOICE_SETTLEMENT" ? salesInvoiceId || null : null,
                subscriptionPlanId: pageType === "RECURRING" ? subscriptionPlanId || null : null,
                fundId: pageType === "DONATION" ? fundId || null : null,
                upiVpa: upiVpa.trim() || null,
                isRetainerAdvance,
              }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: data.error ?? `Failed to ${isEdit ? "update" : "create"} payment page.`,
        });
        return;
      }
      setDrawerOpen(false);
      setEditingPage(null);
      setTitle("");
      setSlug("");
      setDescription("");
      setFeedback({
        type: "success",
        text: isEdit
          ? `Updated payment page /p/pay/${data.page.slug}`
          : `Published hosted checkout link ${data.publicUrl}`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const handleDeletePage = useCallback(
    async (page: PaymentPageRow) => {
      setFeedback(null);
      const res = await fetch(`/api/suites/checkout?id=${encodeURIComponent(page.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to delete payment page." });
        return;
      }
      setFeedback({ type: "success", text: `Deleted payment page /p/pay/${page.slug}.` });
      await load();
    },
    [load]
  );

  const handleToggleActive = useCallback(
    async (page: PaymentPageRow) => {
      const res = await fetch("/api/suites/checkout", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: page.id, isActive: !page.isActive }),
      });
      if (res.ok) {
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: d.error ?? "Failed to toggle payment page." });
      }
    },
    [load]
  );

  function copyPublicLink(pageSlug: string) {
    const url = `${window.location.origin}/p/pay/${pageSlug}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedSlug(pageSlug);
    setTimeout(() => setCopiedSlug(null), 1800);
  }

  const totals = useMemo(() => {
    const activeCount = pages.filter((p) => p.isActive).length;
    const totalTxns = pages.reduce((acc, p) => acc + p.txnCount, 0);
    const totalCollected = pages
      .reduce((acc, p) => {
        try {
          return acc.plus(new Decimal(p.totalCollected || "0"));
        } catch {
          return acc;
        }
      }, new Decimal(0))
      .toDecimalPlaces(2)
      .toFixed(2);
    return { activeCount, totalTxns, totalCollected };
  }, [pages]);

  const columns = useMemo<ColumnDef<PaymentPageRow, unknown>[]>(
    () => [
      {
        accessorKey: "title",
        header: "Payment Page",
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-foreground">{row.original.title}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
              /p/pay/{row.original.slug}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "pageType",
        header: "Type & Link",
        cell: ({ row }) => (
          <div className="space-y-0.5">
            <Badge variant="outline">{humanizeEnum(row.original.pageType)}</Badge>
            <div className="text-[11px] text-muted-foreground">
              {row.original.salesInvoice
                ? `Invoice ${row.original.salesInvoice.invoiceNumber}`
                : row.original.subscriptionPlan
                ? `Plan ${row.original.subscriptionPlan.name}`
                : row.original.fund
                ? `Fund ${row.original.fund.name}`
                : row.original.brandingJson?.upiVpa
                ? `UPI: ${row.original.brandingJson.upiVpa}`
                : "Standalone"}
            </div>
          </div>
        ),
      },
      {
        accessorKey: "amount",
        header: "Price",
        meta: { align: "right" },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {row.original.allowCustomAmount
              ? "Customer Entered"
              : formatCurrency(row.original.amount, row.original.currencyCode)}
          </span>
        ),
      },
      {
        accessorKey: "totalCollected",
        header: "Collected",
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="text-right font-mono tabular-nums">
            <div className="font-semibold text-foreground">
              {formatCurrency(row.original.totalCollected, row.original.currencyCode)}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {row.original.txnCount} payment(s)
            </div>
          </div>
        ),
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.isActive ? "ACTIVE" : "INACTIVE")} dot>
            {row.original.isActive ? "Active" : "Inactive"}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        meta: { align: "right" },
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              size="xs"
              variant="outline"
              onClick={() => copyPublicLink(row.original.slug)}
              aria-label={`Copy link for ${row.original.title}`}
            >
              {copiedSlug === row.original.slug ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              Copy
            </Button>
            <Link href={`/p/pay/${row.original.slug}`} target="_blank">
              <Button size="xs" variant="outline">
                <ExternalLink className="h-3 w-3" />
                Open
              </Button>
            </Link>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openEditDrawer(row.original)}
              aria-label={`Edit ${row.original.title}`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => handleToggleActive(row.original)}
              aria-label={`Toggle ${row.original.title}`}
            >
              {row.original.isActive ? (
                <ToggleRight className="h-4 w-4 text-emerald-600" />
              ) : (
                <ToggleLeft className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
            {row.original.txnCount === 0 && (
              <Button
                size="xs"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => handleDeletePage(row.original)}
                aria-label={`Delete ${row.original.title}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        ),
      },
    ],
    [copiedSlug, handleDeletePage, handleToggleActive]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Checkout & Hosted Payment Pages"
        description="Create shareable /p/pay payment links with UPI QR URIs for invoices, recurring plans, one-time checkouts, and donations."
        actions={
          <>
            <Link href="/finance/payments">
              <Button variant="outline" size="sm">
                <Receipt className="h-3.5 w-3.5" />
                Payments Ledger
              </Button>
            </Link>
            <Button size="sm" onClick={openCreateDrawer}>
              <Plus className="h-3.5 w-3.5" />
              Create Payment Page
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
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active Hosted Pages</span>
                <Link2 className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {totals.activeCount}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                Out of {pages.length} configured pages
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total Collected via Links</span>
                <QrCode className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatCurrency(totals.totalCollected, currencyCode)}
              </div>
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                Across {totals.totalTxns} hosted captures
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Open Invoices Ready to Link</span>
                <Receipt className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                {openInvoices.length}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Auto-settles AR (1100) upon capture
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <DataGrid
        columns={columns}
        data={pages}
        loading={loading}
        searchPlaceholder="Search payment pages by title, slug, type, or linked invoice..."
        emptyTitle="No hosted payment pages yet"
        emptyDescription="Publish a shareable checkout link to accept one-time payments, invoice settlements, or donations."
        emptyAction={
          <Button size="sm" onClick={openCreateDrawer}>
            <Plus className="h-3.5 w-3.5" />
            Create Payment Page
          </Button>
        }
      />

      <SlideOver
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setEditingPage(null);
        }}
        title={editingPage ? `Edit Payment Page — /p/pay/${editingPage.slug}` : "Create Hosted Payment Page"}
        description="Generates or updates a public /p/pay/[slug] portal with scannable ISO/IEC 18004 UPI QR URI."
        size="md"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDrawerOpen(false);
                setEditingPage(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-pay-page-form" size="sm" disabled={submitting}>
              {submitting
                ? "Saving..."
                : editingPage
                ? "Save Changes"
                : "Publish Payment Page"}
            </Button>
          </>
        }
      >
        <form id="create-pay-page-form" onSubmit={handleSavePage} className="space-y-4">
          <Field label="Page Title" htmlFor="pp-title" required>
            <Input
              id="pp-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Annual Retainer Consultation"
              required
            />
          </Field>

          {!editingPage && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Page Type" htmlFor="pp-type" required>
                <Select
                  id="pp-type"
                  value={pageType}
                  onChange={(e) => setPageType(e.target.value as typeof pageType)}
                >
                  <option value="ONE_TIME">One-Time Payment</option>
                  <option value="INVOICE_SETTLEMENT">Invoice Settlement</option>
                  <option value="RECURRING">Recurring Plan Checkout</option>
                  <option value="DONATION">Donation / Contribution</option>
                </Select>
              </Field>
              <Field label="Custom URL Slug (optional)" htmlFor="pp-slug">
                <Input
                  id="pp-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="auto-generated-from-title"
                  className="font-mono"
                />
              </Field>
            </div>
          )}

          {!editingPage && pageType === "INVOICE_SETTLEMENT" && (
            <Field label="Linked Sales Invoice" htmlFor="pp-inv">
              <Select
                id="pp-inv"
                value={salesInvoiceId}
                onChange={(e) => {
                  setSalesInvoiceId(e.target.value);
                  const inv = openInvoices.find((i) => i.id === e.target.value);
                  if (inv) setAmount(Number(inv.balanceDue).toFixed(2));
                }}
              >
                <option value="">Select open invoice...</option>
                {openInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} — {inv.customer.name} ({formatCurrency(inv.balanceDue, currencyCode)})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {!editingPage && pageType === "RECURRING" && (
            <Field label="Linked Subscription Plan" htmlFor="pp-plan">
              <Select
                id="pp-plan"
                value={subscriptionPlanId}
                onChange={(e) => {
                  setSubscriptionPlanId(e.target.value);
                  const pl = plans.find((p) => p.id === e.target.value);
                  if (pl) setAmount(Number(pl.price).toFixed(2));
                }}
              >
                <option value="">Select subscription plan...</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({formatCurrency(p.price, currencyCode)})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {!editingPage && pageType === "DONATION" && (
            <Field label="Contribution Fund" htmlFor="pp-fund">
              <Select id="pp-fund" value={fundId} onChange={(e) => setFundId(e.target.value)}>
                <option value="">Unrestricted General Fund</option>
                {funds.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} — {f.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={`Amount (${currencyCode})`} htmlFor="pp-amount" required={!allowCustomAmount}>
              <Input
                id="pp-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="text-right font-mono tabular-nums"
                disabled={allowCustomAmount}
              />
            </Field>
            <Field label="Inclusive Tax %" htmlFor="pp-tax">
              <Input
                id="pp-tax"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
                disabled={pageType === "DONATION" || pageType === "INVOICE_SETTLEMENT"}
              />
            </Field>
          </div>

          <Field
            label="UPI VPA (optional, generates upi://pay QR link)"
            htmlFor="pp-upi"
            hint="Example: primecore@icici — displayed on the hosted checkout page."
          >
            <Input
              id="pp-upi"
              value={upiVpa}
              onChange={(e) => setUpiVpa(e.target.value)}
              placeholder="merchant@bank"
              className="font-mono"
            />
          </Field>

          <Field label="Public Description" htmlFor="pp-desc">
            <Textarea
              id="pp-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summary shown to customers on the hosted checkout page..."
            />
          </Field>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={allowCustomAmount}
                onChange={(e) => setAllowCustomAmount(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Allow payer to enter a custom amount</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={isRetainerAdvance}
                onChange={(e) => setIsRetainerAdvance(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              <span>Book as Service Advance / Retainer Liability (2220)</span>
            </label>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
