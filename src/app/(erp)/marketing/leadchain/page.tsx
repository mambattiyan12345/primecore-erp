"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Plus, ShieldCheck, Trash2, Webhook } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid, Skeleton } from "@/components/ui/skeleton";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import type { LeadChainPlatform } from "@/lib/suites/marketing-suite-service";

interface LeadChainRow {
  id: string;
  name: string;
  status: string;
  webhookToken: string | null;
  configJson?: {
    platform?: LeadChainPlatform;
    signingSecret?: string;
    fieldMapping?: Record<string, string>;
    defaultOwnerName?: string | null;
  } | null;
  metricsJson?: {
    receivedCount?: number;
    createdCount?: number;
    deduplicatedCount?: number;
    lastReceivedAt?: string;
  } | null;
}

export default function MarketingLeadChainPage() {
  const [pipelines, setPipelines] = useState<LeadChainRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const [name, setName] = useState("");
  const [platform, setPlatform] = useState<LeadChainPlatform>("META_LEAD_ADS");
  const [defaultOwnerName, setDefaultOwnerName] = useState("");
  const [nameField, setNameField] = useState("full_name");
  const [emailField, setEmailField] = useState("email");
  const [phoneField, setPhoneField] = useState("phone_number");
  const [companyField, setCompanyField] = useState("company_name");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/suites/marketing?kind=LEADCHAIN_SYNC");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to load LeadChain syncs." });
        return;
      }
      setPipelines(data.campaigns ?? []);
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
          kind: "LEADCHAIN_SYNC",
          name,
          channel: platform,
          leadChainConfig: {
            platform,
            defaultOwnerName: defaultOwnerName.trim() || undefined,
            fieldMapping: {
              name: nameField.trim() || "full_name",
              email: emailField.trim() || "email",
              phone: phoneField.trim() || "phone_number",
              companyName: companyField.trim() || "company_name",
            },
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: "error", text: data.error ?? "Failed to create LeadChain pipeline." });
        return;
      }
      setDrawerOpen(false);
      setName("");
      setDefaultOwnerName("");
      setFeedback({
        type: "success",
        text: `Provisioned HMAC-SHA256 webhook endpoint for "${data.campaign.name}".`,
      });
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTogglePause(row: LeadChainRow) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const nextStatus = row.status === "ACTIVE" ? "PAUSED" : "ACTIVE";
      const res = await fetch("/api/suites/marketing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "UPDATE_CAMPAIGN", campaignId: row.id, status: nextStatus }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFeedback({ type: "error", text: data.error ?? "Failed to update pipeline." });
        return;
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/suites/marketing?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) await load();
    } finally {
      setSubmitting(false);
    }
  }

  function copyValue(label: string, val: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(val).catch(() => {});
      setFeedback({ type: "success", text: `Copied ${label} to clipboard.` });
    }
  }

  const totalReceived = pipelines.reduce((acc, p) => acc + (p.metricsJson?.receivedCount ?? 0), 0);
  const totalCreated = pipelines.reduce((acc, p) => acc + (p.metricsJson?.createdCount ?? 0), 0);
  const totalDeduped = pipelines.reduce(
    (acc, p) => acc + (p.metricsJson?.deduplicatedCount ?? 0),
    0
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="LeadChain"
        description="HMAC-SHA256 verified inbound ad lead webhooks for Meta Lead Ads, Google Ads, LinkedIn Lead Gen & custom sources with automatic CRM deduplication."
        actions={
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            New Ad Webhook Pipeline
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
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Active Pipelines
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">
                {pipelines.filter((p) => p.status === "ACTIVE").length}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Webhooks Verified
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{totalReceived}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                CRM Leads Created
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{totalCreated}</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                Deduplicated Matches
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{totalDeduped}</div>
            </CardContent>
          </Card>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-44 w-full" />
      ) : pipelines.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-xs text-muted-foreground">
            No LeadChain webhook pipelines configured. Create one to generate a cryptographic
            endpoint and HMAC-SHA256 signing secret.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {pipelines.map((row) => {
            const endpointPath = `/api/webhooks/leadchain/${row.webhookToken ?? ""}`;
            const secret = row.configJson?.signingSecret ?? "";
            return (
              <Card key={row.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Webhook className="h-4 w-4 text-primary" />
                      {row.name}
                    </CardTitle>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Source: {humanizeEnum(row.configJson?.platform ?? "CUSTOM_WEBHOOK")}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={statusBadgeVariant(row.status)} dot>
                      {humanizeEnum(row.status)}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={submitting}
                      onClick={() => handleTogglePause(row)}
                    >
                      {row.status === "ACTIVE" ? "Pause" : "Resume"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={submitting}
                      onClick={() => handleDelete(row.id)}
                      aria-label={`Delete ${row.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-4 space-y-3 text-xs">
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      Inbound Webhook Endpoint (POST)
                    </div>
                    <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5">
                      <code className="flex-1 truncate font-mono text-[11px]">{endpointPath}</code>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyValue("endpoint URL", endpointPath)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <KeyRound className="h-3 w-3" />
                      HMAC-SHA256 Signing Secret (header: x-leadchain-signature)
                    </div>
                    <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5">
                      <code className="flex-1 truncate font-mono text-[11px]">
                        {secret ? `${secret.slice(0, 12)}••••••••` : "—"}
                      </code>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyValue("signing secret", secret)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 rounded-md border border-border p-2.5 text-center sm:grid-cols-3">
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">Received</div>
                      <div className="font-semibold tabular-nums">
                        {row.metricsJson?.receivedCount ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">Created</div>
                      <div className="font-semibold tabular-nums">
                        {row.metricsJson?.createdCount ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-muted-foreground">Deduped</div>
                      <div className="font-semibold tabular-nums">
                        {row.metricsJson?.deduplicatedCount ?? 0}
                      </div>
                    </div>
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
        title="New LeadChain Webhook Pipeline"
        description="Requests must be signed with HMAC-SHA256 (x-leadchain-signature or x-hub-signature-256). Unsigned or tampered requests fail closed with HTTP 401."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Field label="Pipeline Name" htmlFor="lc-name" required>
            <Input
              id="lc-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Meta Q4 Lead Gen Form"
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Ad Platform" htmlFor="lc-platform" required>
              <Select
                id="lc-platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value as LeadChainPlatform)}
              >
                <option value="META_LEAD_ADS">Meta Lead Ads</option>
                <option value="GOOGLE_ADS">Google Ads Lead Form</option>
                <option value="LINKEDIN_LEAD_GEN">LinkedIn Lead Gen</option>
                <option value="CUSTOM_WEBHOOK">Custom HMAC Webhook</option>
              </Select>
            </Field>
            <Field label="Default Lead Owner" htmlFor="lc-owner">
              <Input
                id="lc-owner"
                value={defaultOwnerName}
                onChange={(e) => setDefaultOwnerName(e.target.value)}
                placeholder="SDR Queue"
              />
            </Field>
          </div>

          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="text-xs font-semibold text-foreground">JSON Payload Field Mapping</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label="Name Key" htmlFor="lc-map-name">
                <Input
                  id="lc-map-name"
                  value={nameField}
                  onChange={(e) => setNameField(e.target.value)}
                />
              </Field>
              <Field label="Email Key" htmlFor="lc-map-email">
                <Input
                  id="lc-map-email"
                  value={emailField}
                  onChange={(e) => setEmailField(e.target.value)}
                />
              </Field>
              <Field label="Phone Key" htmlFor="lc-map-phone">
                <Input
                  id="lc-map-phone"
                  value={phoneField}
                  onChange={(e) => setPhoneField(e.target.value)}
                />
              </Field>
              <Field label="Company Key" htmlFor="lc-map-company">
                <Input
                  id="lc-map-company"
                  value={companyField}
                  onChange={(e) => setCompanyField(e.target.value)}
                />
              </Field>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Provisioning..." : "Create Pipeline"}
            </Button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
