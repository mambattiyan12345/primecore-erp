"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Play, Plus, PowerOff, RefreshCw, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useErp } from "@/components/layout/ErpContext";
import { humanizeEnum, statusBadgeVariant } from "@/lib/ui/formatters";
import { TAX_REGIMES } from "@/lib/tax/regimes";
import type { SupportedTaxRegime } from "@/types/tax";

interface LobbyCompany {
  organizationId: string;
  name: string;
  baseCurrencyCode: string;
  activeTaxRegime: string;
  status: string;
  role: string;
  isCurrent: boolean;
  shutReason?: string | null;
}

export function CompanyShutLobby() {
  const { organization, user, setCompanyModalOpen } = useErp();
  const canCreateCompany = user.role === "OWNER" || user.role === "ADMIN";
  const [companies, setCompanies] = useState<LobbyCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/organization/companies")
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        setCompanies(Array.isArray(data.companies) ? data.companies : []);
      })
      .catch(() => {
        if (active) setError("Unable to load company list.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAction(orgId: string, action: "REOPEN" | "SWITCH" | "RESTORE") {
    setBusyId(orgId);
    setError(null);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, organizationId: orgId, switchImmediately: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Unable to open company.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Network error while opening company.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl py-8">
      <Card>
        <CardHeader className="border-b border-border/70 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                <PowerOff className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base">
                  Company Shut — Select or Re-open Company
                </CardTitle>
                <CardDescription>
                  &ldquo;{organization.name}&rdquo; is currently shut (<kbd className="font-mono text-[10px]">Ctrl+F3</kbd>). Zero accounting data was deleted — re-open it below or switch to another active company.
                </CardDescription>
              </div>
            </div>
            <Badge variant="warning" dot>
              Shut
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {error && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Your Accessible Companies
            </div>
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : (
              <div className="space-y-2">
                {companies.map((c) => {
                  const regimeLabel =
                    TAX_REGIMES[c.activeTaxRegime as SupportedTaxRegime]?.shortLabel ??
                    humanizeEnum(c.activeTaxRegime);
                  return (
                    <div
                      key={c.organizationId}
                      className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="truncate text-sm font-semibold text-foreground">
                            {c.name}
                          </span>
                          <Badge variant={statusBadgeVariant(c.status)} dot>
                            {humanizeEnum(c.status)}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {c.baseCurrencyCode} · {regimeLabel} · {humanizeEnum(c.role)}
                          {c.shutReason ? ` · ${c.shutReason}` : ""}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {c.status === "ACTIVE" && (
                          <Button
                            size="sm"
                            disabled={busyId === c.organizationId}
                            onClick={() => handleAction(c.organizationId, "SWITCH")}
                          >
                            <Play className="mr-1.5 h-3.5 w-3.5" />
                            Open Company
                          </Button>
                        )}
                        {c.status === "SHUT" &&
                          (c.role === "OWNER" || c.role === "ADMIN" ? (
                            <Button
                              size="sm"
                              variant={c.isCurrent ? "default" : "outline"}
                              disabled={busyId === c.organizationId}
                              onClick={() => handleAction(c.organizationId, "REOPEN")}
                            >
                              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                              Re-open
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              Admin/Owner required to re-open
                            </span>
                          ))}
                        {c.status === "ARCHIVED" &&
                          (c.role === "OWNER" || c.role === "ADMIN" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === c.organizationId}
                              onClick={() => handleAction(c.organizationId, "RESTORE")}
                            >
                              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
                              Restore Vault
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === c.organizationId}
                              onClick={() => handleAction(c.organizationId, "SWITCH")}
                            >
                              <Play className="mr-1.5 h-3.5 w-3.5" />
                              Inspect Vault
                            </Button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            {canCreateCompany ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCompanyModalOpen(true)}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Create New Company
              </Button>
            ) : (
              <span className="text-xs text-muted-foreground">
                Contact an Organization Owner or Admin to re-open or provision a company.
              </span>
            )}
            <Link
              href="/settings/companies"
              className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              Open Full Company Lifecycle Hub →
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
