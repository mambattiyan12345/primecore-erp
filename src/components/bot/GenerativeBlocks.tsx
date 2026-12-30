"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Printer,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, Select } from "@/components/ui/input";
import { InlineMarkdown } from "@/components/bot/InlineMarkdown";
import { formatCompactCurrency } from "@/lib/decimal";
import { cn } from "@/lib/utils";
import type { ExportDataset, GenerativeBlock } from "@/lib/bot/types";

export const RECHARTS_TOOLTIP_PROPS = {
  contentStyle: {
    backgroundColor: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    color: "hsl(var(--popover-foreground))",
    borderRadius: "8px",
    fontSize: "12px",
  },
  labelStyle: {
    color: "hsl(var(--popover-foreground))",
    fontWeight: 600,
  },
  itemStyle: {
    color: "hsl(var(--popover-foreground))",
  },
} as const;

interface BlockCallbacks {
  onSendPrompt: (prompt: string, opts?: { confirmedCompanyId?: string }) => void;
  onSubmitForm: (toolName: string, args: Record<string, unknown>, label: string) => void;
  onDecideAction: (pendingActionId: string, decision: "APPROVE" | "REJECT") => Promise<void>;
  actionStatuses: Record<
    string,
    { status: string; summary?: string; error?: string; href?: string; busy?: boolean }
  >;
}

