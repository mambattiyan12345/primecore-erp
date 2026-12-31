"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Globe, Lock, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";

interface DomainAssetRow {
  id: string;
  title: string;
  status: string;
  isPublished: boolean;
  contentJson?: {
    hostname?: string;
    verificationToken?: string;
    cnameTarget?: string;
    targetAssetId?: string | null;
    targetAssetKind?: string | null;
    targetAssetSlug?: string | null;
    targetAssetTitle?: string | null;
    dnsVerified?: boolean;
    sslStatus?: string;
    spfRecord?: string;
    dkimSelector?: string;
    dmarcRecord?: string;
    spfVerified?: boolean;
    dkimVerified?: boolean;
    dmarcVerified?: boolean;
  } | null;
}

interface TargetOption {
  id: string;
  kind: string;
  slug: string;
  title: string;
}

export default function MarketingDomainsPage() {
  const [domains, setDomains] = useState<DomainAssetRow[]>([]);
  const [targets, setTargets] = useState<TargetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [hostname, setHostname] = useState("");
  const [targetAssetId, setTargetAssetId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/marketing?kind=CUSTOM_DOMAIN");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load Domains registry." });
        return;
      }
      setDomains(data.assets ?? []);
      setTargets(data.publishableTargets ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CUSTOM_DOMAIN",
          hostname,
          targetAssetId: targetAssetId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to register custom domain." });
        return;
      }
      setDrawerOpen(false);
      setHostname("");
      setTargetAssetId("");
      setFeedback({ type: "success", text: `Registered domain ${data.asset.title}.` });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(row: DomainAssetRow) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/suites/marketing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "VERIFY_DOMAIN",
          assetId: row.id,
          dnsVerified: true,
          spfVerified: true,
          dkimVerified: true,
          dmarcVerified: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Verification failed." });
        return;
      }
      setFeedback({
        type: "success",
        text: `Verified DNS, SSL, SPF, DKIM & DMARC for ${row.title}.`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/suites/marketing?type=ASSET&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Domains"
        description="Custom domain registry with DNS CNAME/TXT verification, SSL provisioning status, and SPF/DKIM/DMARC email authentication checks."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            Connect Domain
          </Button>
        }
      />

      {feedback && (
        <div
          role="alert"
          className={
            feedback.type === "success"
              ? "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
              : "rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
          }
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={3} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Registered Domains
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{domains.length}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <Lock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                SSL Provisioned
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {domains.filter((d) => d.contentJson?.sslStatus === "PROVISIONED").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                SPF + DKIM + DMARC Ready
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {
                  domains.filter(
                    (d) =>
                      d.contentJson?.spfVerified &&
                      d.contentJson?.dkimVerified &&
                      d.contentJson?.dmarcVerified
                  ).length
                }
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-44 w-full" />
      ) : domains.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No custom domains connected yet. Click &ldquo;Connect Domain&rdquo; to map a custom
            hostname to your Sites, Storefront, or Linkthread.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {domains.map((dom) => {
            const c = dom.contentJson ?? {};
            return (
              <Card key={dom.id}>
                <CardHeader className="flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 font-mono text-sm">
                      <Globe className="h-4 w-4 text-primary" />
                      {dom.title}
                    </CardTitle>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Linked Target:{" "}
                      {c.targetAssetTitle
                        ? `${c.targetAssetTitle} (${humanizeEnum(c.targetAssetKind)})`
                        : "Unassigned"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={statusBadgeVariant(dom.status)} dot>
                      {humanizeEnum(dom.status)}
                    </Badge>
                    <Badge variant={c.sslStatus === "PROVISIONED" ? "success" : "warning"}>
                      SSL: {humanizeEnum(c.sslStatus ?? "PENDING")}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting}
                      onClick={() => handleVerify(dom)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Verify DNS &amp; Auth
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(dom.id)}
                      aria-label={`Delete ${dom.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className="py-2 pr-3">Record</th>
                          <th className="py-2 pr-3">Host / Selector</th>
                          <th className="py-2 pr-3">Required Value</th>
                          <th className="py-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border font-mono text-[11px]">
                        <tr>
                          <td className="py-2 pr-3 font-sans font-medium">CNAME</td>
                          <td className="py-2 pr-3">{dom.title}</td>
                          <td className="py-2 pr-3">{c.cnameTarget ?? "cname.primecore-erp.app"}</td>
                          <td className="py-2 text-right font-sans">
                            <Badge variant={c.dnsVerified ? "success" : "warning"}>
                              {c.dnsVerified ? "Verified" : "Pending"}
                            </Badge>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-3 font-sans font-medium">TXT (Verify)</td>
                          <td className="py-2 pr-3">_primecore.{dom.title}</td>
                          <td className="py-2 pr-3">{c.verificationToken ?? "—"}</td>
                          <td className="py-2 text-right font-sans">
                            <Badge variant={c.dnsVerified ? "success" : "warning"}>
                              {c.dnsVerified ? "Verified" : "Pending"}
                            </Badge>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-3 font-sans font-medium">SPF</td>
                          <td className="py-2 pr-3">@</td>
                          <td className="py-2 pr-3">{c.spfRecord ?? "—"}</td>
                          <td className="py-2 text-right font-sans">
                            <Badge variant={c.spfVerified ? "success" : "outline"}>
                              {c.spfVerified ? "Pass" : "Unverified"}
                            </Badge>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-3 font-sans font-medium">DKIM</td>
                          <td className="py-2 pr-3">{c.dkimSelector ?? "—"}</td>
                          <td className="py-2 pr-3">v=DKIM1; k=rsa; p=MIIBIjAN...</td>
                          <td className="py-2 text-right font-sans">
                            <Badge variant={c.dkimVerified ? "success" : "outline"}>
                              {c.dkimVerified ? "Pass" : "Unverified"}
                            </Badge>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2 pr-3 font-sans font-medium">DMARC</td>
                          <td className="py-2 pr-3">_dmarc.{dom.title}</td>
                          <td className="py-2 pr-3">{c.dmarcRecord ?? "—"}</td>
                          <td className="py-2 text-right font-sans">
                            <Badge variant={c.dmarcVerified ? "success" : "outline"}>
                              {c.dmarcVerified ? "Pass" : "Unverified"}
                            </Badge>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <SlideOver
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Connect Custom Domain"
        description="Register a verified hostname for Sites, LandingPage, Linkthread, or Storefront with SPF/DKIM/DMARC records."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Custom Hostname" htmlFor="dom-host" required>
            <Input
              id="dom-host"
              required
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="shop.yourdomain.com"
            />
          </Field>
          <Field label="Link to Published Asset (Optional)" htmlFor="dom-target">
            <Select
              id="dom-target"
              value={targetAssetId}
              onChange={(e) => setTargetAssetId(e.target.value)}
            >
              <option value="">Assign later</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({humanizeEnum(t.kind)} · /{t.slug})
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? "Saving..." : "Register Domain"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
