"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, ClipboardList, FileCheck, Plus, ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { KpiSkeletonGrid } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import {
  formatPercent,
  formatQuantity,
  humanizeEnum,
  statusBadgeVariant,
} from "@/lib/ui/formatters";

interface TemplateRow {
  id: string;
  code: string;
  name: string;
  sampleSizePct: string;
}

interface RuleRow {
  id: string;
  name: string;
  triggerOn: string;
  blockOnFail: boolean;
}

interface InspectionRow {
  id: string;
  inspectionNumber: string;
  sourceType: string;
  inspectedQty: string;
  passedQty: string;
  failedQty: string;
  status: string;
}

type ActiveTab = "INSPECTIONS" | "TEMPLATES" | "RULES";

function formatSourceType(sourceType: string): string {
  if (sourceType === "GoodsReceiptNote") return "GRN Receipt";
  if (sourceType === "ProductionOrder") return "Production Batch";
  return humanizeEnum(sourceType);
}

export default function QualityControlPage() {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [inspections, setInspections] = useState<InspectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("INSPECTIONS");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [tplDrawerOpen, setTplDrawerOpen] = useState(false);
  const [inspectDrawerOpen, setInspectDrawerOpen] = useState(false);

  const [tplCode, setTplCode] = useState("");
  const [tplName, setTplName] = useState("");
  const [samplePct, setSamplePct] = useState("10");

  const [templateId, setTemplateId] = useState("");
  const [sourceType, setSourceType] = useState("GoodsReceiptNote");
  const [inspectedQty, setInspectedQty] = useState("20");
  const [passedQty, setPassedQty] = useState("19");
  const [failedQty, setFailedQty] = useState("1");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/wms/quality");
      if (res.ok) {
        const d = await res.json();
        setTemplates(d.templates ?? []);
        setRules(d.rules ?? []);
        setInspections(d.inspections ?? []);
        if (!templateId && d.templates?.[0]) setTemplateId(d.templates[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/quality", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "TEMPLATE",
          code: tplCode,
          name: tplName,
          sampleSizePct: samplePct,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to save quality template");
        return;
      }
      setTplCode("");
      setTplName("");
      setTplDrawerOpen(false);
      setMessage("Quality template saved.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/wms/quality", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: templateId || null,
          sourceType,
          inspectedQty,
          passedQty,
          failedQty,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to log quality inspection");
        return;
      }
      setInspectDrawerOpen(false);
      setMessage("Quality inspection recorded.");
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  const totalInspected = useMemo(
    () => inspections.reduce((sum, ins) => sum + Number(ins.inspectedQty || 0), 0),
    [inspections]
  );
  const totalPassed = useMemo(
    () => inspections.reduce((sum, ins) => sum + Number(ins.passedQty || 0), 0),
    [inspections]
  );
  const passRate = totalInspected > 0 ? (totalPassed / totalInspected) * 100 : 0;

  const inspectionColumns: ColumnDef<InspectionRow>[] = [
    {
      accessorKey: "inspectionNumber",
      header: "Inspection #",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">
          {row.original.inspectionNumber}
        </span>
      ),
    },
    {
      accessorKey: "sourceType",
      header: "Source",
      cell: ({ row }) => (
        <span className="text-xs text-foreground">{formatSourceType(row.original.sourceType)}</span>
      ),
    },
    {
      accessorKey: "inspectedQty",
      header: "Checked",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.inspectedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatQuantity(row.original.inspectedQty)}
        </span>
      ),
    },
    {
      accessorKey: "passedQty",
      header: "Passed",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.passedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
          {formatQuantity(row.original.passedQty)}
        </span>
      ),
    },
    {
      accessorKey: "failedQty",
      header: "Failed",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.failedQty || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-destructive">
          {formatQuantity(row.original.failedQty)}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.status === "CONDITIONAL"
              ? "warning"
              : statusBadgeVariant(row.original.status)
          }
          dot
        >
          {humanizeEnum(row.original.status)}
        </Badge>
      ),
    },
  ];

  const templateColumns: ColumnDef<TemplateRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Template Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "sampleSizePct",
      header: "Sample Size",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.sampleSizePct || 0),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatPercent(row.original.sampleSizePct)}
        </span>
      ),
    },
  ];

  const ruleColumns: ColumnDef<RuleRow>[] = [
    {
      accessorKey: "name",
      header: "Rule Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "triggerOn",
      header: "Trigger Event",
      cell: ({ row }) => (
        <Badge variant="secondary">{humanizeEnum(row.original.triggerOn)}</Badge>
      ),
    },
    {
      accessorKey: "blockOnFail",
      header: "Enforcement",
      cell: ({ row }) => (
        <Badge variant={row.original.blockOnFail ? "destructive" : "warning"} dot>
          {row.original.blockOnFail ? "Block on Fail" : "Warn Only"}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quality Control"
        description="Manage inspection templates, gating rules, and sample pass/fail inspections on inbound GRNs and production batches."
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {inspections.length} {inspections.length === 1 ? "inspection" : "inspections"}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setTplDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Template
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setInspectDrawerOpen(true);
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Log Inspection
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
          className="rounded-md border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300"
        >
          {message}
        </div>
      )}

      {loading ? (
        <KpiSkeletonGrid count={4} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Inspections</span>
                <FileCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(inspections.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {formatQuantity(totalInspected)} units sampled
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Overall Pass Rate</span>
                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {totalInspected > 0 ? formatPercent(passRate, 1) : "—"}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                {formatQuantity(totalPassed)} units passed
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Templates</span>
                <ClipboardList className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(templates.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Reusable sampling plans</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Gating Rules</span>
                <ShieldCheck className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatQuantity(rules.length, 0)}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Active receipt checks</p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: "INSPECTIONS", label: "Inspection Worklist", count: inspections.length },
            { id: "TEMPLATES", label: "Templates", count: templates.length },
            { id: "RULES", label: "Gating Rules", count: rules.length },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{tab.label}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {activeTab === "INSPECTIONS" && (
        <DataGrid
          columns={inspectionColumns}
          data={inspections}
          loading={loading}
          searchPlaceholder="Search inspections by number, source, or status..."
          emptyTitle="No inspections logged"
          emptyDescription="Log a quality inspection for an inbound GRN or production batch."
          emptyAction={
            <Button size="sm" onClick={() => setInspectDrawerOpen(true)}>
              <ShieldCheck className="h-3.5 w-3.5" />
              Log Inspection
            </Button>
          }
        />
      )}

      {activeTab === "TEMPLATES" && (
        <DataGrid
          columns={templateColumns}
          data={templates}
          loading={loading}
          searchPlaceholder="Search quality templates..."
          emptyTitle="No quality templates"
          emptyDescription="Create a template to standardize sample sizes across inspections."
          emptyAction={
            <Button size="sm" variant="outline" onClick={() => setTplDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Template
            </Button>
          }
        />
      )}

      {activeTab === "RULES" && (
        <DataGrid
          columns={ruleColumns}
          data={rules}
          loading={loading}
          searchPlaceholder="Search gating rules..."
          emptyTitle="No gating rules configured"
          emptyDescription="Quality gating rules automatically block or warn when inspections fail."
        />
      )}

      <SlideOver
        open={tplDrawerOpen}
        onClose={() => setTplDrawerOpen(false)}
        title="Create Quality Template"
        description="Define a reusable sampling template for GRN and shopfloor checks."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTplDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="qc-template-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Template"}
            </Button>
          </>
        }
      >
        <form id="qc-template-form" onSubmit={handleCreateTemplate} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Template Code" htmlFor="tpl-code" required>
              <Input
                id="tpl-code"
                required
                placeholder="e.g. QC-MECH"
                value={tplCode}
                onChange={(e) => setTplCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Sample Size (%)" htmlFor="tpl-sample" required>
              <Input
                id="tpl-sample"
                value={samplePct}
                onChange={(e) => setSamplePct(e.target.value)}
                placeholder="10"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
          <Field label="Template Name" htmlFor="tpl-name" required>
            <Input
              id="tpl-name"
              required
              placeholder="e.g. Dimensional Inspection"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={inspectDrawerOpen}
        onClose={() => setInspectDrawerOpen(false)}
        title="Record Quality Inspection"
        description="Status is auto-computed as Passed, Conditional, or Failed based on sample quantities."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInspectDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="qc-inspect-form" size="sm" disabled={submitting}>
              {submitting ? "Logging..." : "Log Inspection"}
            </Button>
          </>
        }
      >
        <form id="qc-inspect-form" onSubmit={handleInspect} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Source Type" htmlFor="qc-source" required>
              <Select
                id="qc-source"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
              >
                <option value="GoodsReceiptNote">GRN Receipt</option>
                <option value="ProductionOrder">Production Batch</option>
              </Select>
            </Field>
            <Field label="Template" htmlFor="qc-template" hint="Optional">
              <Select
                id="qc-template"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                <option value="">No Template</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Inspected Quantity" htmlFor="qc-inspected" required>
            <Input
              id="qc-inspected"
              value={inspectedQty}
              onChange={(e) => setInspectedQty(e.target.value)}
              placeholder="20"
              className="text-right font-mono tabular-nums"
              required
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Passed Quantity" htmlFor="qc-passed" required>
              <Input
                id="qc-passed"
                value={passedQty}
                onChange={(e) => setPassedQty(e.target.value)}
                placeholder="19"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
            <Field label="Failed Quantity" htmlFor="qc-failed" required>
              <Input
                id="qc-failed"
                value={failedQty}
                onChange={(e) => setFailedQty(e.target.value)}
                placeholder="1"
                className="text-right font-mono tabular-nums"
                required
              />
            </Field>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}
