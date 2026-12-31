"use client";

import React, { use, useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency, humanizeEnum } from "@/lib/ui/formatters";
import { encodeQrMatrix } from "@/lib/ui/qr-svg";

interface PublicPaymentPageData {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  pageType: string;
  amount: string;
  currencyCode: string;
  allowCustomAmount: boolean;
  taxRatePct: string;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
  isAlreadySettled?: boolean;
  invoiceStatus?: string | null;
  invoiceNumber: string | null;
  planName: string | null;
  fundName: string | null;
  upiVpa: string | null;
  upiUri: string | null;
  brandColor: string;
  thankYouMessage: string;
  captureModeLabel: string;
}

interface PaymentReceipt {
  txnNumber: string;
  gatewayRef: string;
  grossAmount: string;
  currencyCode: string;
  method: string;
  status: string;
  captureMode: string;
  voucherNumber: string;
}

function UpiScannableQrSvg({ uri }: { uri: string }) {
  const qr = useMemo(() => encodeQrMatrix(uri), [uri]);
  const quiet = 4;
  const total = qr.size + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      className="h-36 w-36 shrink-0 rounded-md border border-border bg-white"
      shapeRendering="crispEdges"
      role="img"
      aria-label="Scannable ISO/IEC 18004 UPI Payment QR code"
    >
      <rect x={0} y={0} width={total} height={total} fill="#FFFFFF" />
      {qr.modules.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={c + quiet}
              y={r + quiet}
              width={1}
              height={1}
              fill="#09090B"
            />
          ) : null
        )
      )}
    </svg>
  );
}

