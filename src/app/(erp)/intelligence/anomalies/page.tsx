"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  AlertTriangle,
  CheckCircle2,
  Radar,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import {
  formatCurrency,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface AnomalyAlert {
  id: string;
  ruleCode: string;
  severity: string;
  message: string;
  isResolved: boolean;
}

interface ForecastLine {
  id: string;
  bucketLabel: string;
  inflowAmount: string;
  outflowAmount: string;
  netCashflow: string;
}

interface Forecast {
  id: string;
  horizonDays: number;
  openingCash: string;
  projectedInflow: string;
  projectedOutflow: string;
  projectedClosing: string;
  lines: ForecastLine[];
}

export default function AnomaliesForecastPage() {
  const { organization } = useErp();
  const currency = organization.baseCurrencyCode;

  const [alerts, setAlerts] = useState<AnomalyAlert[]>([]);
  const [forecasts, setForecasts] = useState<Forecast[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [forecasting, setForecasting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/intelligence");
      if (res.ok) {
        const data = await res.json();
        setAlerts(data.alerts ?? []);
        setForecasts(data.forecasts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleScan() {
    setError(null);
    setMessage(null);
    setScanning(true);
    try {
      const res = await fetch("/api/intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ANOMALY_SCAN" }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Anomaly scan failed");
        return;
      }
      setMessage("Anomaly scan completed.");
      await load();
    } finally {
      setScanning(false);
    }
  }

  async function handleResolve(alertId: string) {
    setError(null);
    const res = await fetch("/api/intelligence", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alertId, isResolved: true }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "Failed to resolve alert");
      return;
    }
    await load();
  }

  async function handleForecast() {
    setError(null);
    setMessage(null);
    setForecasting(true);
    try {
      const res = await fetch("/api/intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "FORECAST", horizonDays: 90 }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Forecast generation failed");
        return;
      }
      setMessage("90-day liquidity forecast refreshed.");
      await load();
    } finally {
      setForecasting(false);
    }
  }

  const latestForecast = forecasts[0];
  const openAlertsCount = useMemo(
    () => alerts.filter((a) => !a.isResolved).length,
    [alerts]
  );

  const alertColumns: ColumnDef<AnomalyAlert>[] = [
    {
      accessorKey: "ruleCode",
      header: "Rule",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {humanizeEnum(row.original.ruleCode)}
        </span>
      ),
    },
    {
      accessorKey: "message",
      header: "Finding",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground">{row.original.message}</span>
      ),
    },
    {
      accessorKey: "severity",
      header: "Severity",
      cell: ({ row }) => {
        const a = row.original;
        const variant = a.isResolved
          ? "success"
          : a.severity === "CRITICAL" || a.severity === "HIGH"
          ? "destructive"
          : statusBadgeVariant(a.severity);
        return (
          <Badge variant={variant} dot>
            {a.isResolved ? "Resolved" : humanizeEnum(a.severity)}
          </Badge>
        );
      },
    },
    {
      id: "action",
      header: "Action",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        !row.original.isResolved ? (
          <Button size="xs" variant="outline" onClick={() => handleResolve(row.original.id)}>
            <CheckCircle2 className="h-3 w-3" />
            Resolve
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground">Closed</span>
        ),
    },
  ];

  const forecastColumns: ColumnDef<ForecastLine>[] = [
    {
      accessorKey: "bucketLabel",
      header: "Horizon Bucket",
      cell: ({ row }) => (
        <span className="font-medium text-foreground">{row.original.bucketLabel}</span>
      ),
    },
    {
      accessorKey: "inflowAmount",
      header: "Projected Inflow",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.inflowAmount) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-300">
          +{formatCurrency(row.original.inflowAmount, currency)}
        </span>
      ),
    },
    {
      accessorKey: "outflowAmount",
      header: "Projected Outflow",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.outflowAmount) || 0,
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-destructive">
          -{formatCurrency(row.original.outflowAmount, currency)}
        </span>
      ),
    },
    {
      accessorKey: "netCashflow",
      header: "Net Cashflow",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.netCashflow) || 0,
      cell: ({ row }) => {
        const val = Number(row.original.netCashflow) || 0;
        return (
          <span
            className={
              val < 0
                ? "font-mono text-xs font-semibold tabular-nums text-destructive"
                : "font-mono text-xs font-semibold tabular-nums text-foreground"
            }
          >
            {formatCurrency(row.original.netCashflow, currency)}
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Anomalies & Cashflow Forecast"
        description="Deterministic scans for weekend journals, duplicate vendor invoices, 3-way variances, and 90-day liquidity modeling."
        actions={
          <>
            <Button type="button" size="sm" variant="outline" onClick={handleScan} disabled={scanning}>
              <Radar className="h-3.5 w-3.5" />
              {scanning ? "Scanning..." : "Run Anomaly Scan"}
            </Button>
            <Button type="button" size="sm" onClick={handleForecast} disabled={forecasting}>
              <TrendingUp className="h-3.5 w-3.5" />
              {forecasting ? "Forecasting..." : "Generate 90-Day Forecast"}
            </Button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Open Anomalies</CardTitle>
              <AlertTriangle className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {openAlertsCount}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {alerts.length - openAlertsCount} resolved
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Opening Cash</CardTitle>
              <Wallet className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {latestForecast ? formatCurrency(latestForecast.openingCash, currency) : "—"}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Current bank &amp; cash balance</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">90-Day Inflow / Outflow</CardTitle>
              <TrendingDown className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-sm font-semibold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-300">
                +{latestForecast ? formatCurrency(latestForecast.projectedInflow, currency) : "—"}
              </div>
              <div className="text-sm font-semibold tracking-tight tabular-nums text-destructive">
                -{latestForecast ? formatCurrency(latestForecast.projectedOutflow, currency) : "—"}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">Projected Closing</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {latestForecast ? formatCurrency(latestForecast.projectedClosing, currency) : "—"}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {latestForecast ? `${latestForecast.horizonDays}-day horizon` : "No forecast yet"}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-semibold text-foreground">Detected Anomalies</div>
        <DataGrid
          columns={alertColumns}
          data={alerts}
          loading={loading}
          searchPlaceholder="Filter anomalies by rule, finding, or severity..."
          emptyTitle="No active anomalies detected"
          emptyDescription="Run an anomaly scan to inspect posted journals, vendor bills, and stock variances."
          emptyAction={
            <Button size="sm" variant="outline" onClick={handleScan}>
              <Radar className="h-3.5 w-3.5" />
              Run Anomaly Scan
            </Button>
          }
        />
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-foreground">90-Day Liquidity Forecast Breakdown</div>
        <DataGrid
          columns={forecastColumns}
          data={latestForecast?.lines ?? []}
          loading={loading}
          searchPlaceholder="Filter forecast buckets..."
          emptyTitle="No liquidity forecast generated"
          emptyDescription="Generate a 90-day forecast combining bank balances, AR/AP due dates, and payroll averages."
          emptyAction={
            <Button size="sm" onClick={handleForecast}>
              <TrendingUp className="h-3.5 w-3.5" />
              Generate 90-Day Forecast
            </Button>
          }
        />
      </div>
    </div>
  );
}
