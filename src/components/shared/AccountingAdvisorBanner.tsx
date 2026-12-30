"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldAlert,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  evaluateAccountingAdvisory,
  type AdvisoryContext,
  type AdvisoryItem,
  type AdvisorySeverity,
  type AdvisoryTeam,
} from "@/lib/accounting/advisor-engine";
import { useErp } from "@/components/layout/ErpContext";
import { cn } from "@/lib/utils";

interface AccountingAdvisorBannerProps {
  context: AdvisoryContext;
  payload: Record<string, unknown>;
  /** When true, debounces a live POST to /api/accounting/advisory to enrich with DB checks (period locks, duplicate refs, credit limits, stock, roster). */
  enableServerEnrichment?: boolean;
  onApplyFix?: (patch: Record<string, unknown>, item: AdvisoryItem) => void;
  defaultExpanded?: boolean;
  className?: string;
}

const TEAM_LABELS: Record<AdvisoryTeam, string> = {
  CA: "CA / Tax",
  LEGAL: "Legal",
  IT: "IT / Ops",
  UX: "UX",
};

function severityBadgeVariant(severity: AdvisorySeverity): "destructive" | "warning" | "secondary" {
  if (severity === "BLOCKER") return "destructive";
  if (severity === "WARNING") return "warning";
  return "secondary";
}

function severityLabel(severity: AdvisorySeverity): string {
  if (severity === "BLOCKER") return "Blocker";
  if (severity === "WARNING") return "Warning";
  return "Tip";
}

function SeverityIcon({ severity }: { severity: AdvisorySeverity }) {
  if (severity === "BLOCKER") {
    return <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />;
  }
  if (severity === "WARNING") {
    return (
      <AlertTriangle
        className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
        aria-hidden="true"
      />
    );
  }
  return <Info className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />;
}