export default function PublicHostedPaymentPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [page, setPage] = useState<PublicPaymentPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [payerName, setPayerName] = useState("");
  const [payerEmail, setPayerEmail] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [method, setMethod] = useState<"UPI" | "CARD" | "NETBANKING" | "WALLET" | "BANK_TRANSFER">("UPI");
  const [gatewayRef, setGatewayRef] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/pay/${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Payment link is unavailable.");
        return;
      }
      setPage(data.page);
      setCustomAmount(Number(data.page.amount || 0) > 0 ? Number(data.page.amount).toFixed(2) : "");
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!page) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/pay/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payerName,
          payerEmail,
          amount: page.allowCustomAmount ? customAmount : page.amount,
          method,
          gatewayRef: gatewayRef.trim() || undefined,
          _hp: honeypot,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Payment could not be completed.");
        return;
      }
      setReceipt(data.receipt);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-lg">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-7 w-64" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !page) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Payment Link Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Page not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto max-w-xl space-y-4">
        {/* Merchant Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Hosted Checkout · {page.organizationName}
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{page.title}</h1>
          </div>
          <Badge variant="warning" dot>
            {page.captureModeLabel}
          </Badge>
        </div>

        {page.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {page.organizationName} is currently{" "}
              {humanizeEnum(page.organizationStatus)} and cannot accept new payments.
            </div>
          </div>
        )}

        {page.isAlreadySettled ? (
          <Card>
            <CardContent className="space-y-3 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  {page.invoiceStatus === "CANCELLED"
                    ? "Invoice Cancelled"
                    : "Invoice Already Paid"}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {page.invoiceNumber
                    ? `Invoice ${page.invoiceNumber} has no remaining balance due.`
                    : "This payment link has already been settled."}
                </p>
              </div>
            </CardContent>
          </Card>
        ) : receipt ? (
          <Card>
            <CardContent className="space-y-4 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-foreground">Payment Recorded</h2>
                <p className="mt-1 text-xs text-muted-foreground">{page.thankYouMessage}</p>
              </div>
              <div className="mx-auto max-w-sm space-y-1.5 rounded-lg border border-border bg-muted/40 p-4 text-left text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Receipt #</span>
                  <span className="font-mono font-semibold">{receipt.txnNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount Paid</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCurrency(receipt.grossAmount, receipt.currencyCode)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Method</span>
                  <span>{humanizeEnum(receipt.method)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reference</span>
                  <span className="font-mono text-[11px]">{receipt.gatewayRef}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Capture Mode</span>
                  <Badge variant="warning">{receipt.captureMode}</Badge>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline">{humanizeEnum(page.pageType)}</Badge>
                    {page.invoiceNumber && (
                      <Badge variant="secondary" className="font-mono">
                        {page.invoiceNumber}
                      </Badge>
                    )}
                    {page.planName && <Badge variant="secondary">{page.planName}</Badge>}
                  </div>
                  {page.description && (
                    <CardDescription className="pt-1 text-xs">{page.description}</CardDescription>
                  )}
                </div>
                {!page.allowCustomAmount && (
                  <div className="text-right">
                    <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                      Amount Due
                    </div>
                    <div className="font-mono text-2xl font-bold tabular-nums text-foreground">
                      {formatCurrency(page.amount, page.currencyCode)}
                    </div>
                  </div>
                )}
              </div>
            </CardHeader>

            <CardContent className="space-y-5 pt-5">
              {/* Zero-Key Mode Transparency Banner */}
              <div className="rounded-md border border-amber-600/25 bg-amber-500/10 p-3 text-[11px] text-amber-800 dark:text-amber-300">
                <strong>{page.captureModeLabel}:</strong> Zero-key ERP checkout mode. Submitting this
                form records a manual/simulated payment receipt directly in{" "}
                {page.organizationName}&apos;s books without calling an external card processor.
              </div>

              {/* Optional UPI QR / Deep Link Block */}
              {page.upiUri && (
                <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-muted/30 p-4 sm:flex-row">
                  <UpiScannableQrSvg uri={page.upiUri} />
                  <div className="space-y-2 text-center sm:text-left">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <QrCode className="h-3.5 w-3.5 text-primary" />
                      Pay via UPI App
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">
                      VPA: {page.upiVpa}
                    </div>
                    <a
                      href={page.upiUri}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-primary hover:bg-accent"
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      Open UPI Payment URI
                    </a>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handlePay} className="space-y-4">
                {/* Anti-spam honeypot field */}
                <input
                  type="text"
                  name="website"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="hidden"
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Full Name" htmlFor="pub-pay-name" required>
                    <Input
                      id="pub-pay-name"
                      value={payerName}
                      onChange={(e) => setPayerName(e.target.value)}
                      placeholder="Your full name"
                      required
                    />
                  </Field>
                  <Field label="Email for Receipt" htmlFor="pub-pay-email" required>
                    <Input
                      id="pub-pay-email"
                      type="email"
                      value={payerEmail}
                      onChange={(e) => setPayerEmail(e.target.value)}
                      placeholder="you@company.com"
                      required
                    />
                  </Field>
                </div>

                {page.allowCustomAmount && (
                  <Field label={`Amount (${page.currencyCode})`} htmlFor="pub-pay-amt" required>
                    <Input
                      id="pub-pay-amt"
                      value={customAmount}
                      onChange={(e) => setCustomAmount(e.target.value)}
                      className="text-right font-mono tabular-nums"
                      required
                    />
                  </Field>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Payment Method" htmlFor="pub-pay-method" required>
                    <Select
                      id="pub-pay-method"
                      value={method}
                      onChange={(e) => setMethod(e.target.value as typeof method)}
                    >
                      <option value="UPI">UPI</option>
                      <option value="CARD">Card</option>
                      <option value="NETBANKING">NetBanking</option>
                      <option value="WALLET">Digital Wallet</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                    </Select>
                  </Field>
                  <Field label="UTR / Payment Reference (optional)" htmlFor="pub-pay-ref">
                    <Input
                      id="pub-pay-ref"
                      value={gatewayRef}
                      onChange={(e) => setGatewayRef(e.target.value)}
                      placeholder="Optional UTR or receipt ref"
                      className="font-mono"
                    />
                  </Field>
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || page.isLocked}
                >
                  <CreditCard className="h-4 w-4" />
                  {submitting
                    ? "Recording Payment..."
                    : `Confirm Payment (${formatCurrency(
                        page.allowCustomAmount ? customAmount || "0" : page.amount,
                        page.currencyCode
                      )})`}
                </Button>

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Protected by PrimeCore ERP SHA-256 Audit Trail</span>
                </div>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
