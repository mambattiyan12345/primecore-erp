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

interface LockItem {
  id: string;
  scopeType: string;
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
  diffJson: unknown;
  createdAt: string;
  actor: { fullName: string; role: string } | null;
}

export default function LockingAuditPage() {
  const [periods, setPeriods] = useState<Period[]>([]);
  const [locks, setLocks] = useState<LockItem[]>([]);
  const [logs, setLogs] = useState<EditLogItem[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [reason, setReason] = useState("Month-end books closed");

  async function load() {
    const [lRes, eRes] = await Promise.all([
      fetch("/api/governance/locks"),
      fetch("/api/governance/edit-logs"),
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
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleLockPeriod(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/governance/locks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scopeType: "PERIOD",
        periodId,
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
      <h1 className="text-xl font-bold">Period Locking & Permanent MCA Edit Log</h1>

      <Card>
        <CardHeader>
          <CardTitle>Lock Accounting Period</CardTitle>
          <CardDescription>Prevents backdated voucher creation or modification</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleLockPeriod} className="grid gap-3 md:grid-cols-3">
            <Select value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.status})
                </option>
              ))}
            </Select>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
            <Button type="submit">Lock Period</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Active & Historical Locks</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {locks.map((l) => (
            <div key={l.id} className="flex items-center justify-between rounded border p-2.5">
              <div>
                <div className="font-semibold">
                  {l.scopeType} {l.period ? `(${l.period.name})` : ""} — {l.reason}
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
          <CardDescription>Immutable versioned history of every create, edit, post, lock, and approval</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {logs.map((log) => (
            <div key={log.id} className="rounded border p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold">
                  [{log.action}] {log.entityType} ({log.entityId.slice(0, 10)}…) • v{log.version}
                </span>
                <span className="text-muted-foreground">
                  {log.actor ? `${log.actor.fullName} (${log.actor.role})` : "System"} •{" "}
                  {log.createdAt.slice(0, 19).replace("T", " ")}
                </span>
              </div>
              {log.reason && <div className="mt-1 text-muted-foreground">{log.reason}</div>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
