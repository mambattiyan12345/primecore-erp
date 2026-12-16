"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/input";

interface LedgerEntry {
  id: string;
  voucherNumber: string;
  voucherType: string;
  postingDate: string;
  costCentre: string;
  narration: string;
  baseDebit: string;
  baseCredit: string;
  runningBalance: string;
}

export default function LedgerBookPage() {
  const [accounts, setAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [accountId, setAccountId] = useState("");
  const [entries, setEntries] = useState<LedgerEntry[]>([]);

  useEffect(() => {
    fetch("/api/reports/ledger-book")
      .then((r) => r.json())
      .then((d) => {
        setAccounts(d.accounts ?? []);
        if (d.accounts?.[0]) setAccountId(d.accounts[0].id);
      });
  }, []);

  useEffect(() => {
    if (!accountId) return;
    fetch(`/api/reports/ledger-book?accountId=${accountId}`)
      .then((r) => r.json())
      .then((d) => setEntries(d.entries ?? []));
  }, [accountId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">Drill-Down Ledger Book</h1>
        <Select className="w-72" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
          ))}
        </Select>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">Posted Ledger Transactions</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/50">
              <tr>
                <th className="p-2">Date</th>
                <th className="p-2">Voucher #</th>
                <th className="p-2">Type</th>
                <th className="p-2">Cost Centre</th>
                <th className="p-2">Narration</th>
                <th className="p-2">Debit</th>
                <th className="p-2">Credit</th>
                <th className="p-2">Running Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="p-2">{e.postingDate}</td>
                  <td className="p-2 font-mono">{e.voucherNumber}</td>
                  <td className="p-2">{e.voucherType}</td>
                  <td className="p-2">{e.costCentre}</td>
                  <td className="p-2">{e.narration}</td>
                  <td className="p-2">{e.baseDebit}</td>
                  <td className="p-2">{e.baseCredit}</td>
                  <td className="p-2 font-semibold">{e.runningBalance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
