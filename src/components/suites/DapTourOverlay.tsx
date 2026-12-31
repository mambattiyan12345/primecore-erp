"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/input";
import { useErp } from "@/components/layout/ErpContext";
import { cn } from "@/lib/utils";

export interface DapStepItem {
  id: string;
  title: string;
  body: string;
  routeHref: string;
  targetHint?: string;
}

export interface DapTourAsset {
  id: string;
  slug: string;
  title: string;
  isPublished: boolean;
  contentJson?: {
    targetRoute?: string;
    description?: string;
    audienceRole?: string;
    steps?: DapStepItem[];
  } | null;
}

function readDoneTourIds(orgId: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(`primecore_dap_done_${orgId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function persistDoneTourId(orgId: string, tourId: string) {
  if (typeof window === "undefined") return;
  try {
    const next = readDoneTourIds(orgId);
    next.add(tourId);
    window.localStorage.setItem(
      `primecore_dap_done_${orgId}`,
      JSON.stringify(Array.from(next))
    );
  } catch {
    // ignore storage quota errors
  }
}

function isSafeInternalRoute(href?: string | null): href is string {
  return Boolean(href && /^\/(?!\/)/.test(href));
}

export function DapTourOverlay() {
  const { organization, uxMode, user } = useErp();
  const pathname = usePathname();
  const router = useRouter();

  const [tours, setTours] = useState<DapTourAsset[]>([]);
  const [activeTourId, setActiveTourId] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);

  const loadTours = useCallback(async () => {
    try {
      const res = await fetch("/api/suites/sales-ops?kind=DAP_TOUR&activeOnly=true");
      if (!res.ok) return;
      const data = await res.json();
      setTours(Array.isArray(data.tours) ? data.tours : []);
    } catch {
      // Non-blocking overlay: never interrupt ERP shell
    }
  }, []);

  useEffect(() => {
    loadTours();
  }, [loadTours, organization.id]);

  const sendTelemetry = useCallback((tourId: string, event: "START" | "COMPLETE" | "DISMISS") => {
    fetch("/api/suites/sales-ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "DAP_TELEMETRY", tourId, event }),
    }).catch(() => {});
  }, []);

  // Listen for on-demand launch events from /sales/dap
  useEffect(() => {
    function handleLaunch(ev: Event) {
      const detail = (ev as CustomEvent<{ tourId?: string; tour?: DapTourAsset }>).detail;
      if (detail?.tour) {
        setTours((prev) =>
          prev.some((t) => t.id === detail.tour!.id) ? prev : [detail.tour!, ...prev]
        );
        setActiveTourId(detail.tour.id);
        setStepIndex(0);
        sendTelemetry(detail.tour.id, "START");
        const firstHref = detail.tour.contentJson?.steps?.[0]?.routeHref;
        if (isSafeInternalRoute(firstHref) && firstHref !== pathname) {
          router.push(firstHref);
        }
        return;
      }
      if (detail?.tourId) {
        const found = tours.find((t) => t.id === detail.tourId);
        if (found) {
          setActiveTourId(found.id);
          setStepIndex(0);
          sendTelemetry(found.id, "START");
          const firstHref = found.contentJson?.steps?.[0]?.routeHref;
          if (isSafeInternalRoute(firstHref) && firstHref !== pathname) {
            router.push(firstHref);
          }
        } else {
          loadTours();
        }
      }
    }
    window.addEventListener("primecore:start-dap-tour", handleLaunch);
    return () => window.removeEventListener("primecore:start-dap-tour", handleLaunch);
  }, [tours, pathname, router, sendTelemetry, loadTours]);

  // Auto-surface matching published tour when visiting targetRoute (only once per user browser)
  useEffect(() => {
    if (organization.status === "SHUT") return;
    if (activeTourId || tours.length === 0) return;
    if (pathname === "/sales/dap") return;
    const doneIds = readDoneTourIds(organization.id);
    const match = tours.find((t) => {
      if (doneIds.has(t.id)) return false;
      const targetRoute = t.contentJson?.targetRoute;
      const role = t.contentJson?.audienceRole;
      const roleOk = !role || role === "ALL" || role === user.role;
      const steps = t.contentJson?.steps ?? [];
      return Boolean(targetRoute && targetRoute === pathname && roleOk && steps.length > 0);
    });
    if (match) {
      setActiveTourId(match.id);
      setStepIndex(0);
      sendTelemetry(match.id, "START");
    }
  }, [activeTourId, tours, pathname, organization.id, organization.status, user.role, sendTelemetry]);

  const activeTour = useMemo(
    () => tours.find((t) => t.id === activeTourId) ?? null,
    [tours, activeTourId]
  );
  const steps = activeTour?.contentJson?.steps ?? [];
  const currentStep = steps[stepIndex] ?? null;

  if (organization.status === "SHUT" || !activeTour || !currentStep) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= steps.length - 1;

  function handleDismiss() {
    if (!activeTour) return;
    persistDoneTourId(organization.id, activeTour.id);
    sendTelemetry(activeTour.id, "DISMISS");
    setActiveTourId(null);
    setStepIndex(0);
  }

  function handleComplete() {
    if (!activeTour) return;
    persistDoneTourId(organization.id, activeTour.id);
    sendTelemetry(activeTour.id, "COMPLETE");
    setActiveTourId(null);
    setStepIndex(0);
  }

  function goToStep(nextIdx: number) {
    if (nextIdx < 0 || nextIdx >= steps.length) return;
    setStepIndex(nextIdx);
    const targetHref = steps[nextIdx]?.routeHref;
    if (isSafeInternalRoute(targetHref) && targetHref !== pathname) {
      router.push(targetHref);
    }
  }

  return (
    <div
      role="dialog"
      aria-label={`Product walkthrough: ${activeTour.title}`}
      className={cn(
        "no-print fixed right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl",
        uxMode === "POWER" ? "bottom-11" : "bottom-5"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary dark:bg-primary/20 dark:text-indigo-300">
            <Compass className="h-4 w-4" />
          </div>
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Guided Walkthrough
            </div>
            <div className="text-xs font-semibold text-foreground">{activeTour.title}</div>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 shrink-0"
          onClick={handleDismiss}
          aria-label="Dismiss walkthrough"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">{currentStep.title}</span>
          <Badge variant="outline" className="font-mono text-[10px] tabular-nums">
            Step {stepIndex + 1} / {steps.length}
          </Badge>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">{currentStep.body}</p>
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
          <span className="font-mono text-foreground">{currentStep.routeHref}</span>
          {currentStep.targetHint && (
            <>
              <span>·</span>
              <span>Focus: {currentStep.targetHint}</span>
            </>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={handleDismiss}
          className="text-muted-foreground"
        >
          Skip Tour
        </Button>
        <div className="flex items-center gap-1.5">
          {!isFirst && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => goToStep(stepIndex - 1)}
            >
              <ArrowLeft className="h-3 w-3" />
              Back
            </Button>
          )}
          {isLast ? (
            <Button type="button" size="xs" onClick={handleComplete}>
              <CheckCircle2 className="h-3 w-3" />
              Finish
            </Button>
          ) : (
            <Button type="button" size="xs" onClick={() => goToStep(stepIndex + 1)}>
              Next
              <ArrowRight className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
