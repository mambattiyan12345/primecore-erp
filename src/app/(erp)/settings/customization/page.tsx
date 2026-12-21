"use client";

import React, { useEffect, useState } from "react";
import { Plus, SlidersHorizontal, Tags, Webhook, Workflow } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/PageHeader";
import { ApiTokensPanel } from "@/components/bot/ApiTokensPanel";
import { humanizeEnum } from "@/lib/ui/formatters";

type DrawerKind = "CUSTOM_FIELD" | "REPORTING_TAG" | "WORKFLOW_RULE" | "WEBHOOK" | null;

export default function CustomizationPage() {
  const [customFields, setCustomFields] = useState<
    Array<{ id: string; moduleName: string; fieldKey: string; label: string; fieldType: string }>
  >([]);
  const [reportingTags, setReportingTags] = useState<
    Array<{ id: string; name: string; valuesJson: string[]; isActive: boolean }>
  >([]);
  const [workflowRules, setWorkflowRules] = useState<
    Array<{
      id: string;
      name: string;
      moduleName: string;
      triggerEvent: string;
      actionType: string;
      isActive: boolean;
    }>
  >([]);
  const [webhooks, setWebhooks] = useState<
    Array<{ id: string; name: string; eventName: string; targetUrl: string; isActive: boolean }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<DrawerKind>(null);

  // Custom Field
  const [cfModule, setCfModule] = useState("SalesInvoice");
  const [cfKey, setCfKey] = useState("");
  const [cfLabel, setCfLabel] = useState("");
  const [cfType, setCfType] = useState("TEXT");

  // Reporting Tag
  const [tagName, setTagName] = useState("");
  const [tagValues, setTagValues] = useState("North, South, Export");

  // Workflow Rule
  const [wfName, setWfName] = useState("");
  const [wfModule, setWfModule] = useState("PurchaseOrder");
  const [wfEvent, setWfEvent] = useState("ON_CREATE");
  const [wfThreshold, setWfThreshold] = useState("50000");
  const [wfAction, setWfAction] = useState("NOTIFY_ADMIN");

  // Webhook
  const [whName, setWhName] = useState("");
  const [whEvent, setWhEvent] = useState("INVOICE_POSTED");
  const [whUrl, setWhUrl] = useState("https://example.com/webhook");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/customization");
      if (res.ok) {
        const d = await res.json();
        setCustomFields(d.customFields ?? []);
        setReportingTags(d.reportingTags ?? []);
        setWorkflowRules(d.workflowRules ?? []);
        setWebhooks(d.webhooks ?? []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function postKind(payload: Record<string, unknown>, okText: string) {
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/customization", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error ?? "Operation failed");
        return false;
      }
      setMessage(okText);
      setActiveDrawer(null);
      await load();
      return true;
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(
    kind: "WORKFLOW_RULE" | "WEBHOOK" | "REPORTING_TAG",
    id: string,
    isActive: boolean
  ) {
    await fetch("/api/customization", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, isActive }),
    });
    await load();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customization, Tags & Automation"
        description="Configure dynamic fields, dimensional reporting tags, event-driven workflow rules, outbound webhooks, and API tokens."
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setActiveDrawer("CUSTOM_FIELD")}
            >
              <Plus className="h-3.5 w-3.5" />
              Custom Field
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setActiveDrawer("WEBHOOK")}
            >
              <Webhook className="h-3.5 w-3.5" />
              New Webhook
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
                Custom Field Definitions
              </CardTitle>
              <CardDescription>Extend invoices, bills, parties, items, or vouchers</CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setActiveDrawer("CUSTOM_FIELD")}
            >
              <Plus className="h-3 w-3" />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : customFields.length === 0 ? (
              <p className="text-xs text-muted-foreground">No custom fields defined yet.</p>
            ) : (
              customFields.map((cf) => (
                <div
                  key={cf.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-medium text-foreground">{cf.label}</span>{" "}
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {cf.fieldKey}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline">{humanizeEnum(cf.moduleName)}</Badge>
                    <Badge variant="secondary">{humanizeEnum(cf.fieldType)}</Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Tags className="h-4 w-4 text-muted-foreground" />
                Reporting Tags
              </CardTitle>
              <CardDescription>Dimensions for segmented P&amp;L and sales slicing</CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setActiveDrawer("REPORTING_TAG")}
            >
              <Plus className="h-3 w-3" />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : reportingTags.length === 0 ? (
              <p className="text-xs text-muted-foreground">No reporting tags created yet.</p>
            ) : (
              reportingTags.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-medium text-foreground">{t.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {(t.valuesJson ?? []).join(", ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={t.isActive ? "success" : "secondary"} dot>
                      {t.isActive ? "Active" : "Paused"}
                    </Badge>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toggleActive("REPORTING_TAG", t.id, !t.isActive)}
                    >
                      {t.isActive ? "Pause" : "Enable"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Workflow className="h-4 w-4 text-muted-foreground" />
                Workflow Automation Rules
              </CardTitle>
              <CardDescription>Trigger alerts, approvals, or webhooks on document events</CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setActiveDrawer("WORKFLOW_RULE")}
            >
              <Plus className="h-3 w-3" />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : workflowRules.length === 0 ? (
              <p className="text-xs text-muted-foreground">No workflow rules configured yet.</p>
            ) : (
              workflowRules.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-medium text-foreground">{w.name}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {humanizeEnum(w.moduleName)} · {humanizeEnum(w.triggerEvent)} →{" "}
                      {humanizeEnum(w.actionType)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={w.isActive ? "success" : "secondary"} dot>
                      {w.isActive ? "Enabled" : "Disabled"}
                    </Badge>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toggleActive("WORKFLOW_RULE", w.id, !w.isActive)}
                    >
                      {w.isActive ? "Disable" : "Enable"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-muted-foreground" />
                Outbound Webhooks
              </CardTitle>
              <CardDescription>Push signed JSON payloads on ERP state transitions</CardDescription>
            </div>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setActiveDrawer("WEBHOOK")}
            >
              <Plus className="h-3 w-3" />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : webhooks.length === 0 ? (
              <p className="text-xs text-muted-foreground">No outbound webhooks registered yet.</p>
            ) : (
              webhooks.map((wh) => (
                <div
                  key={wh.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{wh.name}</span>
                      <Badge variant="outline">{humanizeEnum(wh.eventName)}</Badge>
                    </div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      {wh.targetUrl}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={wh.isActive ? "success" : "secondary"} dot>
                      {wh.isActive ? "Active" : "Paused"}
                    </Badge>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => toggleActive("WEBHOOK", wh.id, !wh.isActive)}
                    >
                      {wh.isActive ? "Pause" : "Enable"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <ApiTokensPanel />

      <SlideOver
        open={activeDrawer === "CUSTOM_FIELD"}
        onClose={() => setActiveDrawer(null)}
        title="Add Custom Field"
        description="Extend core ERP records with structured metadata fields."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveDrawer(null)}>
              Cancel
            </Button>
            <Button type="submit" form="cf-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Field"}
            </Button>
          </>
        }
      >
        <form
          id="cf-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await postKind(
                {
                  kind: "CUSTOM_FIELD",
                  moduleName: cfModule,
                  fieldKey: cfKey,
                  label: cfLabel,
                  fieldType: cfType,
                },
                "Custom field added."
              )
            ) {
              setCfKey("");
              setCfLabel("");
            }
          }}
          className="space-y-4"
        >
          <Field label="Target Module" htmlFor="cf-module">
            <Select id="cf-module" value={cfModule} onChange={(e) => setCfModule(e.target.value)}>
              <option value="SalesInvoice">Sales Invoice</option>
              <option value="PurchaseOrder">Purchase Order</option>
              <option value="Party">Customer / Vendor</option>
              <option value="Item">Inventory Item</option>
              <option value="Voucher">Accounting Voucher</option>
            </Select>
          </Field>
          <Field label="Field Type" htmlFor="cf-type">
            <Select id="cf-type" value={cfType} onChange={(e) => setCfType(e.target.value)}>
              <option value="TEXT">Text</option>
              <option value="NUMBER">Number</option>
              <option value="DATE">Date</option>
            </Select>
          </Field>
          <Field label="Field Key" htmlFor="cf-key" required hint="Lowercase snake_case identifier">
            <Input
              id="cf-key"
              required
              placeholder="e.g. po_reference"
              value={cfKey}
              onChange={(e) => setCfKey(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Display Label" htmlFor="cf-label" required>
            <Input
              id="cf-label"
              required
              placeholder="e.g. Buyer PO Reference"
              value={cfLabel}
              onChange={(e) => setCfLabel(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={activeDrawer === "REPORTING_TAG"}
        onClose={() => setActiveDrawer(null)}
        title="Create Reporting Tag"
        description="Define comma-separated tag values for segmented reporting."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveDrawer(null)}>
              Cancel
            </Button>
            <Button type="submit" form="tag-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Add Tag"}
            </Button>
          </>
        }
      >
        <form
          id="tag-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await postKind(
                { kind: "REPORTING_TAG", name: tagName, valuesCsv: tagValues },
                "Reporting tag created."
              )
            ) {
              setTagName("");
            }
          }}
          className="space-y-4"
        >
          <Field label="Tag Dimension Name" htmlFor="tag-name" required>
            <Input
              id="tag-name"
              required
              placeholder="e.g. Region"
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
            />
          </Field>
          <Field
            label="Values (comma-separated)"
            htmlFor="tag-values"
            required
            hint="e.g. North, South, Export"
          >
            <Input
              id="tag-values"
              required
              value={tagValues}
              onChange={(e) => setTagValues(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={activeDrawer === "WORKFLOW_RULE"}
        onClose={() => setActiveDrawer(null)}
        title="Create Workflow Automation Rule"
        description="Automate alerts or actions when ERP documents cross thresholds."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveDrawer(null)}>
              Cancel
            </Button>
            <Button type="submit" form="wf-rule-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Rule"}
            </Button>
          </>
        }
      >
        <form
          id="wf-rule-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await postKind(
                {
                  kind: "WORKFLOW_RULE",
                  name: wfName,
                  moduleName: wfModule,
                  triggerEvent: wfEvent,
                  conditionThreshold: wfThreshold,
                  actionType: wfAction,
                },
                "Workflow rule created."
              )
            ) {
              setWfName("");
            }
          }}
          className="space-y-4"
        >
          <Field label="Rule Name" htmlFor="wfr-name" required>
            <Input
              id="wfr-name"
              required
              placeholder="e.g. High Value PO Alert"
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
            />
          </Field>
          <Field label="Module" htmlFor="wfr-mod">
            <Select id="wfr-mod" value={wfModule} onChange={(e) => setWfModule(e.target.value)}>
              <option value="PurchaseOrder">Purchase Order</option>
              <option value="SalesInvoice">Sales Invoice</option>
              <option value="ExpenseClaim">Expense Claim</option>
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Trigger Event" htmlFor="wfr-evt">
              <Input
                id="wfr-evt"
                value={wfEvent}
                onChange={(e) => setWfEvent(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Threshold" htmlFor="wfr-thresh">
              <Input
                id="wfr-thresh"
                value={wfThreshold}
                onChange={(e) => setWfThreshold(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>
          <Field label="Action Type" htmlFor="wfr-action">
            <Input
              id="wfr-action"
              value={wfAction}
              onChange={(e) => setWfAction(e.target.value)}
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={activeDrawer === "WEBHOOK"}
        onClose={() => setActiveDrawer(null)}
        title="Register Outbound Webhook"
        description="Receives signed JSON event payloads on ERP state changes."
        size="sm"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveDrawer(null)}>
              Cancel
            </Button>
            <Button type="submit" form="wh-form" size="sm" disabled={submitting}>
              {submitting ? "Registering..." : "Register Webhook"}
            </Button>
          </>
        }
      >
        <form
          id="wh-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await postKind(
                { kind: "WEBHOOK", name: whName, eventName: whEvent, targetUrl: whUrl },
                "Webhook endpoint registered."
              )
            ) {
              setWhName("");
            }
          }}
          className="space-y-4"
        >
          <Field label="Endpoint Name" htmlFor="wh-name" required>
            <Input
              id="wh-name"
              required
              placeholder="e.g. Billing Sync Hook"
              value={whName}
              onChange={(e) => setWhName(e.target.value)}
            />
          </Field>
          <Field label="Event Name" htmlFor="wh-event" required>
            <Input
              id="wh-event"
              required
              value={whEvent}
              onChange={(e) => setWhEvent(e.target.value)}
              className="font-mono"
            />
          </Field>
          <Field label="Target URL" htmlFor="wh-url" required>
            <Input
              id="wh-url"
              required
              type="url"
              value={whUrl}
              onChange={(e) => setWhUrl(e.target.value)}
              placeholder="https://..."
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