function ExportBarBlock({
  label,
  dataset,
}: {
  label?: string;
  dataset: ExportDataset;
}) {
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function triggerExport(format: "csv" | "xlsx" | "json" | "md" | "html") {
    setExporting(format);
    setError(null);
    try {
      const res = await fetch("/api/bot/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, dataset }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error ?? "Export failed");
      }

      if (format === "html") {
        const html = await res.text();
        // Do NOT pass `noopener` when writing synchronously via document.write,
        // because HTML spec forces window.open(..., "noopener") to return null.
        const win = window.open("", "_blank");
        if (win) {
          win.opener = null;
          win.document.open();
          win.document.write(html);
          win.document.close();
          win.focus();
          setTimeout(() => win.print(), 300);
        } else {
          // Popup blocked fallback: download standalone HTML file
          const blob = new Blob([html], { type: "text/html;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "primecore-executive-report.html";
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        }
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const nameMatch = disposition.match(/filename="([^"]+)"/);
      const fileName = nameMatch?.[1] ?? `primecore-export.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Download className="h-3.5 w-3.5 text-primary" />
          <span>{label ?? "Export Formatted Report"}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={exporting !== null}
            onClick={() => triggerExport("csv")}
          >
            <FileText className="mr-1 h-3 w-3" />
            {exporting === "csv" ? "CSV..." : "CSV"}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={exporting !== null}
            onClick={() => triggerExport("xlsx")}
          >
            <FileSpreadsheet className="mr-1 h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            {exporting === "xlsx" ? "XLSX..." : "Excel (.xlsx)"}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={exporting !== null}
            onClick={() => triggerExport("json")}
          >
            <FileJson className="mr-1 h-3 w-3" />
            {exporting === "json" ? "JSON..." : "JSON"}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={exporting !== null}
            onClick={() => triggerExport("md")}
          >
            MD
          </Button>
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={exporting !== null}
            onClick={() => triggerExport("html")}
          >
            <Printer className="mr-1 h-3 w-3" />
            {exporting === "html" ? "Opening..." : "Print / PDF"}
          </Button>
        </div>
      </div>
      {error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}
    </div>
  );
}

function FollowUpFormBlock({
  block,
  onSubmitForm,
}: {
  block: Extract<GenerativeBlock, { type: "follow_up_form" }>;
  onSubmitForm: BlockCallbacks["onSubmitForm"];
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of block.fields) {
      init[f.name] = f.defaultValue ?? (f.options?.[0]?.value ?? "");
    }
    return init;
  });
  const [submitted, setSubmitted] = useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const args: Record<string, unknown> = { ...(block.prefilledArgs ?? {}) };
    for (const f of block.fields) {
      const raw = values[f.name] ?? "";
      if (f.type === "number" && raw !== "") {
        args[f.name] = Number(raw);
      } else if (raw !== "") {
        args[f.name] = raw;
      }
    }
    setSubmitted(true);
    onSubmitForm(block.toolName, args, block.title);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-lg border border-primary/30 bg-card p-3.5"
    >
      <div>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span>{block.title}</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <InlineMarkdown text={block.description} />
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {block.fields.map((field) => {
          const inputId = `${block.formId}_${field.name}`;
          return (
            <div
              key={field.name}
              className={cn("space-y-1", field.type === "textarea" && "sm:col-span-2")}
            >
              <Label htmlFor={inputId}>
                {field.label}
                {field.required && <span className="ml-0.5 text-destructive">*</span>}
              </Label>
              {field.type === "select" ? (
                <Select
                  id={inputId}
                  required={field.required}
                  disabled={submitted}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                >
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              ) : field.type === "textarea" ? (
                <textarea
                  id={inputId}
                  rows={3}
                  required={field.required}
                  disabled={submitted}
                  placeholder={field.placeholder}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                  className="erp-scroll w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                />
              ) : (
                <Input
                  id={inputId}
                  type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                  step={field.type === "number" ? "any" : undefined}
                  required={field.required}
                  disabled={submitted}
                  placeholder={field.placeholder}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                  className={field.type === "number" ? "text-right tabular-nums" : undefined}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button type="submit" size="sm" disabled={submitted}>
          {submitted ? "Preview Requested" : "Generate Dry-Run Preview"}
        </Button>
      </div>
    </form>
  );
}

export function GenerativeBlockRenderer({
  block,
  callbacks,
}: {
  block: GenerativeBlock;
  callbacks: BlockCallbacks;
}) {
  if (block.type === "kpi_grid") {
    return (
      <div className="space-y-2">
        {block.title && (
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {block.title}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {block.items.map((item, idx) => (
            <div
              key={`${item.label}-${idx}`}
              className="rounded-lg border border-border bg-card p-3"
            >
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {item.label}
              </div>
              <div
                className={cn(
                  "mt-1 text-base font-semibold tracking-tight tabular-nums",
                  item.tone === "success" && "text-emerald-600 dark:text-emerald-400",
                  item.tone === "warning" && "text-amber-600 dark:text-amber-400",
                  item.tone === "destructive" && "text-destructive",
                  (!item.tone || item.tone === "default") && "text-foreground"
                )}
              >
                {item.value}
              </div>
              {item.sublabel && (
                <div className="mt-0.5 text-[11px] text-muted-foreground">{item.sublabel}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (block.type === "chart") {
    const cc = block.currencyCode ?? "INR";
    return (
      <div className="rounded-lg border border-border bg-card p-3.5">
        <div className="mb-2.5">
          <div className="text-xs font-semibold text-foreground">{block.title}</div>
          {block.subtitle && (
            <div className="text-[11px] text-muted-foreground">{block.subtitle}</div>
          )}
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {block.chartType === "area" ? (
              <AreaChart data={block.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey={block.xKey} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis
                  tick={{ fontSize: 11 }}
                  stroke="hsl(var(--muted-foreground))"
                  tickFormatter={(v) => formatCompactCurrency(v, cc)}
                />
                <Tooltip
                  {...RECHARTS_TOOLTIP_PROPS}
                  cursor={{ stroke: "hsl(var(--muted-foreground))" }}
                  formatter={(val) => formatCompactCurrency(Number(val), cc)}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {block.series.map((s) => (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.label}
                    stroke={s.color}
                    fill={s.color}
                    fillOpacity={0.18}
                  />
                ))}
              </AreaChart>
            ) : block.chartType === "composed" ? (
              <ComposedChart data={block.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey={block.xKey} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis
                  tick={{ fontSize: 11 }}
                  stroke="hsl(var(--muted-foreground))"
                  tickFormatter={(v) => formatCompactCurrency(v, cc)}
                />
                <Tooltip
                  {...RECHARTS_TOOLTIP_PROPS}
                  cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                  formatter={(val) => formatCompactCurrency(Number(val), cc)}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {block.series.slice(0, 2).map((s) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} />
                ))}
                {block.series[2] && (
                  <Line
                    type="monotone"
                    dataKey={block.series[2].key}
                    name={block.series[2].label}
                    stroke={block.series[2].color}
                    strokeWidth={2}
                  />
                )}
              </ComposedChart>
            ) : (
              <BarChart data={block.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey={block.xKey} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis
                  tick={{ fontSize: 11 }}
                  stroke="hsl(var(--muted-foreground))"
                  tickFormatter={(v) => formatCompactCurrency(v, cc)}
                />
                <Tooltip
                  {...RECHARTS_TOOLTIP_PROPS}
                  cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                  formatter={(val) => formatCompactCurrency(Number(val), cc)}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {block.series.map((s) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} />
                ))}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  if (block.type === "data_table") {
    return (
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
          <div>
            <div className="text-xs font-semibold text-foreground">{block.title}</div>
            {block.subtitle && (
              <div className="text-[11px] text-muted-foreground">{block.subtitle}</div>
            )}
          </div>
          <Badge variant="outline" className="tabular-nums">
            {block.totalRowCount ?? block.rows.length} rows
          </Badge>
        </div>
        <div className="erp-scroll max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur-sm">
              <tr className="border-b border-border">
                {block.columns.map((col) => (
                  <th
                    key={col.key}
                    className={cn(
                      "whitespace-nowrap px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                      col.align === "right" && "text-right"
                    )}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {block.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, block.columns.length)}
                    className="px-3 py-6 text-center text-muted-foreground"
                  >
                    No records matched this query.
                  </td>
                </tr>
              ) : (
                block.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-muted/40">
                    {block.columns.map((col) => {
                      const isNumeric =
                        col.align === "right" ||
                        col.format === "currency" ||
                        col.format === "number" ||
                        col.format === "percent";
                      return (
                        <td
                          key={col.key}
                          className={cn(
                            "whitespace-nowrap px-3 py-1.5 text-foreground",
                            isNumeric && "text-right font-mono tabular-nums"
                          )}
                        >
                          {String(row[col.key] ?? "—")}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (block.type === "export_bar") {
    return <ExportBarBlock label={block.label} dataset={block.dataset} />;
  }

  if (block.type === "company_confirm") {
    const { match, originalPrompt } = block;
    return (
      <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5">
        <div className="flex items-start gap-2">
          <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <div className="text-xs font-semibold text-foreground">
              Target Company Verification Required ({match.status.replace(/_/g, " ")})
            </div>
            <p className="text-xs text-muted-foreground">
              <InlineMarkdown text={match.reasons.join(" ")} />
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {match.candidates.map((cand) => (
            <div
              key={cand.organizationId}
              className="flex flex-col justify-between gap-2 rounded-md border border-border bg-card p-2.5 text-left"
            >
              <div>
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{cand.name}</span>
                  <Badge variant={cand.isCurrent ? "default" : "outline"}>
                    {cand.isCurrent ? "Active" : cand.role}
                  </Badge>
                </div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {cand.baseCurrencyCode} • {cand.gstin ?? cand.vatNumber ?? cand.ein ?? "No Tax ID"}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant={cand.isCurrent ? "default" : "outline"}
                  onClick={() =>
                    callbacks.onSendPrompt(originalPrompt, {
                      confirmedCompanyId: cand.organizationId,
                    })
                  }
                >
                  Stage for {cand.name}
                </Button>
                {!cand.isCurrent && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => callbacks.onSendPrompt(`Switch company to ${cand.name}`)}
                  >
                    Switch Active
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (block.type === "follow_up_form") {
    return <FollowUpFormBlock block={block} onSubmitForm={callbacks.onSubmitForm} />;
  }

  if (block.type === "pending_action") {
    const live = callbacks.actionStatuses[block.pendingActionId];
    const currentStatus = live?.status ?? block.status;
    const busy = Boolean(live?.busy);

    return (
      <div className="space-y-3 rounded-lg border border-primary/35 bg-card p-3.5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span>
                <InlineMarkdown text={block.preview.headline} />
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <InlineMarkdown text={block.actionSummary} />
            </p>
          </div>
          <Badge
            variant={
              currentStatus === "APPROVED"
                ? "success"
                : currentStatus === "REJECTED" || currentStatus === "FAILED"
                  ? "destructive"
                  : "warning"
            }
          >
            {currentStatus}
          </Badge>
        </div>

        {/* Guardrail Verification Strip */}
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/60 px-2 py-0.5 text-foreground">
            <Building2 className="h-3 w-3 text-primary" />
            {block.targetCompanyName} ({block.targetCompanyCurrency})
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded border px-2 py-0.5",
              block.checks.rbacOk
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            )}
          >
            {block.checks.rbacOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
            RBAC {block.checks.rbacOk ? "Verified" : "Denied"}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded border px-2 py-0.5",
              block.checks.periodLockOk
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            )}
          >
            {block.checks.periodLockOk ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
            Period Lock {block.checks.periodLockOk ? "Open" : "Blocked"}
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            Tenant IDs Verified
          </span>
        </div>

        {block.preview.warnings && block.preview.warnings.length > 0 && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <InlineMarkdown text={block.preview.warnings.join(" • ")} />
          </div>
        )}

        {/* Double-Entry Dr/Cr Preview Table */}
        {block.preview.drCrLines && block.preview.drCrLines.length > 0 && (
          <div className="overflow-hidden rounded-md border border-border">
            <div className="erp-scroll overflow-x-auto">
              <table className="w-full min-w-[360px] text-xs">
                <thead className="bg-muted/70">
                  <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="whitespace-nowrap px-2.5 py-1.5 text-left">Ledger Account</th>
                    <th className="whitespace-nowrap px-2.5 py-1.5 text-right">Debit</th>
                    <th className="whitespace-nowrap px-2.5 py-1.5 text-right">Credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {block.preview.drCrLines.map((line, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1.5 text-foreground">
                        {line.accountCode && (
                          <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">
                            {line.accountCode}
                          </span>
                        )}
                        {line.accountName}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono tabular-nums text-foreground">
                        {line.debit}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono tabular-nums text-foreground">
                        {line.credit}
                      </td>
                    </tr>
                  ))}
                  {block.preview.totals && (
                    <tr className="bg-muted/40 font-semibold">
                      <td className="px-2.5 py-1.5 text-foreground">
                        Total ({block.preview.totals.balanced ? "Balanced Dr = Cr" : "UNBALANCED"})
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono tabular-nums text-foreground">
                        {block.preview.totals.debit}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono tabular-nums text-foreground">
                        {block.preview.totals.credit}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {block.preview.details && block.preview.details.length > 0 && (
          <div className="grid grid-cols-1 gap-1.5 rounded-md bg-muted/40 p-2.5 text-xs sm:grid-cols-2">
            {block.preview.details.map((dItem, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span className="text-muted-foreground">{dItem.label}:</span>
                <span className="font-medium text-foreground">{dItem.value}</span>
              </div>
            ))}
          </div>
        )}

        {live?.error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
            {live.error}
          </div>
        )}

        {live?.summary && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-700 dark:text-emerald-300">
            <span>
              <InlineMarkdown text={live.summary} />
            </span>
            {live.href && (
              <Link href={live.href} className="inline-flex items-center gap-1 font-semibold underline">
                Open Record <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </div>
        )}

        {currentStatus === "PENDING" && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => callbacks.onDecideAction(block.pendingActionId, "REJECT")}
            >
              Reject
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || !block.checks.rbacOk || !block.checks.periodLockOk}
              onClick={() => callbacks.onDecideAction(block.pendingActionId, "APPROVE")}
            >
              {busy ? "Posting..." : "Approve & Post"}
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (block.type === "advisory_panel") {
    return (
      <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-foreground">
              Executive CFO Health Score &amp; Strategic Guidance
            </div>
            <div className="text-[11px] text-muted-foreground">
              Live 5-pillar diagnostic computed directly from Neon Postgres ledgers
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-lg font-bold tabular-nums text-foreground">
              {block.healthScore}/100
            </span>
            <Badge
              variant={
                block.grade === "EXCELLENT" || block.grade === "STRONG"
                  ? "success"
                  : block.grade === "WATCH"
                    ? "warning"
                    : "destructive"
              }
            >
              {block.grade}
            </Badge>
          </div>
        </div>

        {/* Pillar Score Bars */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {block.pillars.map((p) => {
            const pct = Math.round((p.score / Math.max(1, p.maxScore)) * 100);
            return (
              <div key={p.key} className="space-y-1 rounded-md border border-border/80 bg-background p-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">{p.label}</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {p.score}/{p.maxScore}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      p.status === "GOOD" && "bg-emerald-500",
                      p.status === "WARN" && "bg-amber-500",
                      p.status === "RISK" && "bg-destructive"
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="text-[11px] text-muted-foreground">{p.detail}</div>
              </div>
            );
          })}
        </div>

        {/* Prioritized Actionable Recommendations */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Prioritized Actions
          </div>
          {block.recommendations.map((rec) => (
            <div
              key={rec.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/80 bg-background px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Badge
                    variant={
                      rec.priority === "CRITICAL"
                        ? "destructive"
                        : rec.priority === "HIGH"
                          ? "warning"
                          : "outline"
                    }
                  >
                    {rec.priority}
                  </Badge>
                  <span>
                    <InlineMarkdown text={rec.title} />
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  <InlineMarkdown text={rec.impact} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {rec.actionPrompt && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => callbacks.onSendPrompt(rec.actionPrompt!)}
                  >
                    {rec.actionLabel}
                  </Button>
                )}
                {rec.actionHref && (
                  <Link
                    href={rec.actionHref}
                    className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/10 px-2 text-[11px] font-medium text-primary hover:bg-primary/20 dark:text-indigo-300"
                  >
                    Open <ArrowRight className="h-3 w-3" />
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return null;
}
