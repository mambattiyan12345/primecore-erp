"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ApiTokensPanel } from "@/components/bot/ApiTokensPanel";

export default function CustomizationPage() {
  const [customFields, setCustomFields] = useState<Array<{ id: string; moduleName: string; fieldKey: string; label: string; fieldType: string }>>([]);
  const [reportingTags, setReportingTags] = useState<Array<{ id: string; name: string; valuesJson: string[]; isActive: boolean }>>([]);
  const [workflowRules, setWorkflowRules] = useState<Array<{ id: string; name: string; moduleName: string; triggerEvent: string; actionType: string; isActive: boolean }>>([]);
  const [webhooks, setWebhooks] = useState<Array<{ id: string; name: string; eventName: string; targetUrl: string; isActive: boolean }>>([]);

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
    const res = await fetch("/api/customization");
    if (res.ok) {
      const d = await res.json();
      setCustomFields(d.customFields ?? []);
      setReportingTags(d.reportingTags ?? []);
      setWorkflowRules(d.workflowRules ?? []);
      setWebhooks(d.webhooks ?? []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function postKind(payload: Record<string, unknown>, okText: string) {
    setError(null);
    setMessage(null);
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
    await load();
    return true;
  }

  async function toggleActive(kind: "WORKFLOW_RULE" | "WEBHOOK" | "REPORTING_TAG", id: string, isActive: boolean) {
    await fetch("/api/customization", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, isActive }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Customization, Reporting Tags, Workflow Rules & Webhooks</h1>
        <p className="text-xs text-muted-foreground">Zoho ERP Studio parity: dynamic fields, multi-dimensional tags, automation rules & outbound webhooks</p>
      </div>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}
      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Custom Field Definitions</CardTitle>
            <CardDescription>Extend Invoices, Bills, Parties, Items, or Vouchers</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await postKind({ kind: "CUSTOM_FIELD", moduleName: cfModule, fieldKey: cfKey, label: cfLabel, fieldType: cfType }, "Custom field added.")) {
                  setCfKey("");
                  setCfLabel("");
                }
              }}
              className="grid grid-cols-2 gap-2"
            >
              <Select value={cfModule} onChange={(e) => setCfModule(e.target.value)}>
                <option value="SalesInvoice">Sales Invoice</option>
                <option value="PurchaseOrder">Purchase Order</option>
                <option value="Party">Customer / Vendor</option>
                <option value="Item">Inventory Item</option>
                <option value="Voucher">Accounting Voucher</option>
              </Select>
              <Select value={cfType} onChange={(e) => setCfType(e.target.value)}>
                <option value="TEXT">Text</option>
                <option value="NUMBER">Number</option>
                <option value="DATE">Date</option>
              </Select>
              <Input required placeholder="field_key" value={cfKey} onChange={(e) => setCfKey(e.target.value)} />
              <div className="flex gap-2">
                <Input required placeholder="Display Label" value={cfLabel} onChange={(e) => setCfLabel(e.target.value)} />
                <Button type="submit" size="sm">Add</Button>
              </div>
            </form>
            <div className="space-y-1 text-xs">
              {customFields.map((cf) => (
                <div key={cf.id} className="flex justify-between rounded border p-2">
                  <span><strong>{cf.label}</strong> ({cf.fieldKey})</span>
                  <Badge variant="outline">{cf.moduleName} • {cf.fieldType}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Reporting Tags</CardTitle>
            <CardDescription>Dimension tags for segmented P&L and sales slicing</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await postKind({ kind: "REPORTING_TAG", name: tagName, valuesCsv: tagValues }, "Reporting Tag created.")) {
                  setTagName("");
                }
              }}
              className="grid grid-cols-3 gap-2"
            >
              <Input required placeholder="Region / Channel" value={tagName} onChange={(e) => setTagName(e.target.value)} />
              <Input required placeholder="North, South, Export" value={tagValues} onChange={(e) => setTagValues(e.target.value)} />
              <Button type="submit" size="sm">Add Tag</Button>
            </form>
            <div className="space-y-1 text-xs">
              {reportingTags.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded border p-2">
                  <span><strong>{t.name}:</strong> {(t.valuesJson ?? []).join(", ")}</span>
                  <Button size="sm" variant="outline" onClick={() => toggleActive("REPORTING_TAG", t.id, !t.isActive)}>
                    {t.isActive ? "Active" : "Paused"}
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Workflow Automation Rules</CardTitle>
            <CardDescription>Trigger alerts, approvals, or webhooks on ERP document events</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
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
              className="grid grid-cols-2 gap-2"
            >
              <Input required placeholder="Rule Name (High Value PO)" value={wfName} onChange={(e) => setWfName(e.target.value)} />
              <Select value={wfModule} onChange={(e) => setWfModule(e.target.value)}>
                <option value="PurchaseOrder">Purchase Order</option>
                <option value="SalesInvoice">Sales Invoice</option>
                <option value="ExpenseClaim">Expense Claim</option>
              </Select>
              <Input value={wfEvent} onChange={(e) => setWfEvent(e.target.value)} placeholder="Trigger (ON_CREATE)" />
              <div className="flex gap-1">
                <Input value={wfThreshold} onChange={(e) => setWfThreshold(e.target.value)} placeholder="Threshold" />
                <Input value={wfAction} onChange={(e) => setWfAction(e.target.value)} placeholder="Action" />
                <Button type="submit" size="sm">Save</Button>
              </div>
            </form>
            <div className="space-y-1 text-xs">
              {workflowRules.map((w) => (
                <div key={w.id} className="flex items-center justify-between rounded border p-2">
                  <span><strong>{w.name}</strong> ({w.moduleName} • {w.triggerEvent} → {w.actionType})</span>
                  <Button size="sm" variant="outline" onClick={() => toggleActive("WORKFLOW_RULE", w.id, !w.isActive)}>
                    {w.isActive ? "Enabled" : "Disabled"}
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Outbound Webhooks</CardTitle>
            <CardDescription>Push signed JSON payloads to external tools on ERP state transitions</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await postKind({ kind: "WEBHOOK", name: whName, eventName: whEvent, targetUrl: whUrl }, "Webhook endpoint registered.")) {
                  setWhName("");
                }
              }}
              className="grid grid-cols-3 gap-2"
            >
              <Input required placeholder="Slack / Sync Hook" value={whName} onChange={(e) => setWhName(e.target.value)} />
              <Input required placeholder="INVOICE_POSTED" value={whEvent} onChange={(e) => setWhEvent(e.target.value)} />
              <div className="flex gap-1">
                <Input required type="url" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://..." />
                <Button type="submit" size="sm">Add</Button>
              </div>
            </form>
            <div className="space-y-1 text-xs">
              {webhooks.map((wh) => (
                <div key={wh.id} className="flex items-center justify-between rounded border p-2">
                  <span><strong>{wh.name}</strong> ({wh.eventName}) — <span className="font-mono text-[10px]">{wh.targetUrl}</span></span>
                  <Button size="sm" variant="outline" onClick={() => toggleActive("WEBHOOK", wh.id, !wh.isActive)}>
                    {wh.isActive ? "Active" : "Off"}
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <ApiTokensPanel />
    </div>
  );
}