export function AccountingAdvisorBanner({
  context,
  payload,
  enableServerEnrichment = true,
  onApplyFix,
  defaultExpanded,
  className,
}: AccountingAdvisorBannerProps) {
  const { activeTaxRegime, organization } = useErp();
  const payloadKey = useMemo(() => JSON.stringify(payload), [payload]);

  // Zero-latency local deterministic evaluation
  const localResult = useMemo(() => {
    const mapKey: Record<AdvisoryContext, string> = {
      VOUCHER: "voucher",
      SALES_INVOICE: "salesInvoice",
      VENDOR_BILL: "vendorBill",
      POS_SALE: "posSale",
      PAYROLL_RUN: "payrollRun",
      COMPANY_LIFECYCLE: "companyLifecycle",
      FISCAL_YEAR_CLOSE: "fiscalYearClose",
    };
    return evaluateAccountingAdvisory({
      context,
      regime: activeTaxRegime,
      currencyCode: organization.baseCurrencyCode,
      [mapKey[context]]: payload,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, activeTaxRegime, organization.baseCurrencyCode, payloadKey]);

  const [serverState, setServerState] = useState<{ key: string; items: AdvisoryItem[] } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const syncKey = `${context}|${activeTaxRegime}|${payloadKey}`;

  useEffect(() => {
    if (!enableServerEnrichment) {
      setServerState(null);
      setSyncing(false);
      return;
    }
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSyncing(true);
      try {
        const res = await fetch("/api/accounting/advisory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ context, payload }),
          signal: ctrl.signal,
        });
        if (res.ok && !ctrl.signal.aborted) {
          const data = await res.json();
          if (Array.isArray(data.items)) {
            setServerState({ key: syncKey, items: data.items });
          }
        }
      } catch {
        // Silently keep local deterministic advisories if offline/aborted
      } finally {
        if (!ctrl.signal.aborted) setSyncing(false);
      }
    }, 320);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey, enableServerEnrichment]);

  // Only merge server-enriched items matching the current payload key so Auto-Fixes & edits clear stale warnings immediately
  const items = useMemo(() => {
    if (!serverState || serverState.key !== syncKey) return localResult.items;
    const byId = new Map<string, AdvisoryItem>();
    for (const it of serverState.items) byId.set(it.id, it);
    for (const it of localResult.items) {
      if (!byId.has(it.id)) byId.set(it.id, it);
    }
    const rank: Record<AdvisorySeverity, number> = { BLOCKER: 0, WARNING: 1, TIP: 2 };
    return Array.from(byId.values()).sort((a, b) => rank[a.severity] - rank[b.severity]);
  }, [serverState, syncKey, localResult.items]);

  const counts = useMemo(() => {
    let blockers = 0;
    let warnings = 0;
    let tips = 0;
    for (const it of items) {
      if (it.severity === "BLOCKER") blockers += 1;
      else if (it.severity === "WARNING") warnings += 1;
      else tips += 1;
    }
    return { blockers, warnings, tips };
  }, [items]);

  const [expanded, setExpanded] = useState<boolean>(
    defaultExpanded ?? (counts.blockers > 0 || counts.warnings > 0)
  );
  const autoExpandedRef = useRef(false);

  useEffect(() => {
    if (defaultExpanded !== undefined) return;
    if (!autoExpandedRef.current && (counts.blockers > 0 || counts.warnings > 0)) {
      setExpanded(true);
      autoExpandedRef.current = true;
    }
  }, [counts.blockers, counts.warnings, defaultExpanded]);

  const borderTone =
    counts.blockers > 0
      ? "border-destructive/40 bg-destructive/5"
      : counts.warnings > 0
        ? "border-amber-500/40 bg-amber-500/5"
        : "border-border bg-card";

  return (
    <section
      aria-label="Real-Time Accounting & Compliance Advisor"
      className={cn("rounded-lg border transition-colors", borderTone, className)}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            Live CA &amp; Compliance Advisor
          </span>
          <span className="hidden text-[11px] text-muted-foreground sm:inline">
            What to Do &amp; What Not to Do
          </span>
          {syncing && (
            <span className="text-[10px] text-muted-foreground">(checking live controls…)</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {counts.blockers > 0 && (
            <Badge variant="destructive" className="tabular-nums">
              {counts.blockers} Blocker{counts.blockers === 1 ? "" : "s"}
            </Badge>
          )}
          {counts.warnings > 0 && (
            <Badge variant="warning" className="tabular-nums">
              {counts.warnings} Warning{counts.warnings === 1 ? "" : "s"}
            </Badge>
          )}
          {counts.tips > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {counts.tips} Tip{counts.tips === 1 ? "" : "s"}
            </Badge>
          )}
          {items.length === 0 && (
            <Badge variant="success" dot>
              All Checks Clear
            </Badge>
          )}
          {expanded ? (
            <ChevronUp className="ml-1 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronDown className="ml-1 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-border/70 px-3.5 py-3">
          {items.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>
                No statutory blockers or accounting risks detected for this entry.
              </span>
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="space-y-2 rounded-md border border-border bg-card p-3 text-xs shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <SeverityIcon severity={item.severity} />
                    <span className="font-semibold text-foreground">{item.title}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={severityBadgeVariant(item.severity)}>
                      {severityLabel(item.severity)}
                    </Badge>
                    <Badge variant="outline">{TEAM_LABELS[item.team]}</Badge>
                    {item.autoFix && onApplyFix && (
                      <Button
                        type="button"
                        size="xs"
                        variant={item.severity === "BLOCKER" ? "default" : "outline"}
                        onClick={() => onApplyFix(item.autoFix!.patch, item)}
                      >
                        <Wrench className="h-3 w-3" />
                        {item.autoFix.label}
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <div className="flex items-start gap-2 rounded-md border border-emerald-600/20 bg-emerald-500/10 px-2.5 py-2 text-emerald-900 dark:border-emerald-400/20 dark:text-emerald-200">
                    <CheckCircle2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider">
                        What to Do
                      </div>
                      <p className="mt-0.5 leading-relaxed">{item.whatToDo}</p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 rounded-md border border-destructive/20 bg-destructive/10 px-2.5 py-2 text-red-900 dark:border-destructive/30 dark:text-red-200">
                    <XCircle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider">
                        What NOT to Do
                      </div>
                      <p className="mt-0.5 leading-relaxed">{item.whatNotToDo}</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2 py-0.5 font-mono text-[10px]">
                    {item.citation}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
