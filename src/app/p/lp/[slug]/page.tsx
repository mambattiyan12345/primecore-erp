"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WebBlockRenderer } from "@/components/suites/WebBlockRenderer";
import { humanizeEnum } from "@/lib/ui/formatters";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

interface PublicLpAsset {
  slug: string;
  title: string;
  utmSource: string | null;
  blocks: WebBuilderBlock[];
  linkClicks: Record<string, number>;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicLandingPagePortal({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [asset, setAsset] = useState<PublicLpAsset | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/web/${encodeURIComponent(slug)}?kind=LANDING_PAGE`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Landing page not found.");
        return;
      }
      setAsset(data.asset);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleLinkClick = useCallback(
    (linkId: string) => {
      if (asset?.isLocked) return;
      fetch(`/api/public/web/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedKind: "LANDING_PAGE", action: "CLICK", linkId }),
      }).catch(() => {});
    },
    [asset?.isLocked, slug]
  );

  const handleLeadSubmit = useCallback(
    async (payload: {
      name: string;
      email: string;
      phone?: string;
      companyName?: string;
      notes?: string;
      consentGiven: boolean;
      honeypot: string;
    }) => {
      const utmCampaign =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("utm_campaign")
          : null;
      const res = await fetch(`/api/public/web/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedKind: "LANDING_PAGE",
          action: "LEAD_CAPTURE",
          name: payload.name,
          email: payload.email,
          phone: payload.phone,
          companyName: payload.companyName,
          notes: payload.notes,
          utmCampaign: utmCampaign ?? asset?.utmSource ?? undefined,
          consentGiven: payload.consentGiven,
          _hp: payload.honeypot,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error ?? "Submission failed." };
      return { ok: true, message: `Thank you! Tracked as Lead ${data.leadNumber}.` };
    },
    [asset?.utmSource, slug]
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-background p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  if (notFoundErr || !asset) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold">Landing Page Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 text-foreground sm:py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="text-center">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {asset.organizationName}
          </div>
          <h1 className="sr-only">{asset.title}</h1>
        </div>

        {asset.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {asset.organizationName} is currently{" "}
              {humanizeEnum(asset.organizationStatus)}.
            </div>
          </div>
        )}

        <WebBlockRenderer
          blocks={asset.blocks}
          organizationName={asset.organizationName}
          isLocked={asset.isLocked}
          linkClicks={asset.linkClicks}
          onLinkClick={handleLinkClick}
          onLeadSubmit={handleLeadSubmit}
        />
      </div>
    </div>
  );
}
