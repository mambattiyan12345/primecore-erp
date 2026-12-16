"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useErp } from "@/components/layout/ErpContext";

interface ExpenseCategory {
  id: string;
  code: string;
  name: string;
  policyLimit: string | null;
}

interface ExpenseClaimRow {
  id: string;
  claimNumber: string;
  claimDate: string;
  totalAmount: string;
  status: string;
  claimant: { fullName: string };
  voucher: { voucherNumber: string } | null;
}

export default function SpendExpensesPage() {
  const { organization } = useErp();
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [claims, setClaims] = useState<ExpenseClaimRow[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [categoryId, setCategoryId] = useState("");
  const [merchant, setMerchant] = useState("IndiGo Airlines");
  const [amount, setAmount] = useState("4500");
  const [notes, setNotes] = useState("Client site travel");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const [eRes, aRes] = await Promise.all([
      fetch("/api/spend/expenses"),
      fetch("/api/accounting/accounts"),
    ]);
    if (eRes.ok) {
      const ed = await eRes.json();
      setCategories(ed.categories ?? []);
      setClaims(ed.claims ?? []);
      if (!categoryId && ed.categories?.[0]) setCategoryId(ed.categories[0].id);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAccounts(ad.accounts ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmitClaim(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const today = new Date().toISOString().slice(0, 10);
    const bankAcc = accounts.find((a) => a.code === "1010")?.id ?? accounts[0]?.id;
    const res = await fetch("/api/spend/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CLAIM",
        claimDate: today,
        currencyCode: organization.baseCurrencyCode,
        settlementAccountId: bankAcc,
        notes,
        lines: [{ categoryId, expenseDate: today, merchant, amount }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to submit claim");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Spend Management & Employee Expense Claims</h1>
        <p className="text-xs text-muted-foreground">
          Enforces per-category policy limits and posts PAYMENT vouchers atomically
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Submit Expense Claim</CardTitle>
          <CardDescription>Checks category policy caps before posting</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmitClaim} className="grid gap-3 md:grid-cols-5">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.policyLimit ? `(Max ${c.policyLimit})` : ""}
                </option>
              ))}
            </Select>
            <Input value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="Merchant" required />
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" required />
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Business purpose" />
            <Button type="submit">Submit & Post</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Expense Claims Register</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/50">
                <tr>
                  <th className="p-2">Claim #</th>
                  <th className="p-2">Claimant</th>
                  <th className="p-2">Date</th>
                  <th className="p-2">Total</th>
                  <th className="p-2">Voucher #</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {claims.map((c) => (
                  <tr key={c.id}>
                    <td className="p-2 font-medium">{c.claimNumber}</td>
                    <td className="p-2">{c.claimant.fullName}</td>
                    <td className="p-2">{c.claimDate.slice(0, 10)}</td>
                    <td className="p-2">{c.totalAmount}</td>
                    <td className="p-2 font-mono">{c.voucher?.voucherNumber ?? "—"}</td>
                    <td className="p-2">
                      <Badge variant={c.status === "POSTED" ? "success" : "warning"}>{c.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
