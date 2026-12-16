"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default function BankReconciliationPage() {
  const [bankAccounts, setBankAccounts] = useState<Array<{ id: string; bankName: string; accountNumberMasked: string }>>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Array<{ id: string; code: string; name: string; isBankOrCash: boolean }>>([]);
  const [imports, setImports] = useState<Array<{ id: string; fileName: string; totalLines: number; lines: Array<{ id: string; txnDate: string; description: string; debitAmount: string; creditAmount: string; matchStatus: string }> }>>([]);

  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [bankName, setBankName] = useState("HDFC Corporate Bank");
  const [accountNumberMasked, setAccountNumberMasked] = useState("XXXX-4821");
  const [selectedBankId, setSelectedBankId] = useState("");
  const [csvText, setCsvText] = useState(
    "Date,Description,Reference,Debit,Credit\n2026-12-16,Customer Settlement NEFT,UTR901,0,59000.00\n2026-12-16,Bank SMS Charges,CHG01,118.00,0"
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function load() {
    const [bRes, aRes] = await Promise.all([
      fetch("/api/banking/reconcile"),
      fetch("/api/accounting/accounts"),
    ]);
    if (bRes.ok) {
      const bd = await bRes.json();
      setBankAccounts(bd.bankAccounts ?? []);
      setImports(bd.imports ?? []);
      if (!selectedBankId && bd.bankAccounts?.[0]) setSelectedBankId(bd.bankAccounts[0].id);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      const banks = (ad.accounts ?? []).filter((a: { isBankOrCash: boolean }) => a.isBankOrCash);
      setLedgerAccounts(banks.length > 0 ? banks : ad.accounts ?? []);
      if (!ledgerAccountId && (banks[0] || ad.accounts?.[0])) {
        setLedgerAccountId((banks[0] ?? ad.accounts[0]).id);
      }
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateBank(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/banking/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "BANK_ACCOUNT", ledgerAccountId, bankName, accountNumberMasked }),
    });
    await load();
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/banking/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "IMPORT_CSV",
        bankAccountId: selectedBankId,
        fileName: "bank_feed.csv",
        csvText,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(`Imported ${data.totalLines} lines; auto-matched ${data.autoMatchedCount} against posted ledger vouchers.`);
      await load();
    } else {
      setStatusMsg(data.error ?? "Import failed");
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Banking & Automated Statement Reconciliation</h1>

      {statusMsg && <div className="rounded-md border bg-card p-3 text-xs">{statusMsg}</div>}

      <Card>
        <CardHeader><CardTitle>Link Bank Ledger</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={handleCreateBank} className="grid gap-3 md:grid-cols-4">
            <Select value={ledgerAccountId} onChange={(e) => setLedgerAccountId(e.target.value)}>
              {ledgerAccounts.map((a) => (
                <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
              ))}
            </Select>
            <Input value={bankName} onChange={(e) => setBankName(e.target.value)} required />
            <Input value={accountNumberMasked} onChange={(e) => setAccountNumberMasked(e.target.value)} required />
            <Button type="submit">Register Bank</Button>
          </form>
        </CardContent>
      </Card>

      {bankAccounts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Import Bank Statement CSV & Auto-Match</CardTitle>
            <CardDescription>Matches statement credits/debits against posted VoucherLines (±7 days)</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleImportCsv} className="space-y-3">
              <Select value={selectedBankId} onChange={(e) => setSelectedBankId(e.target.value)}>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>{b.bankName} ({b.accountNumberMasked})</option>
                ))}
              </Select>
              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full rounded-md border bg-background p-2 font-mono text-xs"
              />
              <Button type="submit">Import & Auto-Reconcile</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {imports.map((imp) => (
        <Card key={imp.id}>
          <CardHeader><CardTitle className="text-sm">{imp.fileName} ({imp.totalLines} lines)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {imp.lines.map((l) => (
              <div key={l.id} className="flex justify-between rounded border p-2">
                <span>{l.txnDate.slice(0, 10)} • {l.description} (Dr {l.debitAmount} / Cr {l.creditAmount})</span>
                <Badge variant={l.matchStatus === "MATCHED" ? "success" : "warning"}>{l.matchStatus}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
