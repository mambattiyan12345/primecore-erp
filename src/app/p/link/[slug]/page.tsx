"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WebBlockRenderer } from "@/components/suites/WebBlockRenderer";
import { humanizeEnum } from "@/lib/ui/formatters";
import type { WebBuilderBlock } from "@/lib/suites/marketing-suite-service";

interface PublicLinkHub {
  slug: string;
  title: string;
  blocks: WebBuilderBlock[];
  linkClicks: Record<string, number>;
  organizationName: string;
  organizationStatus: string;
  isLocked: boolean;
}

export default function PublicLinkthreadPortalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [hub, setHub] = useState<PublicLinkHub | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundErr, setNotFoundErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/web/${encodeURIComponent(slug)}?kind=LINKTHREAD`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotFoundErr(data.error ?? "Bio link hub not found.");
        return;
      }
      setHub(data.asset);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleLinkClick = useCallback(
    (linkId: string) => {
      if (hub?.isLocked) return;
      fetch(`/api/public/web/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedKind: "LINKTHREAD", action: "CLICK", linkId }),
      }).catch(() => {});
    },
    [hub?.isLocked, slug]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="mx-auto h-6 w-40" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (notFoundErr || !hub) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="py-10 space-y-2">
            <div className="text-base font-semibold">Link Hub Unavailable</div>
            <p className="text-xs text-muted-foreground">{notFoundErr ?? "Not found."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-md space-y-4">
        <div className="text-center text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {hub.organizationName}
        </div>
        <h1 className="sr-only">{hub.title}</h1>

        {hub.isLocked && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Company Locked (423):</strong> {hub.organizationName} is currently{" "}
              {humanizeEnum(hub.organizationStatus)}.
            </div>
          </div>
        )}

        <WebBlockRenderer
          blocks={hub.blocks}
          organizationName={hub.organizationName}
          isLocked={hub.isLocked}
          linkClicks={hub.linkClicks}
          onLinkClick={handleLinkClick}
        />
      </div>
    </div>
  );
}
