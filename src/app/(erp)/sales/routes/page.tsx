"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function SalesRoutesPage() {
  const [routes, setRoutes] = useState<Array<{ id: string; code: string; name: string; regionName: string; salespersonName: string | null; _count: { plans: number } }>>([]);
  const [plans, setPlans] = useState<Array<{ id: string; planDate: string; targetVisits: number; actualVisits: number; collectedAmt: string; status: string; route: { code: string; name: string; regionName: string } }>>([]);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [regionName, setRegionName] = useState("South Zone");
  const [salespersonName, setSalespersonName] = useState("Arjun Mehta");

  const [selRouteId, setSelRouteId] = useState("");
  const [planDate, setPlanDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetVisits, setTargetVisits] = useState("12");
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/sales/routes");
    if (res.ok) {
      const d = await res.json();
      setRoutes(d.routes ?? []);
      setPlans(d.plans ?? []);
      if (!selRouteId && d.routes?.[0]) setSelRouteId(d.routes[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateRoute(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/sales/routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ROUTE", code, name, regionName, salespersonName }),
    });
    if (res.ok) {
      setCode("");
      setName("");
      setMessage("Sales Route created.");
      await load();
    }
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/sales/routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "JOURNEY_PLAN", routeId: selRouteId, planDate, targetVisits: Number(targetVisits) || 10 }),
    });
    if (res.ok) {
      setMessage("Beat Journey Plan scheduled.");
      await load();
    }
  }

  async function handleCheckIn(planId: string, target: number) {
    const res = await fetch("/api/sales/routes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planId, actualVisits: target, collectedAmt: "45000", status: "COMPLETED" }),
    });
    if (res.ok) {
      setMessage("Beat visits & field collections synced.");
      await load();
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Field Sales Routes, Beat Planning & Collections</h1>
        <p className="text-xs text-muted-foreground">Zoho ERP Distribution & Field Force territory management</p>
      </div>

      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Define Sales Beat / Route</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreateRoute} className="grid grid-cols-2 gap-2">
              <Input required placeholder="RT-SOUTH-01" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Chennai Industrial Corridor" value={name} onChange={(e) => setName(e.target.value)} />
              <Input required placeholder="Region" value={regionName} onChange={(e) => setRegionName(e.target.value)} />
              <div className="flex gap-2">
                <Input placeholder="Field Rep" value={salespersonName} onChange={(e) => setSalespersonName(e.target.value)} />
                <Button type="submit">Add Route</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Schedule Journey Plan</CardTitle>
            <CardDescription>Assign daily outlet visits & track field collections</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreatePlan} className="grid grid-cols-3 gap-2">
              <Select value={selRouteId} onChange={(e) => setSelRouteId(e.target.value)}>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
              </Select>
              <Input type="date" value={planDate} onChange={(e) => setPlanDate(e.target.value)} />
              <div className="flex gap-2">
                <Input value={targetVisits} onChange={(e) => setTargetVisits(e.target.value)} placeholder="Visits" />
                <Button type="submit" disabled={!selRouteId}>Schedule</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Territory Routes</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {routes.map((r) => (
              <div key={r.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{r.code}</strong> — {r.name} ({r.regionName})</span>
                <span className="text-muted-foreground">{r.salespersonName ?? "Unassigned"} • {r._count.plans} plans</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Journey Plans & Beat Check-Ins</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {plans.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded border p-2.5">
                <div>
                  <div className="font-semibold">{p.route.code} • {p.planDate.slice(0, 10)}</div>
                  <div className="text-muted-foreground">
                    Visits: {p.actualVisits}/{p.targetVisits} | Collected: {p.collectedAmt}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={p.status === "COMPLETED" ? "success" : "warning"}>{p.status}</Badge>
                  {p.status !== "COMPLETED" && (
                    <Button size="sm" variant="outline" onClick={() => handleCheckIn(p.id, p.targetVisits)}>
                      Complete Beat
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
