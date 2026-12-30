"use client";

import React, { useEffect, useState } from "react";
import { Building2, Calendar, History, Lock, Plus, Unlock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { AccountingAdvisorBanner } from "@/components/shared/AccountingAdvisorBanner";
import {
  formatDateShort,
  formatDateTimeShort,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface Period {
  id: string;
  name: string;
  status: string;
}

interface FiscalYearItem {
  id: string;
  code: string;
  startDate: string;
  endDate: string;
  isClosed: boolean;
  periods: Period[];
}

interface LockItem {
  id: string;
  scopeType: string;
  moduleKey: string | null;
  entityType: string | null;
  reason: string;
  isActive: boolean;
  lockedAt: string;
  period: Period | null;
  lockedBy: { fullName: string };
}

interface EditLogItem {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  version: number;
  reason: string | null;
  previousJson: unknown;
  nextJson: unknown;
  diffJson: unknown;
  createdAt: string;
  actor: { fullName: string; role: string } | null;
}

export default function LockingAuditPage() {
  const [periods, setPeriods] = useState<Period[]>([]);
  const [fiscalYears, setFiscalYears] = useState<FiscalYearItem[]>([]);
  const [locks, setLocks] = useState<LockItem[]>([]);
  const [logs, setLogs] = useState<EditLogItem[]>([]);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [fyDrawerOpen, setFyDrawerOpen] = useState(false);
  const [lockDrawerOpen, setLockDrawerOpen] = useState(false);

  const [scopeType, setScopeType] = useState<"PERIOD" | "MODULE" | "DOCUMENT">("PERIOD");
  const [periodId, setPeriodId] = useState("");
  const [moduleKey, setModuleKey] = useState("SALES");
  const [entityType, setEntityType] = useState("Voucher");
  const [entityId, setEntityId] = useState("");
  const [reason, setReason] = useState("Month-end books closed");

  const [fyCode, setFyCode] = useState("FY2027-28");
  const [fyStart, setFyStart] = useState("2027-04-01");
  const [fyEnd, setFyEnd] = useState("2028-03-31");
  const [expandedFyId, setExpandedFyId] = useState<string | null>(null);
  const [fyActionBusy, setFyActionBusy] = useState<string | null>(null);

  const [legalName, setLegalName] = useState("");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [msmeUdyamNumber, setMsmeUdyamNumber] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [watermarkText, setWatermarkText] = useState("");
  const [footerTerms, setFooterTerms] = useState("");
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [lRes, eRes, fRes, cRes] = await Promise.all([
        fetch("/api/governance/locks"),
        fetch("/api/governance/edit-logs"),
        fetch("/api/organization/fiscal-years"),
        fetch("/api/organization/companies"),
      ]);
      if (lRes.ok) {
        const ld = await lRes.json();
        setLocks(ld.locks ?? []);
        setPeriods(ld.periods ?? []);
        if (!periodId && ld.periods?.[0]) setPeriodId(ld.periods[0].id);
      }
      if (eRes.ok) {
        const ed = await eRes.json();
        setLogs(ed.logs ?? []);
      }
      if (fRes.ok) {
        const fd = await fRes.json();
        setFiscalYears(fd.fiscalYears ?? []);
      }
      if (cRes.ok) {
        const cd = await cRes.json();
        const org = cd.currentOrganization;
        if (org) {
          setLegalName(org.legalName ?? org.name ?? "");
          setGstin(org.gstin ?? "");
          setPan(org.pan ?? "");
          setMsmeUdyamNumber(org.msmeUdyamNumber ?? "");
          setLogoUrl(org.logoUrl ?? "");
          const prefs = (org.templatePrefsJson as Record<string, string> | null) ?? {};
          setWatermarkText(prefs.watermarkText ?? "");
          setFooterTerms(prefs.footerTerms ?? "");
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileNotice(null);
    setProfileError(false);
    setSubmitting(true);
    try {
      const res = await fetch("/api/organization/companies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_PROFILE",
          legalName,
          gstin,
          pan,
          msmeUdyamNumber,
          logoUrl,
          templatePrefsJson: { watermarkText, footerTerms },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setProfileNotice("Organization profile & print template preferences saved.");
      } else {
        setProfileError(true);
        setProfileNotice(data.error ?? "Failed to save profile.");
      }
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateFy(e: React.FormEvent) {
    e.preventDefault();
    setProfileNotice(null);
    setProfileError(false);
    setSubmitting(true);
    try {
      const res = await fetch("/api/organization/fiscal-years", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: fyCode, startDate: fyStart, endDate: fyEnd }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProfileError(true);
        setProfileNotice(data.error ?? "Failed to create fiscal year.");
        return;
      }
      setProfileNotice(`Created fiscal year ${fyCode} with monthly periods.`);
      setFyDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLock(e: React.FormEvent) {
    e.preventDefault();
    setProfileNotice(null);
    setProfileError(false);
    setSubmitting(true);
    try {
      const res = await fetch("/api/governance/locks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeType,
          periodId: scopeType === "PERIOD" ? periodId : undefined,
          moduleKey: scopeType === "MODULE" ? moduleKey : undefined,
          entityType: scopeType === "DOCUMENT" ? entityType : undefined,
          entityId: scopeType === "DOCUMENT" ? entityId : undefined,
          reason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProfileError(true);
        setProfileNotice(data.error ?? "Failed to apply lock.");
        return;
      }
      setProfileNotice(`Applied ${humanizeEnum(scopeType)} lock with MCA EditLog entry.`);
      setLockDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUnlock(lockId: string) {
    setProfileNotice(null);
    setProfileError(false);
    const res = await fetch("/api/governance/locks", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lockId, reason: "Reopened by authorized administrator" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setProfileError(true);
      setProfileNotice(data.error ?? "Failed to release lock.");
      return;
    }
    setProfileNotice("Lock released and logged to MCA EditLog.");
    await load();
  }

  async function handleToggleFiscalYearClose(fy: FiscalYearItem) {
    setFyActionBusy(fy.id);
    setProfileNotice(null);
    setProfileError(false);
    try {
      const res = await fetch("/api/organization/fiscal-years", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fiscalYearId: fy.id, isClosed: !fy.isClosed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileError(true);
        setProfileNotice(data.error ?? "Failed to update fiscal year status.");
        return;
      }
      setProfileNotice(
        `${fy.code} ${!fy.isClosed ? "closed" : "reopened"} and logged to permanent MCA EditLog.`
      );
      await load();
    } finally {
      setFyActionBusy(null);
    }
  }

  async function handlePeriodStatusChange(
    periodIdToUpdate: string,
    status: "OPEN" | "SOFT_LOCKED" | "CLOSED"
  ) {
    setFyActionBusy(periodIdToUpdate);
    setProfileNotice(null);
    setProfileError(false);
    try {
      const res = await fetch("/api/organization/fiscal-years", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ periodId: periodIdToUpdate, status }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileError(true);
        setProfileNotice(data.error ?? "Failed to update period status.");
        return;
      }
      setProfileNotice(`Updated period status to ${humanizeEnum(status)} with EditLog audit entry.`);
      await load();
    } finally {
      setFyActionBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company Profile, Fiscal Years & Audit Log"
        description="Maintain legal tax identifiers, print defaults, period/module locks, and the immutable MCA-style edit trail."
        actions={
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setFyDrawerOpen(true)}>
              <Calendar className="h-3.5 w-3.5" />
              Add Fiscal Year
            </Button>
            <Button type="button" size="sm" onClick={() => setLockDrawerOpen(true)}>
              <Lock className="h-3.5 w-3.5" />
              Apply Lock
            </Button>
          </>
        }
      />

      {profileNotice && (
        <div
          role={profileError ? "alert" : "status"}
          className={
            profileError
              ? "rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              : "rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {profileNotice}
        </div>
      )}

      <AccountingAdvisorBanner
        context="FISCAL_YEAR_CLOSE"
        payload={{
          fiscalYearCode: fiscalYears[0]?.code,
          isClosed: fiscalYears[0]?.isClosed,
          openPeriodsCount:
            fiscalYears[0]?.periods.filter((p) => p.status === "OPEN").length ?? undefined,
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-muted-foreground" />
            Company Tax Profile &amp; Print Template Defaults
          </CardTitle>
          <CardDescription>
            Applied automatically across compliance exports, purchase orders, and invoice PDFs
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Legal Entity Name" htmlFor="org-legal">
                <Input
                  id="org-legal"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                />
              </Field>
              <Field label="GSTIN / Tax Registration" htmlFor="org-gstin">
                <Input
                  id="org-gstin"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="PAN / Corporate ID" htmlFor="org-pan">
                <Input
                  id="org-pan"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="MSME UDYAM Number" htmlFor="org-msme">
                <Input
                  id="org-msme"
                  value={msmeUdyamNumber}
                  onChange={(e) => setMsmeUdyamNumber(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Field label="Logo URL (optional)" htmlFor="org-logo">
                <Input
                  id="org-logo"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://..."
                />
              </Field>
              <Field label="Print Watermark" htmlFor="org-wm">
                <Input
                  id="org-wm"
                  value={watermarkText}
                  onChange={(e) => setWatermarkText(e.target.value)}
                  placeholder="ORIGINAL"
                />
              </Field>
            </div>

            <Field label="Default Print Terms & Conditions" htmlFor="org-terms">
              <Input
                id="org-terms"
                value={footerTerms}
                onChange={(e) => setFooterTerms(e.target.value)}
                placeholder="Payment due within 30 days of invoice date."
              />
            </Field>

            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? "Saving..." : "Save Profile & Print Defaults"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle>Fiscal Years</CardTitle>
              <CardDescription>Shortcut: Alt+F2 to switch period</CardDescription>
            </div>
            <Button size="xs" variant="outline" onClick={() => setFyDrawerOpen(true)}>
              <Plus className="h-3 w-3" />
              Add FY
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : fiscalYears.length === 0 ? (
              <p className="text-xs text-muted-foreground">No fiscal years configured.</p>
            ) : (
              fiscalYears.map((fy) => {
                const isExpanded = expandedFyId === fy.id;
                return (
                  <div
                    key={fy.id}
                    className="space-y-2 rounded-md border border-border px-3 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-foreground">{fy.code}</span>
                        <div className="text-[11px] text-muted-foreground">
                          {formatDateShort(fy.startDate)} → {formatDateShort(fy.endDate)} ·{" "}
                          {fy.periods.length} periods
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={fy.isClosed ? "destructive" : "success"} dot>
                          {fy.isClosed ? "Closed" : "Active"}
                        </Badge>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={fyActionBusy === fy.id}
                          onClick={() => handleToggleFiscalYearClose(fy)}
                        >
                          {fy.isClosed ? (
                            <>
                              <Unlock className="h-3 w-3" />
                              Reopen FY
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" />
                              Close FY
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setExpandedFyId(isExpanded ? null : fy.id)}
                        >
                          {isExpanded ? "Hide Periods" : "Manage Periods"}
                        </Button>
                      </div>
                    </div>

                    {isExpanded && fy.periods.length > 0 && (
                      <div className="space-y-1.5 border-t border-border/70 pt-2">
                        {fy.periods.map((p) => (
                          <div
                            key={p.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 px-2.5 py-1.5"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-foreground">{p.name}</span>
                              <Badge variant={statusBadgeVariant(p.status)}>
                                {humanizeEnum(p.status)}
                              </Badge>
                            </div>
                            <Select
                              aria-label={`Status for ${p.name}`}
                              value={p.status}
                              disabled={fyActionBusy === p.id}
                              onChange={(e) =>
                                handlePeriodStatusChange(
                                  p.id,
                                  e.target.value as "OPEN" | "SOFT_LOCKED" | "CLOSED"
                                )
                              }
                              className="h-7 w-36 text-[11px]"
                            >
                              <option value="OPEN">Open</option>
                              <option value="SOFT_LOCKED">Soft Locked</option>
                              <option value="CLOSED">Closed</option>
                            </Select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle>Active &amp; Historical Locks</CardTitle>
              <CardDescription>Prevent postings in closed periods or modules</CardDescription>
            </div>
            <Button size="xs" variant="outline" onClick={() => setLockDrawerOpen(true)}>
              <Lock className="h-3 w-3" />
              Apply Lock
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : locks.length === 0 ? (
              <p className="text-xs text-muted-foreground">No locks applied yet.</p>
            ) : (
              locks.map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs"
                >
                  <div>
                    <div className="font-medium text-foreground">
                      {humanizeEnum(l.scopeType)}{" "}
                      {l.period
                        ? `(${l.period.name})`
                        : l.moduleKey
                        ? `(${humanizeEnum(l.moduleKey)})`
                        : l.entityType
                        ? `(${humanizeEnum(l.entityType)})`
                        : ""}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {l.reason} · By {l.lockedBy.fullName} · {formatDateTimeShort(l.lockedAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={l.isActive ? "destructive" : "secondary"} dot>
                      {l.isActive ? "Locked" : "Released"}
                    </Badge>
                    {l.isActive && (
                      <Button size="xs" variant="outline" onClick={() => handleUnlock(l.id)}>
                        <Unlock className="h-3 w-3" />
                        Unlock
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-muted-foreground" />
            MCA-Style Permanent Edit Log
          </CardTitle>
          <CardDescription>Click any entry to inspect immutable Before / After JSON diffs</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : logs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No edit log entries recorded yet.</p>
          ) : (
            logs.map((log) => (
              <div key={log.id} className="rounded-md border border-border p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedLogId((p) => (p === log.id ? null : log.id))}
                    className="flex flex-wrap items-center gap-2 text-left font-medium text-foreground hover:underline"
                  >
                    <Badge variant={statusBadgeVariant(log.action)}>
                      {humanizeEnum(log.action)}
                    </Badge>
                    <span>{humanizeEnum(log.entityType)}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {log.entityId.slice(0, 10)}…
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      v{log.version}
                    </span>
                  </button>
                  <span className="text-[11px] text-muted-foreground">
                    {log.actor
                      ? `${log.actor.fullName} (${humanizeEnum(log.actor.role)})`
                      : "System"}{" "}
                    · {formatDateTimeShort(log.createdAt)}
                  </span>
                </div>
                {log.reason && (
                  <div className="mt-1 text-[11px] text-muted-foreground">{log.reason}</div>
                )}
                {expandedLogId === log.id && (
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="erp-scroll overflow-x-auto rounded-md border border-border bg-muted/40 p-2.5">
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Previous
                      </div>
                      <pre className="font-mono text-[10px] text-foreground">
                        {JSON.stringify(log.previousJson ?? null, null, 2)}
                      </pre>
                    </div>
                    <div className="erp-scroll overflow-x-auto rounded-md border border-border bg-muted/40 p-2.5">
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Next
                      </div>
                      <pre className="font-mono text-[10px] text-foreground">
                        {JSON.stringify(log.nextJson ?? null, null, 2)}
                      </pre>
                    </div>
                    <div className="erp-scroll overflow-x-auto rounded-md border border-border bg-muted/40 p-2.5 sm:col-span-2 lg:col-span-1">
                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        Diff
                      </div>
                      <pre className="font-mono text-[10px] text-foreground">
                        {JSON.stringify(log.diffJson ?? null, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <SlideOver
        open={fyDrawerOpen}
        onClose={() => setFyDrawerOpen(false)}
        title="Add Fiscal Year"
        description="Creates an accounting fiscal year with monthly posting periods."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setFyDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-fy-form" size="sm" disabled={submitting}>
              {submitting ? "Adding..." : "Add Fiscal Year"}
            </Button>
          </>
        }
      >
        <form id="add-fy-form" onSubmit={handleCreateFy} className="space-y-4">
          <Field label="Fiscal Year Code" htmlFor="fy-code" required>
            <Input
              id="fy-code"
              value={fyCode}
              onChange={(e) => setFyCode(e.target.value)}
              placeholder="FY2027-28"
              className="font-mono"
              required
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Start Date" htmlFor="fy-start" required>
              <Input
                id="fy-start"
                type="date"
                value={fyStart}
                onChange={(e) => setFyStart(e.target.value)}
                required
              />
            </Field>
            <Field label="End Date" htmlFor="fy-end" required>
              <Input
                id="fy-end"
                type="date"
                value={fyEnd}
                onChange={(e) => setFyEnd(e.target.value)}
                required
              />
            </Field>
          </div>
        </form>
      </SlideOver>

      <SlideOver
        open={lockDrawerOpen}
        onClose={() => setLockDrawerOpen(false)}
        title="Create Record, Period, or Module Lock"
        description="Restrict edits and new postings until explicitly unlocked by an authorized admin."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setLockDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-lock-form" size="sm" disabled={submitting}>
              {submitting ? "Locking..." : "Apply Lock"}
            </Button>
          </>
        }
      >
        <form id="add-lock-form" onSubmit={handleLock} className="space-y-4">
          <Field label="Lock Scope" htmlFor="lock-scope">
            <Select
              id="lock-scope"
              value={scopeType}
              onChange={(e) => setScopeType(e.target.value as typeof scopeType)}
            >
              <option value="PERIOD">Period Lock</option>
              <option value="MODULE">Module Lock</option>
              <option value="DOCUMENT">Document Lock</option>
            </Select>
          </Field>

          {scopeType === "PERIOD" && (
            <Field label="Accounting Period" htmlFor="lock-period">
              <Select
                id="lock-period"
                value={periodId}
                onChange={(e) => setPeriodId(e.target.value)}
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({humanizeEnum(p.status)})
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {scopeType === "MODULE" && (
            <Field label="Module" htmlFor="lock-module">
              <Select
                id="lock-module"
                value={moduleKey}
                onChange={(e) => setModuleKey(e.target.value)}
              >
                <option value="SALES">Sales</option>
                <option value="PURCHASES">Purchases</option>
                <option value="BANKING">Banking</option>
                <option value="PAYROLL">Payroll</option>
              </Select>
            </Field>
          )}

          {scopeType === "DOCUMENT" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Entity Type" htmlFor="lock-etype">
                <Input
                  id="lock-etype"
                  value={entityType}
                  onChange={(e) => setEntityType(e.target.value)}
                  placeholder="Voucher"
                />
              </Field>
              <Field label="Entity ID" htmlFor="lock-eid">
                <Input
                  id="lock-eid"
                  value={entityId}
                  onChange={(e) => setEntityId(e.target.value)}
                  className="font-mono"
                />
              </Field>
            </div>
          )}

          <Field label="Lock Reason" htmlFor="lock-reason" required>
            <Input
              id="lock-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
