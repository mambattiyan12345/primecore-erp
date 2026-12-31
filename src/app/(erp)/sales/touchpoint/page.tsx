"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Contact,
  Download,
  ExternalLink,
  Link2,
  Plus,
  QrCode,
  ScanLine,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Field, Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";
import { useErp } from "@/components/layout/ErpContext";
import { cn } from "@/lib/utils";

interface TouchpointAssetRow {
  id: string;
  kind: "TOUCHPOINT_CARD" | "TOUCHPOINT_QR";
  slug: string;
  title: string;
  isPublished: boolean;
  contentJson?: Record<string, unknown> | null;
  analyticsJson?: { scanCount?: number; views?: number; lastScannedAt?: string } | null;
}

export default function SalesTouchpointPage() {
  const { organization } = useErp();

  const [cards, setCards] = useState<TouchpointAssetRow[]>([]);
  const [qrs, setQrs] = useState<TouchpointAssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"CARDS" | "QR">("CARDS");
  const [cardDrawerOpen, setCardDrawerOpen] = useState(false);
  const [qrDrawerOpen, setQrDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Card form
  const [fullName, setFullName] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [companyName, setCompanyName] = useState(organization.name);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [address, setAddress] = useState("");
  const [bio, setBio] = useState("");

  // Dynamic QR form
  const [qrTitle, setQrTitle] = useState("");
  const [qrSlug, setQrSlug] = useState("");
  const [targetUrl, setTargetUrl] = useState("https://");
  const [campaignTag, setCampaignTag] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, qRes] = await Promise.all([
        fetch("/api/suites/sales-ops?kind=TOUCHPOINT_CARD"),
        fetch("/api/suites/sales-ops?kind=TOUCHPOINT_QR"),
      ]);
      const [cData, qData] = await Promise.all([
        cRes.json().catch(() => ({})),
        qRes.json().catch(() => ({})),
      ]);
      if (!cRes.ok || !qRes.ok) {
        setFeedback({
          type: "error",
          text: cData.error ?? qData.error ?? "Failed to load TouchPoint assets.",
        });
        return;
      }
      setCards(cData.assets ?? []);
      setQrs(qData.assets ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateCard(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TOUCHPOINT_CARD",
          fullName,
          jobTitle,
          companyName,
          email,
          phone,
          websiteUrl: websiteUrl.trim() || null,
          address,
          bio,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create digital card." });
        return;
      }
      setCardDrawerOpen(false);
      setFullName("");
      setJobTitle("");
      setEmail("");
      setPhone("");
      setWebsiteUrl("");
      setBio("");
      setFeedback({ type: "success", text: `Published digital card ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateQr(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/suites/sales-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TOUCHPOINT_QR",
          title: qrTitle,
          slug: qrSlug.trim() || undefined,
          targetUrl,
          campaignTag,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create dynamic QR." });
        return;
      }
      setQrDrawerOpen(false);
      setQrTitle("");
      setQrSlug("");
      setTargetUrl("https://");
      setCampaignTag("");
      setFeedback({ type: "success", text: `Published Dynamic QR router ${data.publicUrl}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalScans = useMemo(
    () => qrs.reduce((sum, q) => sum + (q.analyticsJson?.scanCount ?? 0), 0),
    [qrs]
  );

  const origin = typeof window !== "undefined" ? window.location.origin : "https://primecore.erp";

  return (
    <div className="space-y-6">
      <PageHeader
        title="TouchPoint — Digital Business Cards & Dynamic QR"
        description="ISO/IEC 18004 scannable QR cards with RFC 6350 .vcf contact downloads and SSRF-hardened Dynamic QR campaign redirects."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setQrDrawerOpen(true)}>
              <QrCode className="h-3.5 w-3.5" />
              New Dynamic QR
            </Button>
            <Button size="sm" onClick={() => setCardDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Digital Card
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
                <span>Digital Business Cards</span>
                <Contact className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">{cards.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Dynamic QR Routers</span>
                <Link2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">{qrs.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Total QR Scans</span>
                <ScanLine className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums">{totalScans}</div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {(
          [
            { id: "CARDS", label: "Digital Business Cards", count: cards.length },
            { id: "QR", label: "Dynamic QR Redirects", count: qrs.length },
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

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : activeTab === "CARDS" ? (
        cards.length === 0 ? (
          <Card>
            <CardContent className="space-y-2 py-10 text-center">
              <div className="text-sm font-semibold">No digital business cards yet</div>
              <p className="text-xs text-muted-foreground">
                Create a scannable /p/card business card with instant RFC 6350 .vcf contact export.
              </p>
              <Button size="sm" onClick={() => setCardDrawerOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Create Digital Card
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {cards.map((card) => {
              const c = card.contentJson ?? {};
              const cardUrl = `${origin}/p/card/${card.slug}`;
              return (
                <Card key={card.id}>
                  <CardContent className="flex flex-col items-center gap-4 p-5 sm:flex-row">
                    <QrMatrixSvg
                      value={cardUrl}
                      label={`QR for ${card.title}`}
                      className="h-28 w-28"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5 text-center sm:text-left">
                      <div className="text-sm font-semibold text-foreground">
                        {String(c.fullName ?? card.title)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {c.jobTitle ? `${String(c.jobTitle)} · ` : ""}
                        {String(c.companyName ?? organization.name)}
                      </div>
                      {typeof c.email === "string" && c.email && (
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {c.email}
                        </div>
                      )}
                      <div className="flex flex-wrap justify-center gap-2 pt-2 sm:justify-start">
                        <Link
                          href={`/p/card/${card.slug}`}
                          target="_blank"
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-primary hover:bg-accent"
                        >
                          Open Card
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                        <a
                          href={`/api/public/touchpoint/${encodeURIComponent(card.slug)}?format=vcf`}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent"
                        >
                          <Download className="h-3 w-3" />
                          .vcf vCard
                        </a>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )
      ) : qrs.length === 0 ? (
        <Card>
          <CardContent className="space-y-2 py-10 text-center">
            <div className="text-sm font-semibold">No Dynamic QR redirects created</div>
            <p className="text-xs text-muted-foreground">
              Route physical print/event QR scans through /p/qr with live scan counters and strict URL safety.
            </p>
            <Button size="sm" onClick={() => setQrDrawerOpen(true)}>
              <QrCode className="h-3.5 w-3.5" />
              Create Dynamic QR
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {qrs.map((qr) => {
            const c = qr.contentJson ?? {};
            const qrUrl = `${origin}/p/qr/${qr.slug}`;
            return (
              <Card key={qr.id}>
                <CardContent className="flex flex-col items-center gap-4 p-5 sm:flex-row">
                  <QrMatrixSvg
                    value={qrUrl}
                    label={`Dynamic QR for ${qr.title}`}
                    className="h-28 w-28"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5 text-center sm:text-left">
                    <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                      <span className="text-sm font-semibold text-foreground">{qr.title}</span>
                      <Badge variant="secondary" className="font-mono text-[10px] tabular-nums">
                        {qr.analyticsJson?.scanCount ?? 0} scans
                      </Badge>
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      → {String(c.targetUrl ?? "")}
                    </div>
                    {typeof c.campaignTag === "string" && c.campaignTag && (
                      <Badge variant="outline" className="text-[10px]">
                        {c.campaignTag}
                      </Badge>
                    )}
                    <div className="pt-2">
                      <Link
                        href={`/p/qr/${qr.slug}`}
                        target="_blank"
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-primary hover:bg-accent"
                      >
                        /p/qr/{qr.slug}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* New Digital Card Drawer */}
      <SlideOver
        open={cardDrawerOpen}
        onClose={() => setCardDrawerOpen(false)}
        title="Publish Digital Business Card"
        description="Generates /p/card/[slug] with camera-scannable QR and RFC 6350 .vcf contact export."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setCardDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="tp-card-form" size="sm" disabled={submitting}>
              {submitting ? "Publishing..." : "Publish Card"}
            </Button>
          </>
        }
      >
        <form id="tp-card-form" onSubmit={handleCreateCard} className="space-y-4">
          <Field label="Full Name" htmlFor="tp-name" required>
            <Input
              id="tp-name"
              required
              placeholder="e.g. Meera Krishnan"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Job Title" htmlFor="tp-role">
              <Input
                id="tp-role"
                placeholder="VP of Enterprise Sales"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </Field>
            <Field label="Company" htmlFor="tp-co">
              <Input
                id="tp-co"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Email" htmlFor="tp-email">
              <Input
                id="tp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Phone" htmlFor="tp-phone">
              <Input
                id="tp-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Website URL (https://)" htmlFor="tp-web">
            <Input
              id="tp-web"
              placeholder="https://example.com"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
            />
          </Field>
          <Field label="Office Address" htmlFor="tp-addr">
            <Input
              id="tp-addr"
              placeholder="Chennai, Tamil Nadu, India"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </Field>
          <Field label="Short Bio" htmlFor="tp-bio">
            <Textarea
              id="tp-bio"
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      {/* New Dynamic QR Drawer */}
      <SlideOver
        open={qrDrawerOpen}
        onClose={() => setQrDrawerOpen(false)}
        title="Create Dynamic QR Redirect"
        description="Only public http:// and https:// URLs are permitted (localhost, private IPs, and script URIs are blocked)."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setQrDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="tp-qr-form" size="sm" disabled={submitting}>
              {submitting ? "Creating..." : "Create Dynamic QR"}
            </Button>
          </>
        }
      >
        <form id="tp-qr-form" onSubmit={handleCreateQr} className="space-y-4">
          <Field label="QR Label / Campaign Name" htmlFor="tp-qr-title" required>
            <Input
              id="tp-qr-title"
              required
              placeholder="e.g. Trade Expo Booth Brochure"
              value={qrTitle}
              onChange={(e) => setQrTitle(e.target.value)}
            />
          </Field>
          <Field label="Public Slug (Optional)" htmlFor="tp-qr-slug">
            <Input
              id="tp-qr-slug"
              placeholder="expo-2026"
              value={qrSlug}
              onChange={(e) => setQrSlug(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Destination URL" htmlFor="tp-qr-url" required>
            <Input
              id="tp-qr-url"
              required
              placeholder="https://primecore.example.com/catalog"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
            />
          </Field>
          <Field label="UTM / Campaign Tag" htmlFor="tp-qr-tag">
            <Input
              id="tp-qr-tag"
              placeholder="q4-print-flyer"
              value={campaignTag}
              onChange={(e) => setCampaignTag(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
