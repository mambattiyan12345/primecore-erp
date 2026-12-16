"use client";

import React, { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { TAX_REGIMES } from "@/lib/tax/regimes";

interface PartyRow {
  id: string;
  code: string;
  name: string;
  partyType: string;
  currencyCode: string;
  taxId: string | null;
  placeOfSupply: string | null;
  paymentTermsDays: number;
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

  async function load() {
    const res = await fetch("/api/sales/parties");
    if (res.ok) {
      const data = await res.json();
      setParties(data.parties ?? []);
    }
  }

  useEffect(() => {
    load();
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
      }),
    });
    if (res.ok) {
      setCode("");
      setName("");
      setTaxId("");
      await load();
    }
  }

  const columns: ColumnDef<PartyRow>[] = [
    { accessorKey: "code", header: "Code" },
    { accessorKey: "name", header: "Party Name" },
    {
      accessorKey: "partyType",
      header: "Role",
      cell: ({ row }) => <Badge variant="outline">{row.original.partyType}</Badge>,
    },
    { accessorKey: "currencyCode", header: "Currency" },
    { accessorKey: "taxId", header: taxMeta.taxIdLabel, cell: ({ row }) => row.original.taxId ?? "—" },
    { accessorKey: "placeOfSupply", header: "Region / POS", cell: ({ row }) => row.original.placeOfSupply ?? "—" },
    { accessorKey: "paymentTermsDays", header: "Terms (Days)" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Unified Customers & Vendors Directory</h1>
        <p className="text-xs text-muted-foreground">
          Multi-currency parties with {taxMeta.taxIdLabel} and credit controls
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add Customer / Vendor</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-3 md:grid-cols-6">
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
            </Select>
            <Input placeholder={taxMeta.taxIdLabel} value={taxId} onChange={(e) => setTaxId(e.target.value)} />
            <Button type="submit">Save Party</Button>
          </form>
        </CardContent>
      </Card>

      <DataGrid columns={columns} data={parties} searchPlaceholder="Search customers & vendors..." />
    </div>
  );
}
