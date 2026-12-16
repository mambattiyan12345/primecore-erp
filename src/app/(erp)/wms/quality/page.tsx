"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function QualityControlPage() {
  const [templates, setTemplates] = useState<Array<{ id: string; code: string; name: string; sampleSizePct: string }>>([]);
  const [rules, setRules] = useState<Array<{ id: string; name: string; triggerOn: string; blockOnFail: boolean }>>([]);
  const [inspections, setInspections] = useState<Array<{ id: string; inspectionNumber: string; sourceType: string; inspectedQty: string; passedQty: string; failedQty: string; status: string }>>([]);

  const [tplCode, setTplCode] = useState("");
  const [tplName, setTplName] = useState("");
  const [samplePct, setSamplePct] = useState("10");

  const [templateId, setTemplateId] = useState("");
  const [sourceType, setSourceType] = useState("GoodsReceiptNote");
  const [inspectedQty, setInspectedQty] = useState("20");
  const [passedQty, setPassedQty] = useState("19");
  const [failedQty, setFailedQty] = useState("1");

  async function load() {
    const res = await fetch("/api/wms/quality");
    if (res.ok) {
      const d = await res.json();
      setTemplates(d.templates ?? []);
      setRules(d.rules ?? []);
      setInspections(d.inspections ?? []);
      if (!templateId && d.templates?.[0]) setTemplateId(d.templates[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/quality", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "TEMPLATE", code: tplCode, name: tplName, sampleSizePct: samplePct }),
    });
    setTplCode("");
    setTplName("");
    await load();
  }

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/wms/quality", {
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
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Quality Templates, Rules &amp; Inspection Worklist</h1>
        <p className="text-xs text-muted-foreground">Pass/Fail sample gating on Inbound GRNs &amp; Production Output</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Create Quality Template</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreateTemplate} className="grid gap-2 grid-cols-4 text-xs">
              <Input required placeholder="QC-MECH" value={tplCode} onChange={(e) => setTplCode(e.target.value)} />
              <Input required placeholder="Dimensional Inspection" value={tplName} onChange={(e) => setTplName(e.target.value)} />
              <Input placeholder="Sample %" value={samplePct} onChange={(e) => setSamplePct(e.target.value)} />
              <Button type="submit" variant="outline">Save Template</Button>
            </form>
            <div className="mt-2 text-[11px] text-muted-foreground">
              Templates: {templates.length} • Gating Rules: {rules.length}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Record Quality Inspection</CardTitle>
            <CardDescription>Auto-computes PASSED / CONDITIONAL / FAILED</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleInspect} className="grid gap-2 grid-cols-5 text-xs">
              <Select value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
                <option value="GoodsReceiptNote">GRN Receipt</option>
                <option value="ProductionOrder">Production Batch</option>
              </Select>
              <Input value={inspectedQty} onChange={(e) => setInspectedQty(e.target.value)} placeholder="Inspected" />
              <Input value={passedQty} onChange={(e) => setPassedQty(e.target.value)} placeholder="Passed" />
              <Input value={failedQty} onChange={(e) => setFailedQty(e.target.value)} placeholder="Failed" />
              <Button type="submit">Log QC</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Inspection Worklist ({inspections.length})</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {inspections.map((ins) => (
            <div key={ins.id} className="flex justify-between rounded border p-2.5">
              <span>
                <strong>{ins.inspectionNumber}</strong> • {ins.sourceType} • Checked {ins.inspectedQty} (Pass {ins.passedQty} / Fail {ins.failedQty})
              </span>
              <Badge variant={ins.status === "PASSED" ? "success" : "destructive"}>{ins.status}</Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
