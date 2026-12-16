"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";

interface PartyAddressRow {
  id: string;
  label: string;
  addressLine1: string;
  city: string;
  state: string | null;
  postalCode: string | null;
}

interface PartyRow {
  id: string;
  code: string;
  name: string;
  partyType: string;
  currencyCode: string;
  taxId: string | null;
  placeOfSupply: string | null;
  email: string | null;
  phone: string | null;
  creditLimit: string;
  paymentTermsDays: number;
  msmeUdyamNumber: string | null;
  interestRatePct: string;
  addresses?: PartyAddressRow[];
}

export default function PartiesPage() {
  const { activeTaxRegime } = useErp();
  const taxMeta = TAX_REGIMES[activeTaxRegime];

  const [parties, setParties] = useState<PartyRow[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [partyType, setPartyType] = useState<"CUSTOMER" | "VENDOR" | "BOTH">("CUSTOMER");
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [taxId, setTaxId] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [creditLimit, setCreditLimit] = useState("100000");
  const [paymentTermsDays, setPaymentTermsDays] = useState("30");
  const [msmeUdyamNumber, setMsmeUdyamNumber] = useState("");
  const [interestRatePct, setInterestRatePct] = useState("18");

  const [addrPartyId, setAddrPartyId] = useState("");
  const [addrLabel, setAddrLabel] = useState("Shipping");
  const [addrLine1, setAddrLine1] = useState("");
  const [addrCity, setAddrCity] = useState("");
  const [addrState, setAddrState] = useState("");
  const [portalLink, setPortalLink] = useState<string | null>(null);

  async function load() {
    const res = await fetch("/api/sales/parties");
    if (res.ok) {
      const data = await res.json();
      setParties(data.parties ?? []);
      if (!addrPartyId && data.parties?.[0]) setAddrPartyId(data.parties[0].id);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/sales/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        name,
        partyType,
        currencyCode,
        taxId,
        placeOfSupply,
        email,
        phone,
        creditLimit,
        paymentTermsDays: Number(paymentTermsDays),
        msmeUdyamNumber,
        interestRatePct,
      }),
    });
    if (res.ok) {
      setCode("");
      setName("");
      setTaxId("");
      setEmail("");
      setPhone("");
      await load();
    }
  }

  async function handleAddAddress(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/sales/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "ADDRESS",
        partyId: addrPartyId,
        label: addrLabel,
        addressLine1: addrLine1,
        city: addrCity,
        state: addrState,
      }),
    });
    if (res.ok) {
      setAddrLine1("");
      setAddrCity("");
      await load();
    }
  }

  async function handleGeneratePortal(party: PartyRow) {
    const role = party.partyType === "VENDOR" ? "VENDOR" : "CUSTOMER";
    const res = await fetch("/api/sales/parties", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "PORTAL_TOKEN", partyId: party.id, portalRole: role }),
    });
    const d = await res.json();
    if (res.ok && d.portalToken?.token) {
      const path = role === "VENDOR" ? `/portal/vendor?token=${d.portalToken.token}` : `/portal/customer?token=${d.portalToken.token}`;
      const fullUrl = `${window.location.origin}${path}`;
      setPortalLink(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {
        // ignore clipboard block
      }
    }
  }

  const columns: ColumnDef<PartyRow>[] = [
    { accessorKey: "code", header: "Code" },
    {
      accessorKey: "name",
      header: "Party Name",
      cell: ({ row }) => (
        <div>
          <div className="font-semibold">{row.original.name}</div>
          <div className="text-[11px] text-muted-foreground">
            {row.original.email ?? ""} {row.original.phone ? `• ${row.original.phone}` : ""}
          </div>
        </div>
      ),
    },
    {
      accessorKey: "partyType",
      header: "Role",
      cell: ({ row }) => <Badge variant="outline">{row.original.partyType}</Badge>,
    },
    { accessorKey: "currencyCode", header: "Curr" },
    { accessorKey: "taxId", header: taxMeta.taxIdLabel, cell: ({ row }) => row.original.taxId ?? "—" },
    { accessorKey: "creditLimit", header: "Credit Limit" },
    {
      id: "msme",
      header: "MSME / Addresses",
      cell: ({ row }) => (
        <span className="text-[11px]">
          {row.original.msmeUdyamNumber ? `UDYAM: ${row.original.msmeUdyamNumber}` : "—"} •{" "}
          {row.original.addresses?.length ?? 0} addr
        </span>
      ),
    },
    {
      id: "portal",
      header: "Self-Service Portal",
      cell: ({ row }) => (
        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => handleGeneratePortal(row.original)}>
          Portal Link
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Unified Customers &amp; Vendors Directory</h1>
        <p className="text-xs text-muted-foreground">
          Multi-address book, {taxMeta.taxIdLabel}, Credit Limit, MSME UDYAM &amp; Self-Service Portal links
        </p>
      </div>

      {portalLink && (
        <div className="rounded border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
          Portal URL (copied):{" "}
          <a href={portalLink} target="_blank" rel="noreferrer" className="font-mono underline">
            {portalLink}
          </a>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Add Customer / Vendor</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="grid gap-2 md:grid-cols-4 text-xs">
              <Input required placeholder="Code (CUST-002)" value={code} onChange={(e) => setCode(e.target.value)} />
              <Input required placeholder="Legal / Trade Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Select value={partyType} onChange={(e) => setPartyType(e.target.value as "CUSTOMER" | "VENDOR" | "BOTH")}>
                <option value="CUSTOMER">Customer</option>
                <option value="VENDOR">Vendor</option>
                <option value="BOTH">Both</option>
              </Select>
              <Select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
                <option value="AED">AED</option>
              </Select>
              <Input placeholder={taxMeta.taxIdLabel} value={taxId} onChange={(e) => setTaxId(e.target.value)} />
              <Input placeholder="Place of Supply / State" value={placeOfSupply} onChange={(e) => setPlaceOfSupply(e.target.value)} />
              <Input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Input placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Input placeholder="Credit Limit" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
              <Input placeholder="Terms (days)" value={paymentTermsDays} onChange={(e) => setPaymentTermsDays(e.target.value)} />
              <Input placeholder="MSME UDYAM #" value={msmeUdyamNumber} onChange={(e) => setMsmeUdyamNumber(e.target.value)} />
              <Button type="submit">Save Party</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Add Billing / Shipping Address</CardTitle>
            <CardDescription>Attach multiple site addresses</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddAddress} className="space-y-2 text-xs">
              <Select value={addrPartyId} onChange={(e) => setAddrPartyId(e.target.value)}>
                {parties.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Input placeholder="Label (Billing/Shipping)" value={addrLabel} onChange={(e) => setAddrLabel(e.target.value)} required />
                <Input placeholder="City" value={addrCity} onChange={(e) => setAddrCity(e.target.value)} required />
              </div>
              <Input placeholder="Address Line 1" value={addrLine1} onChange={(e) => setAddrLine1(e.target.value)} required />
              <Input placeholder="State / Region" value={addrState} onChange={(e) => setAddrState(e.target.value)} />
              <Button type="submit" variant="outline" className="w-full" disabled={!addrPartyId}>Add Address</Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <DataGrid columns={columns} data={parties} searchPlaceholder="Search customers & vendors..." />
    </div>
  );
}
