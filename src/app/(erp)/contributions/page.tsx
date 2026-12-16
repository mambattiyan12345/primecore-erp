"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function ContributionsPage() {
  const [funds, setFunds] = useState<Array<{ id: string; code: string; name: string; targetAmount: string; collectedTotal: string; isRestricted: boolean }>>([]);
  const [donors, setDonors] = useState<Array<{ id: string; name: string; donorType: string; panOrTaxId: string | null; isForeign: boolean }>>([]);
  const [donations, setDonations] = useState<Array<{ id: string; receiptNumber: string; donationDate: string; amount: string; currencyCode: string; form10bdRef: string | null; fund: { name: string }; donor: { name: string } }>>([]);

  const [fundCode, setFundCode] = useState("");
  const [fundName, setFundName] = useState("");
  const [targetAmount, setTargetAmount] = useState("500000");

  const [donorName, setDonorName] = useState("");
  const [donorPan, setDonorPan] = useState("");
  const [donorType, setDonorType] = useState("INDIVIDUAL");

  const [selFundId, setSelFundId] = useState("");
  const [selDonorId, setSelDonorId] = useState("");
  const [donationAmount, setDonationAmount] = useState("25000");
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/contributions");
    if (res.ok) {
      const d = await res.json();
      setFunds(d.funds ?? []);
      setDonors(d.donors ?? []);
      setDonations(d.donations ?? []);
      if (!selFundId && d.funds?.[0]) setSelFundId(d.funds[0].id);
      if (!selDonorId && d.donors?.[0]) setSelDonorId(d.donors[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitAction(payload: Record<string, unknown>, okText: string) {
    const res = await fetch("/api/contributions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setMessage(okText);
      await load();
      return true;
    }
    return false;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Contributions, Restricted Funds, Donors & Form 10BD / CSR Receipts</h1>
        <p className="text-xs text-muted-foreground">Dedicated NGO / Trust / CSR Contributions workspace</p>
      </div>

      {message && <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm">Create Contribution Fund</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await submitAction({ kind: "FUND", code: fundCode, name: fundName, targetAmount, isRestricted: true }, "Fund created.")) {
                  setFundCode("");
                  setFundName("");
                }
              }}
              className="grid gap-2"
            >
              <Input required placeholder="EDU-CSR" value={fundCode} onChange={(e) => setFundCode(e.target.value)} />
              <Input required placeholder="Education & Scholarship Fund" value={fundName} onChange={(e) => setFundName(e.target.value)} />
              <div className="flex gap-2">
                <Input value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} placeholder="Target" />
                <Button type="submit">Create Fund</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Register Donor / CSR Partner</CardTitle></CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await submitAction({ kind: "DONOR", name: donorName, panOrTaxId: donorPan, donorType }, "Donor registered.")) {
                  setDonorName("");
                  setDonorPan("");
                }
              }}
              className="grid gap-2"
            >
              <Input required placeholder="Donor / Foundation Name" value={donorName} onChange={(e) => setDonorName(e.target.value)} />
              <Input placeholder="PAN / 80G / EIN" value={donorPan} onChange={(e) => setDonorPan(e.target.value)} />
              <div className="flex gap-2">
                <Select value={donorType} onChange={(e) => setDonorType(e.target.value)}>
                  <option value="INDIVIDUAL">Individual</option>
                  <option value="CORPORATE">Corporate (CSR)</option>
                  <option value="FOUNDATION">Foundation</option>
                </Select>
                <Button type="submit">Add Donor</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Record Contribution Receipt</CardTitle>
            <CardDescription>Auto-generates 80G / Form 10BD tracking ref</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await submitAction(
                  {
                    kind: "DONATION",
                    fundId: selFundId,
                    donorId: selDonorId,
                    donationDate: new Date().toISOString().slice(0, 10),
                    amount: donationAmount,
                  },
                  "Donation receipt recorded."
                );
              }}
              className="grid gap-2"
            >
              <Select value={selFundId} onChange={(e) => setSelFundId(e.target.value)}>
                {funds.map((f) => <option key={f.id} value={f.id}>{f.code} — {f.name}</option>)}
              </Select>
              <Select value={selDonorId} onChange={(e) => setSelDonorId(e.target.value)}>
                {donors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <div className="flex gap-2">
                <Input required value={donationAmount} onChange={(e) => setDonationAmount(e.target.value)} placeholder="Amount" />
                <Button type="submit" disabled={!selFundId || !selDonorId}>Issue Receipt</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Funds Progress</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {funds.map((f) => (
              <div key={f.id} className="flex justify-between rounded border p-2.5">
                <span><strong>{f.code}</strong> — {f.name}</span>
                <span className="font-mono">Raised: <strong>{f.collectedTotal}</strong> / {f.targetAmount}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Contribution Receipts (Form 10BD)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {donations.map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded border p-2.5">
                <span><strong>{d.receiptNumber}</strong> • {d.donor.name} → {d.fund.name}</span>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{d.form10bdRef ?? "80G"}</Badge>
                  <strong className="font-mono">{d.currencyCode} {d.amount}</strong>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
