"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function AnomaliesForecastPage() {
  const [alerts, setAlerts] = useState<Array<{ id: string; ruleCode: string; severity: string; message: string; isResolved: boolean }>>([]);
  const [forecasts, setForecasts] = useState<Array<{ id: string; horizonDays: number; openingCash: string; projectedInflow: string; projectedOutflow: string; projectedClosing: string; lines: Array<{ id: string; bucketLabel: string; inflowAmount: string; outflowAmount: string; netCashflow: string }> }>>([]);

  async function load() {
    const res = await fetch("/api/intelligence");
    if (res.ok) {
      const data = await res.json();
      setAlerts(data.alerts ?? []);
      setForecasts(data.forecasts ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleScan() {
    await fetch("/api/intelligence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "ANOMALY_SCAN" }),
    });
    await load();
  }

  async function handleResolve(alertId: string) {
    await fetch("/api/intelligence", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alertId, isResolved: true }),
    });
    await load();
  }

  async function handleForecast() {
    await fetch("/api/intelligence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "FORECAST", horizonDays: 90 }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Deterministic Anomaly Engine & Cashflow Forecasting</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleScan}>Run Anomaly Scan</Button>
          <Button onClick={handleForecast}>Generate 90-Day Forecast</Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Detected Anomalies</CardTitle>
            <CardDescription>Weekend journals, duplicate vendor invoices, 3-way variances & low stock</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {alerts.length === 0 ? (
              <p className="text-muted-foreground">No active anomalies detected.</p>
            ) : (
              alerts.map((a) => (
                <div key={a.id} className="rounded border p-2.5">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{a.ruleCode}</span>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={a.isResolved ? "success" : a.severity === "CRITICAL" || a.severity === "HIGH" ? "destructive" : "warning"}>
                        {a.isResolved ? "RESOLVED" : a.severity}
                      </Badge>
                      {!a.isResolved && (
                        <Button size="sm" variant="outline" onClick={() => handleResolve(a.id)}>
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="mt-1 text-muted-foreground">{a.message}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>90-Day Liquidity Forecast</CardTitle>
            <CardDescription>Combines Bank Balances, AR/AP Due Dates & Payroll Averages</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {forecasts[0] && (
              <>
                <div className="grid grid-cols-2 gap-2 rounded border p-2.5">
                  <div>Opening Cash: <strong>{forecasts[0].openingCash}</strong></div>
                  <div>Projected Closing: <strong>{forecasts[0].projectedClosing}</strong></div>
                </div>
                {forecasts[0].lines.map((l) => (
                  <div key={l.id} className="flex justify-between border-b pb-1">
                    <span>{l.bucketLabel}</span>
                    <span className="font-mono">
                      +{l.inflowAmount} / -{l.outflowAmount} (Net {l.netCashflow})
                    </span>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
