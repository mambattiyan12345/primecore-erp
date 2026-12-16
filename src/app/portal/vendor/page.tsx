"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface VendorPortalPayload {
  organization: { name: string; baseCurrencyCode: string };
  vendor: { name: string; code: string; taxId: string | null };
  purchaseOrders: Array<{ id: string; poNumber: string; orderDate: string; grandTotal: string; status: string }>;
  bills: Array<{ id: string; billNumber: string; billDate: string; grandTotal: string; balanceDue: string; matchStatus: string }>;
  rfqs: Array<{ id: string; rfqNumber: string; title: string; status: string; invites: Array<{ quotedTotal: string | null }> }>;
  error?: string;
}

function VendorPortalInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [data, setData] = useState<VendorPortalPayload | null>(null);
  const [bidTotals, setBidTotals] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    if (!token) return;
    fetch(`/api/portal/vendor?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then(setData);
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitBid(rfqId: string) {
    const val = bidTotals[rfqId];
    if (!val) return;
    await fetch("/api/portal/vendor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, rfqId, quotedTotal: val }),
    });
    load();
  }

  if (!token) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center text-sm text-muted-foreground">
        Vendor Portal requires a valid access token URL (?token=...). Generate one from Sales/Parties.
      </div>
    );
  }
  if (!data) return <div className="p-8 text-center text-sm">Loading Vendor Portal...</div>;
  if (data.error) return <div className="p-8 text-center text-sm text-destructive">{data.error}</div>;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">{data.organization.name} — Vendor Portal</h1>
          <p className="text-xs text-muted-foreground">
            Supplier: {data.vendor.name} ({data.vendor.code}) • Tax ID: {data.vendor.taxId ?? "—"}
          </p>
        </div>
        <Badge variant="success">Supplier Self-Service</Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Open RFQs &amp; Submit Quote</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {data.rfqs.map((r) => (
              <div key={r.id} className="space-y-2 rounded border p-2.5">
                <div className="font-semibold">{r.rfqNumber} — {r.title} ({r.status})</div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Your Quote Total"
                    value={bidTotals[r.id] ?? r.invites[0]?.quotedTotal ?? ""}
                    onChange={(e) => setBidTotals((b) => ({ ...b, [r.id]: e.target.value }))}
                  />
                  <Button size="sm" onClick={() => submitBid(r.id)}>Submit Bid</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Purchase Orders &amp; Bills</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.purchaseOrders.map((po) => (
              <div key={po.id} className="flex justify-between rounded border p-2">
                <span>PO {po.poNumber}</span>
                <span>{po.grandTotal} ({po.status})</span>
              </div>
            ))}
            {data.bills.map((b) => (
              <div key={b.id} className="flex justify-between rounded border p-2">
                <span>Bill {b.billNumber} • {b.matchStatus}</span>
                <span>Due {b.balanceDue}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function VendorPortalPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs">Loading Vendor Portal...</div>}>
      <VendorPortalInner />
    </Suspense>
  );
}
