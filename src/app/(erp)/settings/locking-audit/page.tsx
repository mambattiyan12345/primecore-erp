"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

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

  const [scopeType, setScopeType] = useState<"PERIOD" | "MODULE" | "DOCUMENT">("PERIOD");
  const [periodId, setPeriodId] = useState("");
  const [moduleKey, setModuleKey] = useState("SALES");
  const [entityType, setEntityType] = useState("Voucher");
  const [entityId, setEntityId] = useState("");
  const [reason, setReason] = useState("Month-end books closed");

  const [fyCode, setFyCode] = useState("FY2027-28");
  const [fyStart, setFyStart] = useState("2027-04-01");
  const [fyEnd, setFyEnd] = useState("2028-03-31");

  const [legalName, setLegalName] = useState("");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [msmeUdyamNumber, setMsmeUdyamNumber] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [watermarkText, setWatermarkText] = useState("");
  const [footerTerms, setFooterTerms] = useState("");
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  async function load() {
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileNotice(null);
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
    setProfileNotice(res.ok ? "Organization profile & print template preferences saved." : "Failed to save profile.");
    await load();
  }

  async function handleCreateFy(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/organization/fiscal-years", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: fyCode, startDate: fyStart, endDate: fyEnd }),
    });
    await load();
  }

  async function handleLock(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/governance/locks", {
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
    await load();
  }

  async function handleUnlock(lockId: string) {
    await fetch("/api/governance/locks", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lockId, reason: "Reopened by authorized administrator" }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Company Profile, Fiscal Years, Locks & MCA Edit Log</h1>

      <Card>
        <CardHeader>
          <CardTitle>Company Tax Profile, MSME UDYAM & Print Template Defaults</CardTitle>
          <CardDescription>Auto-applied across GST/Compliance exports and Purchase Order / Invoice templates</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveProfile} className="grid gap-3 md:grid-cols-3 text-xs">
            <Input placeholder="Legal Name" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
            <Input placeholder="GSTIN / Tax Registration" value={gstin} onChange={(e) => setGstin(e.target.value)} />
            <Input placeholder="PAN / Corporate ID" value={pan} onChange={(e) => setPan(e.target.value)} />
            <Input placeholder="MSME UDYAM Number" value={msmeUdyamNumber} onChange={(e) => setMsmeUdyamNumber(e.target.value)} />
            <Input placeholder="Logo URL (optional)" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} />
            <Input placeholder="Print Watermark (e.g. ORIGINAL)" value={watermarkText} onChange={(e) => setWatermarkText(e.target.value)} />
            <Input className="md:col-span-2" placeholder="Default Print Terms & Conditions" value={footerTerms} onChange={(e) => setFooterTerms(e.target.value)} />
            <Button type="submit">Save Profile & Print Defaults</Button>
          </form>
          {profileNotice && <div className="mt-2 text-xs text-primary">{profileNotice}</div>}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Fiscal Years (Alt+F2)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <form onSubmit={handleCreateFy} className="grid gap-2 grid-cols-4">
              <Input value={fyCode} onChange={(e) => setFyCode(e.target.value)} placeholder="FY2027-28" required />
              <Input type="date" value={fyStart} onChange={(e) => setFyStart(e.target.value)} required />
              <Input type="date" value={fyEnd} onChange={(e) => setFyEnd(e.target.value)} required />
              <Button type="submit">Add FY</Button>
            </form>
            {fiscalYears.map((fy) => (
              <div key={fy.id} className="flex items-center justify-between rounded border px-3 py-2">
                <span>
                  <strong>{fy.code}</strong> ({fy.startDate.slice(0, 10)} → {fy.endDate.slice(0, 10)}) • {fy.periods.length} periods
                </span>
                <Badge variant={fy.isClosed ? "destructive" : "success"}>{fy.isClosed ? "CLOSED" : "ACTIVE"}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Create Record / Period / Module Lock</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLock} className="space-y-2 text-xs">
              <div className="grid gap-2 md:grid-cols-2">
                <Select value={scopeType} onChange={(e) => setScopeType(e.target.value as typeof scopeType)}>
                  <option value="PERIOD">PERIOD Lock</option>
                  <option value="MODULE">MODULE Lock</option>
                  <option value="DOCUMENT">DOCUMENT Lock</option>
                </Select>
                {scopeType === "PERIOD" && (
                  <Select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
                    {periods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.status})
                      </option>
                    ))}
                  </Select>
                )}
                {scopeType === "MODULE" && (
                  <Select value={moduleKey} onChange={(e) => setModuleKey(e.target.value)}>
                    <option value="SALES">SALES</option>
                    <option value="PURCHASES">PURCHASES</option>
                    <option value="BANKING">BANKING</option>
                    <option value="PAYROLL">PAYROLL</option>
                  </Select>
                )}
                {scopeType === "DOCUMENT" && (
                  <Input placeholder="Entity ID" value={entityId} onChange={(e) => setEntityId(e.target.value)} />
                )}
              </div>
              {scopeType === "DOCUMENT" && (
                <Input placeholder="Entity Type (e.g. Voucher)" value={entityType} onChange={(e) => setEntityType(e.target.value)} />
              )}
              <div className="flex gap-2">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
                <Button type="submit">Apply Lock</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Active & Historical Locks</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {locks.map((l) => (
            <div key={l.id} className="flex items-center justify-between rounded border p-2.5">
              <div>
                <div className="font-semibold">
                  {l.scopeType} {l.period ? `(${l.period.name})` : l.moduleKey ? `(${l.moduleKey})` : l.entityType ?? ""} — {l.reason}
                </div>
                <div className="text-muted-foreground">
                  By {l.lockedBy.fullName} at {l.lockedAt.slice(0, 19).replace("T", " ")}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={l.isActive ? "destructive" : "outline"}>
                  {l.isActive ? "LOCKED" : "RELEASED"}
                </Badge>
                {l.isActive && (
                  <Button size="sm" variant="outline" onClick={() => handleUnlock(l.id)}>
                    Unlock
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>MCA-Style Permanent Edit Log</CardTitle>
          <CardDescription>Click any entry to inspect immutable Before / After JSON diffs</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {logs.map((log) => (
            <div key={log.id} className="rounded border p-2.5">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setExpandedLogId((p) => (p === log.id ? null : log.id))}
                  className="font-semibold text-left hover:underline"
                >
                  [{log.action}] {log.entityType} ({log.entityId.slice(0, 10)}…) • v{log.version}
                </button>
                <span className="text-muted-foreground">
                  {log.actor ? `${log.actor.fullName} (${log.actor.role})` : "System"} •{" "}
                  {log.createdAt.slice(0, 19).replace("T", " ")}
                </span>
              </div>
              {log.reason && <div className="mt-1 text-muted-foreground">{log.reason}</div>}
              {expandedLogId === log.id && (
                <div className="mt-2 grid gap-2 md:grid-cols-3 font-mono text-[10px]">
                  <div className="rounded bg-muted/40 p-2 overflow-x-auto">
                    Previous: {JSON.stringify(log.previousJson ?? null)}
                  </div>
                  <div className="rounded bg-muted/40 p-2 overflow-x-auto">
                    Next: {JSON.stringify(log.nextJson ?? null)}
                  </div>
                  <div className="rounded bg-muted/40 p-2 overflow-x-auto">
                    Diff: {JSON.stringify(log.diffJson ?? null)}
                  </div>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
