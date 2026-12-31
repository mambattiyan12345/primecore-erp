"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import {
  Building2,
  Download,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Phone,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { QrMatrixSvg } from "@/components/suites/QrMatrixSvg";

interface PublicCardData {
  slug: string;
  fullName: string;
  jobTitle: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  websiteUrl: string | null;
  address: string | null;
  bio: string | null;
  socialLinks: Array<{ label: string; url: string }>;
  vcardDownloadUrl: string;
  organizationName: string;
}

export default function PublicTouchpointCardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [card, setCard] = useState<PublicCardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/touchpoint/${encodeURIComponent(slug)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.kind !== "TOUCHPOINT_CARD") {
        setError(data.error ?? "Digital business card unavailable.");
        return;
      }
      setCard(data.card);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-3 p-6">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-32 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error || !card) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardContent className="space-y-2 py-10">
            <div className="text-base font-semibold text-foreground">Card Not Found</div>
            <p className="text-xs text-muted-foreground">{error ?? "Digital card unavailable."}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const cardUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/p/card/${card.slug}`
      : `https://primecore.erp/p/card/${card.slug}`;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-5 p-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary dark:bg-primary/20 dark:text-indigo-300">
              {card.fullName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {card.fullName}
              </h1>
              {card.jobTitle && <p className="text-xs text-muted-foreground">{card.jobTitle}</p>}
              {card.companyName && (
                <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary">
                  <Building2 className="h-3.5 w-3.5" />
                  {card.companyName}
                </div>
              )}
            </div>
          </div>

          {card.bio && (
            <p className="rounded-lg border border-border bg-muted/40 p-3 text-center text-xs text-muted-foreground">
              {card.bio}
            </p>
          )}

          <div className="space-y-2 text-xs">
            {card.phone && (
              <a
                href={`tel:${card.phone.replace(/[^\d+\-().\s]/g, "").trim()}`}
                className="flex items-center gap-2.5 rounded-md border border-border bg-background px-3 py-2 text-foreground hover:bg-accent"
              >
                <Phone className="h-3.5 w-3.5 text-primary" />
                <span className="font-mono">{card.phone}</span>
              </a>
            )}
            {card.email && (
              <a
                href={`mailto:${encodeURIComponent(card.email.trim())}`}
                className="flex items-center gap-2.5 rounded-md border border-border bg-background px-3 py-2 text-foreground hover:bg-accent"
              >
                <Mail className="h-3.5 w-3.5 text-primary" />
                <span>{card.email}</span>
              </a>
            )}
            {card.websiteUrl && (
              <a
                href={card.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-foreground hover:bg-accent"
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="truncate">{card.websiteUrl}</span>
                </span>
                <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
              </a>
            )}
            {card.socialLinks.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {card.socialLinks.map((link, idx) => (
                  <a
                    key={`${link.label}-${idx}`}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
                  >
                    <span>{link.label}</span>
                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                  </a>
                ))}
              </div>
            )}
            {card.address && (
              <div className="flex items-center gap-2.5 rounded-md border border-border bg-muted/30 px-3 py-2 text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>{card.address}</span>
              </div>
            )}
          </div>

          <a
            href={card.vcardDownloadUrl}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Download className="h-4 w-4" />
            Save Contact (.vcf vCard)
          </a>

          <div className="flex flex-col items-center gap-2 border-t border-border pt-4">
            <QrMatrixSvg
              value={cardUrl}
              label={`Scannable QR for ${card.fullName}`}
              className="h-32 w-32"
            />
            <span className="text-[11px] text-muted-foreground">
              Scan to share · Verified by {card.organizationName}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
