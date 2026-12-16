"use client";

import React, { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface StatementLineRow {
  id: string;
  txnDate: string;
  description: string;
  debitAmount: string;
  creditAmount: string;
  matchStatus: string;
}

interface ChequeRow {
  id: string;
  chequeNumber: string;
  payee: string;
  amount: string;
  chequeDate: string;
  status: string;
  bankAccount: { bankName: string; accountNumberMasked: string };
}

export default function BankReconciliationPage() {
  const [bankAccounts, setBankAccounts] = useState<Array<{ id: string; bankName: string; accountNumberMasked: string }>>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<Array<{ id: string; code: string; name: string; isBankOrCash: boolean }>>([]);
  const [allAccounts, setAllAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [imports, setImports] = useState<Array<{ id: string; fileName: string; totalLines: number; lines: StatementLineRow[] }>>([]);
  const [rules, setRules] = useState<Array<{ id: string; name: string; pattern: string }>>([]);
  const [voucherLines, setVoucherLines] = useState<Array<{ id: string; baseDebit: string; baseCredit: string; voucher: { voucherNumber: string; postingDate: string } }>>([]);
  const [cheques, setCheques] = useState<ChequeRow[]>([]);

  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [bankName, setBankName] = useState("HDFC Corporate Bank");
  const [accountNumberMasked, setAccountNumberMasked] = useState("XXXX-4821");
  const [selectedBankId, setSelectedBankId] = useState("");
  const [csvText, setCsvText] = useState(
    "Date,Description,Reference,Debit,Credit\n2026-12-16,Customer Settlement NEFT,UTR901,0,59000.00\n2026-12-16,Bank SMS Charges,CHG01,118.00,0"
  );

  const [ruleName, setRuleName] = useState("Bank Charges Auto-Tag");
  const [rulePattern, setRulePattern] = useState("SMS Charges");
  const [ruleTargetAccId, setRuleTargetAccId] = useState("");

  const [chequeNo, setChequeNo] = useState("CHQ-1001");
  const [payee, setPayee] = useState("");
  const [chequeAmt, setChequeAmt] = useState("15000");
  const [chequeDate, setChequeDate] = useState(new Date().toISOString().slice(0, 10));
  const [matchPick, setMatchPick] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function load() {
    const [bRes, aRes, cRes] = await Promise.all([
      fetch("/api/banking/reconcile"),
      fetch("/api/accounting/accounts"),
      fetch("/api/banking/cheques"),
    ]);
    if (bRes.ok) {
      const bd = await bRes.json();
      setBankAccounts(bd.bankAccounts ?? []);
      setImports(bd.imports ?? []);
      setRules(bd.rules ?? []);
      setVoucherLines(bd.voucherLines ?? []);
      if (!selectedBankId && bd.bankAccounts?.[0]) setSelectedBankId(bd.bankAccounts[0].id);
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAllAccounts(ad.accounts ?? []);
      const banks = (ad.accounts ?? []).filter((a: { isBankOrCash: boolean }) => a.isBankOrCash);
      setLedgerAccounts(banks.length > 0 ? banks : ad.accounts ?? []);
      if (!ledgerAccountId && (banks[0] || ad.accounts?.[0])) {
        setLedgerAccountId((banks[0] ?? ad.accounts[0]).id);
      }
      if (!ruleTargetAccId && ad.accounts?.[0]) setRuleTargetAccId(ad.accounts[0].id);
    }
    if (cRes.ok) {
      const cd = await cRes.json();
      setCheques(cd.cheques ?? []);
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

  async function handleManualMatch(statementLineId: string, unmatch = false) {
    const pickedVoucherLineId = matchPick[statementLineId] ?? voucherLines[0]?.id;
    const vl = voucherLines.find((v) => v.id === pickedVoucherLineId);
    await fetch("/api/banking/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "MANUAL_MATCH",
        statementLineId,
        voucherLineId: unmatch ? null : pickedVoucherLineId,
        matchedVoucherNo: unmatch ? null : vl?.voucher.voucherNumber ?? "MANUAL",
        unmatch,
      }),
    });
    await load();
  }

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/banking/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "CREATE_RULE",
        name: ruleName,
        pattern: rulePattern,
        targetAccountId: ruleTargetAccId,
      }),
    });
    await load();
  }

  async function handleIssueCheque(e: React.FormEvent) {
    e.preventDefault();
    await fetch("/api/banking/cheques", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bankAccountId: selectedBankId,
        chequeNumber: chequeNo,
        payee,
        amount: chequeAmt,
        chequeDate,
      }),
    });
    setPayee("");
    await load();
  }

  async function handleChequeStatus(chequeId: string, status: string) {
    await fetch("/api/banking/cheques", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chequeId, status }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Banking, Manual/Auto BRS, Rules &amp; Cheque Register</h1>

      {statusMsg && <div className="rounded-md border bg-card p-3 text-xs">{statusMsg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Link Bank Ledger</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreateBank} className="grid gap-2 md:grid-cols-4 text-xs">
              <Select value={ledgerAccountId} onChange={(e) => setLedgerAccountId(e.target.value)}>
                {ledgerAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </Select>
              <Input value={bankName} onChange={(e) => setBankName(e.target.value)} required />
              <Input value={accountNumberMasked} onChange={(e) => setAccountNumberMasked(e.target.value)} required />
              <Button type="submit">Register Bank</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Bank Match Rules</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <form onSubmit={handleCreateRule} className="grid gap-2 grid-cols-4">
              <Input value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Rule Name" required />
              <Input value={rulePattern} onChange={(e) => setRulePattern(e.target.value)} placeholder="Text Pattern" required />
              <Select value={ruleTargetAccId} onChange={(e) => setRuleTargetAccId(e.target.value)}>
                {allAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </Select>
              <Button type="submit" variant="outline">Save Rule</Button>
            </form>
            <div className="text-[11px] text-muted-foreground">Active Rules: {rules.map((r) => `${r.name} ("${r.pattern}")`).join(", ") || "None"}</div>
          </CardContent>
        </Card>
      </div>

      {bankAccounts.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Import Bank Statement CSV &amp; Auto-Match</CardTitle>
              <CardDescription>Matches credits/debits against posted VoucherLines (±7 days)</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleImportCsv} className="space-y-3">
                <Select value={selectedBankId} onChange={(e) => setSelectedBankId(e.target.value)}>
                  {bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.bankName} ({b.accountNumberMasked})</option>)}
                </Select>
                <textarea rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full rounded-md border bg-background p-2 font-mono text-xs" />
                <Button type="submit">Import &amp; Auto-Reconcile</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Issue Cheque / PDC Register</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-xs">
              <form onSubmit={handleIssueCheque} className="grid gap-2 md:grid-cols-2">
                <Input placeholder="Cheque #" value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} required />
                <Input placeholder="Payee Name" value={payee} onChange={(e) => setPayee(e.target.value)} required />
                <Input placeholder="Amount" value={chequeAmt} onChange={(e) => setChequeAmt(e.target.value)} required />
                <Input type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} required />
                <Button type="submit" className="md:col-span-2" variant="outline">Record Cheque</Button>
              </form>
              {cheques.slice(0, 6).map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded border p-2">
                  <span>{c.chequeNumber} • {c.payee} • {c.amount} ({c.chequeDate.slice(0, 10)})</span>
                  <div className="flex items-center gap-1">
                    <Badge variant={c.status === "CLEARED" ? "success" : "warning"}>{c.status}</Badge>
                    {c.status !== "CLEARED" && (
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[10px]" onClick={() => handleChequeStatus(c.id, "CLEARED")}>
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {imports.map((imp) => (
        <Card key={imp.id}>
          <CardHeader><CardTitle className="text-sm">{imp.fileName} ({imp.totalLines} lines)</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {imp.lines.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2">
                <span>{l.txnDate.slice(0, 10)} • {l.description} (Dr {l.debitAmount} / Cr {l.creditAmount})</span>
                <div className="flex items-center gap-2">
                  {l.matchStatus === "UNMATCHED" ? (
                    <>
                      <Select
                        className="h-7 w-44 text-[11px]"
                        value={matchPick[l.id] ?? voucherLines[0]?.id ?? ""}
                        onChange={(e) => setMatchPick((m) => ({ ...m, [l.id]: e.target.value }))}
                      >
                        {voucherLines.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.voucher.voucherNumber} (Dr {v.baseDebit} / Cr {v.baseCredit})
                          </option>
                        ))}
                      </Select>
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => handleManualMatch(l.id, false)}>
                        Match
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => handleManualMatch(l.id, true)}>
                      Unmatch
                    </Button>
                  )}
                  <Badge variant={l.matchStatus === "UNMATCHED" ? "warning" : "success"}>{l.matchStatus}</Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
