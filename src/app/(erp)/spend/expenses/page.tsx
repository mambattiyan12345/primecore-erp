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

interface CardRow {
  id: string;
  cardLabel: string;
  last4: string;
  holderName: string;
  monthlyLimit: string;
  transactions: Array<{ id: string; txnDate: string; merchant: string; amount: string; isReconciled: boolean }>;
}

interface TripRow {
  id: string;
  tripNumber: string;
  employeeName: string;
  destination: string;
  estimatedBudget: string;
  status: string;
}

export default function SpendExpensesPage() {
  const { organization } = useErp();
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [claims, setClaims] = useState<ExpenseClaimRow[]>([]);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);

  const [categoryId, setCategoryId] = useState("");
  const [merchant, setMerchant] = useState("IndiGo Airlines");
  const [amount, setAmount] = useState("4500");
  const [notes, setNotes] = useState("Client site travel");

  const [catCode, setCatCode] = useState("");
  const [catName, setCatName] = useState("");
  const [catLimit, setCatLimit] = useState("10000");

  const [cardLabel, setCardLabel] = useState("Corp Visa");
  const [last4, setLast4] = useState("4422");
  const [holderName, setHolderName] = useState("Travel Desk");
  const [cardLimit, setCardLimit] = useState("200000");
  const [txnCardId, setTxnCardId] = useState("");
  const [txnMerchant, setTxnMerchant] = useState("AWS Cloud");
  const [txnAmt, setTxnAmt] = useState("8500");

  const [tripEmp, setTripEmp] = useState("Aarav Mehta");
  const [tripDest, setTripDest] = useState("Bengaluru");
  const [tripBudget, setTripBudget] = useState("25000");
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
      setCards(ed.cards ?? []);
      setTrips(ed.trips ?? []);
      if (!categoryId && ed.categories?.[0]) setCategoryId(ed.categories[0].id);
      if (!txnCardId && ed.cards?.[0]) setTxnCardId(ed.cards[0].id);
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
    if (!res.ok) setError(data.error ?? "Failed to submit claim");
    await load();
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    const expAcc = accounts.find((a) => a.code.startsWith("6") || a.code.startsWith("5"))?.id ?? accounts[0]?.id;
    await fetch("/api/spend/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "CATEGORY", code: catCode, name: catName, accountId: expAcc, policyLimit: catLimit }),
    });
    setCatCode("");
    setCatName("");
    await load();
  }

  async function handleAddCard(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/spend/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "CARD", cardLabel, last4, holderName, monthlyLimit: cardLimit }),
    });
    await load();
  }

  async function handleAddCardTxn(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/spend/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CARD_TXN",
        cardId: txnCardId,
        txnDate: new Date().toISOString().slice(0, 10),
        merchant: txnMerchant,
        amount: txnAmt,
      }),
    });
    await load();
  }

  async function handleAddTrip(e: React.FormEvent) {
    e.preventDefault();
    const today = new Date().toISOString().slice(0, 10);
    await fetch("/api/spend/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "TRIP",
        employeeName: tripEmp,
        destination: tripDest,
        startDate: today,
        endDate: today,
        estimatedBudget: tripBudget,
      }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Spend Management, Travel Trips &amp; Corporate Cards</h1>
        <p className="text-xs text-muted-foreground">
          Enforces per-category policy limits, posts PAYMENT vouchers, and tracks cards &amp; business trips
        </p>
      </div>

      {error && <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Create Expense Category</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreateCategory} className="grid gap-2 grid-cols-4 text-xs">
              <Input required placeholder="Code" value={catCode} onChange={(e) => setCatCode(e.target.value)} />
              <Input required placeholder="Category Name" value={catName} onChange={(e) => setCatName(e.target.value)} />
              <Input placeholder="Limit" value={catLimit} onChange={(e) => setCatLimit(e.target.value)} />
              <Button type="submit" variant="outline">Add Category</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Create Travel Trip</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleAddTrip} className="grid gap-2 grid-cols-4 text-xs">
              <Input required placeholder="Employee" value={tripEmp} onChange={(e) => setTripEmp(e.target.value)} />
              <Input required placeholder="Destination" value={tripDest} onChange={(e) => setTripDest(e.target.value)} />
              <Input required placeholder="Budget" value={tripBudget} onChange={(e) => setTripBudget(e.target.value)} />
              <Button type="submit" variant="outline">Log Trip</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Submit Expense Claim</CardTitle>
          <CardDescription>Checks category policy caps before posting</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmitClaim} className="grid gap-3 md:grid-cols-5 text-xs">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name} {c.policyLimit ? `(Max ${c.policyLimit})` : ""}</option>)}
            </Select>
            <Input value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="Merchant" required />
            <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" required />
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Purpose" />
            <Button type="submit">Submit &amp; Post</Button>
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Corporate Cards &amp; Feed</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            <form onSubmit={handleAddCard} className="grid grid-cols-5 gap-2">
              <Input value={cardLabel} onChange={(e) => setCardLabel(e.target.value)} placeholder="Label" required />
              <Input value={last4} onChange={(e) => setLast4(e.target.value)} placeholder="Last4" maxLength={4} required />
              <Input value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder="Holder" required />
              <Input value={cardLimit} onChange={(e) => setCardLimit(e.target.value)} placeholder="Limit" required />
              <Button type="submit" variant="outline">Add Card</Button>
            </form>
            {cards.length > 0 && (
              <form onSubmit={handleAddCardTxn} className="grid grid-cols-4 gap-2">
                <Select value={txnCardId} onChange={(e) => setTxnCardId(e.target.value)}>
                  {cards.map((c) => <option key={c.id} value={c.id}>{c.cardLabel} (••{c.last4})</option>)}
                </Select>
                <Input value={txnMerchant} onChange={(e) => setTxnMerchant(e.target.value)} required />
                <Input value={txnAmt} onChange={(e) => setTxnAmt(e.target.value)} required />
                <Button type="submit" variant="outline">Log Card Txn</Button>
              </form>
            )}
            {cards.map((c) => (
              <div key={c.id} className="rounded border p-2">
                <div className="font-semibold">{c.cardLabel} (••{c.last4}) — {c.holderName} • Limit {c.monthlyLimit}</div>
                <div className="text-[11px] text-muted-foreground">Recent feeds: {c.transactions.map((t) => `${t.merchant} (${t.amount})`).join(", ") || "None"}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Expense Claims &amp; Travel Trips</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {claims.map((c) => (
              <div key={c.id} className="flex justify-between rounded border p-2">
                <span><strong>{c.claimNumber}</strong> • {c.claimant.fullName} • {c.totalAmount}</span>
                <Badge variant="success">{c.status}</Badge>
              </div>
            ))}
            {trips.map((t) => (
              <div key={t.id} className="flex justify-between rounded border p-2">
                <span><strong>{t.tripNumber}</strong> • {t.employeeName} → {t.destination}</span>
                <span>Budget: {t.estimatedBudget}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
