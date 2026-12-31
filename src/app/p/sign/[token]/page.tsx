"use client";

import React, { use, useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FileCheck2,
  Lock,
  PenTool,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";
import { cn } from "@/lib/utils";

interface PublicSignPayload {
  envelope: {
    id: string;
    envelopeNumber: string;
    title: string;
    status: string;
    signingOrder: string;
    documentSha256: string;
    documentSummary: string;
    documentFileName: string | null;
    sourceEntityType: string | null;
    expiresAt: string | null;
    completedAt: string | null;
    organizationName: string;
    organizationStatus: string;
    isLocked: boolean;
    disclosure: string;
    auditTrail: Array<{
      event: string;
      timestamp: string;
      actor: string;
      details?: string;
    }>;
  };
  recipient: {
    id: string;
    name: string;
    emailMasked: string;
    role: string;
    routingOrder: number;
    status: string;
    signedAt: string | null;
    turnReady: boolean;
  };
  participants: Array<{
    name: string;
    emailMasked: string;
    role: string;
    routingOrder: number;
    status: string;
    signedAt: string | null;
    isSelf: boolean;
  }>;
}

export default function PublicSignPortalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [data, setData] = useState<PublicSignPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const [signatureText, setSignatureText] = useState("");
  const [signatureStyle, setSignatureStyle] = useState<"SERIF" | "SCRIPT" | "MONO">("SERIF");
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [declineMode, setDeclineMode] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const viewedRecordedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/sign/${encodeURIComponent(token)}`);
      const json = await res.json();
      if (!res.ok) {
        setNotFoundErr(json.error ?? "Signature link is invalid or expired.");
        return;
      }
      setData(json);
      setSignatureText((prev) => prev || json.recipient?.name || "");

      // Record immutable VIEWED audit event once when an active non-locked envelope is opened
      const env = json.envelope;
      const notExpired = !env?.expiresAt || new Date(env.expiresAt).getTime() >= Date.now();
      if (
        !viewedRecordedRef.current &&
        env &&
        !env.isLocked &&
        notExpired &&
        (env.status === "SENT" || env.status === "IN_PROGRESS")
      ) {
        viewedRecordedRef.current = true;
        fetch(`/api/public/sign/${encodeURIComponent(token)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "VIEWED" }),
        }).catch(() => {});
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSign(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/sign/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SIGNED",
          signatureText,
          signatureStyle,
          consentAccepted,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Signing failed." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Signature sealed (${json.signatureHash?.slice(0, 14) ?? "verified"}…). Envelope status: ${humanizeEnum(json.status)}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDecline(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/public/sign/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "DECLINED",
          declineReason: declineReason.trim() || "Declined by signer",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Decline failed." });
        return;
      }
      setDeclineMode(false);
      setFeedback({ type: "success", text: "You have declined this signature request." });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-2xl">
          <CardHeader className="space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-7 w-72" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-12 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Signature Request Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Link not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { envelope, recipient, participants } = data;
  const isExpired = Boolean(
    envelope.expiresAt && new Date(envelope.expiresAt).getTime() < Date.now()
  );
  const isCcOnly = recipient.role === "CC";
  const canAct =
    !envelope.isLocked &&
    !isExpired &&
    !isCcOnly &&
    recipient.status === "PENDING" &&
    recipient.turnReady &&
    (envelope.status === "SENT" || envelope.status === "IN_PROGRESS");

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-10">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              PrimeCore Sign · {envelope.organizationName}
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              {envelope.title}
            </h1>
            <div className="mt-0.5 font-mono text-xs text-muted-foreground">
              {envelope.envelopeNumber} · {humanizeEnum(envelope.signingOrder)} Routing
            </div>
          </div>
          <Badge variant={statusBadgeVariant(envelope.status)} dot>
            {humanizeEnum(envelope.status)}
          </Badge>
        </div>

        {envelope.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong>Organization Locked (423):</strong> {envelope.organizationName} is{" "}
              {humanizeEnum(envelope.organizationStatus)} and cannot accept electronic signatures.
            </span>
          </div>
        )}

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

        {/* Document & Cryptographic Hash Card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <FileCheck2 className="h-4 w-4 text-primary" />
              Document Payload &amp; Tamper-Evident SHA-256 Digest
            </CardTitle>
            {envelope.documentFileName && (
              <CardDescription>Attached File: {envelope.documentFileName}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {envelope.documentSummary && (
              <div className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 leading-relaxed text-foreground">
                {envelope.documentSummary}
              </div>
            )}
            <div className="rounded-md border border-border bg-muted/40 p-2.5">
              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                SHA-256 Fingerprint
              </div>
              <div className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                {envelope.documentSha256}
              </div>
            </div>

            {/* Routing Participants */}
            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Signing Order ({humanizeEnum(envelope.signingOrder)})
              </div>
              {participants.map((p, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2",
                    p.isSelf ? "border-primary/40 bg-primary/5" : "border-border"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      #{p.routingOrder}
                    </span>
                    <span className="font-medium text-foreground">
                      {p.name} {p.isSelf && "(You)"}
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {p.emailMasked}
                    </span>
                  </div>
                  <Badge variant={statusBadgeVariant(p.status)} dot>
                    {humanizeEnum(p.status)}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Signer Action Card */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <PenTool className="h-4 w-4 text-primary" />
              Electronic Signature Action — {recipient.name}
            </CardTitle>
            <CardDescription>
              Role: {humanizeEnum(recipient.role)} · Order #{recipient.routingOrder}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isCcOnly ? (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/40 p-4 text-xs text-muted-foreground">
                <FileCheck2 className="h-5 w-5 shrink-0 text-primary" />
                <div>
                  <div className="font-semibold text-foreground">
                    Carbon Copy (View-Only Observer)
                  </div>
                  <div className="mt-0.5 text-[11px]">
                    You are copied on this envelope for visibility and do not need to sign or
                    decline.
                  </div>
                </div>
              </div>
            ) : isExpired ? (
              <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                <Clock className="h-5 w-5 shrink-0" />
                <div>
                  <strong>Envelope Expired:</strong> This signature request expired on{" "}
                  {formatDateTimeShort(envelope.expiresAt)}.
                </div>
              </div>
            ) : recipient.status === "SIGNED" ? (
              <div className="flex items-center gap-3 rounded-lg border border-emerald-600/25 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <div>
                  <div className="font-semibold">You have signed this document.</div>
                  <div className="mt-0.5 text-[11px]">
                    Signed at {formatDateTimeShort(recipient.signedAt)}
                  </div>
                </div>
              </div>
            ) : recipient.status === "DECLINED" ? (
              <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                <XCircle className="h-5 w-5 shrink-0" />
                <div>You declined this signature envelope.</div>
              </div>
            ) : !recipient.turnReady ? (
              <div className="flex items-center gap-3 rounded-lg border border-amber-600/25 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-300">
                <Clock className="h-5 w-5 shrink-0" />
                <div>
                  <strong>Awaiting Earlier Signer:</strong> This envelope enforces sequential routing.
                  Your signature will unlock once all prior signer(s) complete signing.
                </div>
              </div>
            ) : !canAct ? (
              <p className="text-xs text-muted-foreground">
                This envelope is currently {humanizeEnum(envelope.status)} and no signature action is
                pending.
              </p>
            ) : declineMode ? (
              <form onSubmit={handleDecline} className="space-y-4">
                <Field label="Reason for Declining" htmlFor="sign-decline-reason" required>
                  <Textarea
                    id="sign-decline-reason"
                    value={declineReason}
                    onChange={(e) => setDeclineReason(e.target.value)}
                    placeholder="Provide a brief reason for declining..."
                    required
                  />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDeclineMode(false)}
                  >
                    Back to Sign
                  </Button>
                  <Button type="submit" size="sm" variant="destructive" disabled={submitting}>
                    {submitting ? "Recording..." : "Confirm Decline"}
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSign} className="space-y-4">
                {/* Statutory IT Act Sec 3A / ESIGN Disclosure */}
                <div className="rounded-md border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  {envelope.disclosure}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Type Your Full Legal Name" htmlFor="sign-typed" required>
                    <Input
                      id="sign-typed"
                      value={signatureText}
                      onChange={(e) => setSignatureText(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="Signature Typography" htmlFor="sign-style">
                    <Select
                      id="sign-style"
                      value={signatureStyle}
                      onChange={(e) => setSignatureStyle(e.target.value as typeof signatureStyle)}
                    >
                      <option value="SERIF">Classic Serif</option>
                      <option value="SCRIPT">Italic Cursive</option>
                      <option value="MONO">Monospace Stamp</option>
                    </Select>
                  </Field>
                </div>

                {/* Live Signature Preview */}
                <div className="rounded-lg border border-dashed border-border bg-background p-4 text-center">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Electronic Signature Preview
                  </div>
                  <div
                    className={cn(
                      "mt-1 text-2xl text-foreground",
                      signatureStyle === "SERIF" && "font-serif italic",
                      signatureStyle === "SCRIPT" && "font-serif italic tracking-wide",
                      signatureStyle === "MONO" && "font-mono text-lg uppercase tracking-widest"
                    )}
                  >
                    {signatureText || "Your Signature"}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-input accent-primary"
                    required
                  />
                  <span>
                    I have read the IT Act Sec 3A / ESIGN Electronic Signature Disclosure above and
                    consent to sign this envelope electronically.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setDeclineMode(true)}
                  >
                    Decline to Sign
                  </Button>
                  <Button type="submit" size="sm" disabled={submitting || !consentAccepted}>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {submitting ? "Sealing Signature..." : "Adopt & Sign Document"}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
