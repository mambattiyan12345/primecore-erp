"use client";

import React, { use, useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Lock, QrCode, ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { humanizeEnum } from "@/lib/ui/formatters";

interface PublicQrData {
  slug: string;
  title: string;
  targetUrl: string;
  campaignTag: string | null;
  description: string | null;
  scanCount: number;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicTouchpointQrPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [qr, setQr] = useState<PublicQrData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const trackedSlugRef = useRef<string | null>(null);

  const loadAndTrack = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/touchpoint/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.kind !== "TOUCHPOINT_QR") {
        setError(data.error ?? "Dynamic QR link is unavailable or blocked.");
        return;
      }
      const nextQr: PublicQrData = data.qr;
      setQr(nextQr);

      // Record scan count once per visit only when organization is ACTIVE (POST enforces 423 Locked otherwise)
      if (!nextQr.isLocked && trackedSlugRef.current !== slug) {
        trackedSlugRef.current = slug;
        const trackRes = await fetch(`/api/public/touchpoint/${encodeURIComponent(slug)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (trackRes.ok) {
          const tracked = await trackRes.json().catch(() => ({}));
          if (tracked.qr?.scanCount) {
            setQr((prev) => (prev ? { ...prev, scanCount: tracked.qr.scanCount } : prev));
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadAndTrack();
  }, [loadAndTrack]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error || !qr) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">QR Redirect Unavailable</div>
            <p className="text-xs text-muted-foreground">{error ?? "Link not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-5 p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary dark:bg-primary/20 dark:text-indigo-300">
            <QrCode className="h-6 w-6" />
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Verified Dynamic QR · {qr.organizationName}
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{qr.title}</h1>
            {qr.campaignTag && (
              <Badge variant="outline" className="text-[10px]">
                {qr.campaignTag}
              </Badge>
            )}
          </div>

          {qr.isLocked && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-left text-xs text-destructive"
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Organization is {humanizeEnum(qr.organizationStatus)} (423 Locked); scan analytics are paused.
              </span>
            </div>
          )}

          <div className="rounded-lg border border-border bg-muted/40 p-3 text-left text-xs">
            <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Verified Destination URL
            </div>
            <div className="mt-1 break-all font-mono text-xs text-foreground">{qr.targetUrl}</div>
          </div>

          <a
            href={qr.targetUrl}
            rel="noopener noreferrer"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            Continue to Destination
            <ExternalLink className="h-4 w-4" />
          </a>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span className="tabular-nums">
              Protected URL redirect · {qr.scanCount} recorded scan(s)
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
