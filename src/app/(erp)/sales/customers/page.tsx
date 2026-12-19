"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MapPinPlus, Plus } from "lucide-react";
import { Field, Input, Select, Badge } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SlideOver } from "@/components/ui/slide-over";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataGrid } from "@/components/shared/DataGrid";
import { useErp } from "@/components/layout/ErpContext";
import { formatCurrency } from "@/lib/decimal";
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

const ROLE_FILTERS = ["ALL", "CUSTOMER", "VENDOR", "BOTH"] as const;

function humanizeRole(role: string) {
  if (role === "ALL") return "All Parties";
  return role.charAt(0) + role.slice(1).toLowerCase();
}

export default function PartiesPage() {
  const { activeTaxRegime } = useErp();
  const taxMeta = TAX_REGIMES[activeTaxRegime];

  const [parties, setParties] = useState<PartyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleFilter, setRoleFilter] = useState<(typeof ROLE_FILTERS)[number]>("ALL");
  const [partyDrawerOpen, setPartyDrawerOpen] = useState(false);
  const [addrDrawerOpen, setAddrDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setLoading(true);
    try {
      const res = await fetch("/api/sales/parties");
      if (res.ok) {
        const data = await res.json();
        setParties(data.parties ?? []);
        if (!addrPartyId && data.parties?.[0]) setAddrPartyId(data.parties[0].id);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to save party");
        return;
      }
      setCode("");
      setName("");
      setTaxId("");
      setEmail("");
      setPhone("");
      setPlaceOfSupply("");
      setMsmeUdyamNumber("");
      setPartyDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddAddress(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d.error ?? "Failed to add address");
        return;
      }
      setAddrLine1("");
      setAddrCity("");
      setAddrState("");
      setAddrDrawerOpen(false);
      await load();
    } finally {
      setSubmitting(false);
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
      const path =
        role === "VENDOR"
          ? `/portal/vendor?token=${d.portalToken.token}`
          : `/portal/customer?token=${d.portalToken.token}`;
      const fullUrl = `${window.location.origin}${path}`;
      setPortalLink(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {
        // ignore clipboard block
      }
    }
  }

  const filteredParties = useMemo(() => {
    if (roleFilter === "ALL") return parties;
    return parties.filter((p) => p.partyType === roleFilter);
  }, [parties, roleFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: parties.length };
    for (const p of parties) {
      map[p.partyType] = (map[p.partyType] ?? 0) + 1;
    }
    return map;
  }, [parties]);

  const columns: ColumnDef<PartyRow>[] = [
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium text-foreground">{row.original.code}</span>
      ),
    },
    {
      accessorKey: "name",
      header: "Party Name",
      cell: ({ row }) => (
        <div>
          <div className="font-medium text-foreground">{row.original.name}</div>
          {(row.original.email || row.original.phone) && (
            <div className="text-[11px] text-muted-foreground">
              {[row.original.email, row.original.phone].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      ),
    },
    {
      accessorKey: "partyType",
      header: "Role",
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.partyType === "CUSTOMER"
              ? "default"
              : row.original.partyType === "VENDOR"
              ? "warning"
              : "secondary"
          }
          dot
        >
          {humanizeRole(row.original.partyType)}
        </Badge>
      ),
    },
    {
      accessorKey: "currencyCode",
      header: "Curr",
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.currencyCode}
        </span>
      ),
    },
    {
      accessorKey: "taxId",
      header: taxMeta.taxIdLabel,
      cell: ({ row }) => (
        <span className="font-mono text-[11px] text-muted-foreground">
          {row.original.taxId ?? "—"}
        </span>
      ),
    },
    {
      accessorKey: "creditLimit",
      header: "Credit Limit",
      meta: { align: "right" },
      accessorFn: (row) => Number(row.creditLimit),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {formatCurrency(row.original.creditLimit, row.original.currencyCode)}
        </span>
      ),
    },
    {
      id: "msme",
      header: "MSME / Addresses",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="text-[11px] text-muted-foreground">
          {row.original.msmeUdyamNumber ? `UDYAM: ${row.original.msmeUdyamNumber}` : "—"} ·{" "}
          {row.original.addresses?.length ?? 0} addr
        </span>
      ),
    },
    {
      id: "portal",
      header: "Self-Service Portal",
      enableSorting: false,
      meta: { align: "right" },
      cell: ({ row }) => (
        <Button
          size="xs"
          variant="outline"
          className="h-6 px-2 text-[11px]"
          onClick={() => handleGeneratePortal(row.original)}
        >
          Portal Link
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customers & Vendors"
        description={`Unified party directory with multi-address book, ${taxMeta.taxIdLabel}, Credit Limit, MSME UDYAM, and self-service portal links.`}
        badge={
          !loading ? (
            <Badge variant="secondary" className="tabular-nums">
              {parties.length} parties
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={parties.length === 0}
              onClick={() => {
                setError(null);
                setAddrDrawerOpen(true);
              }}
            >
              <MapPinPlus className="h-3.5 w-3.5" />
              Add Address
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError(null);
                setPartyDrawerOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Party
            </Button>
          </>
        }
      />

      {portalLink && (
        <div
          role="status"
          className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
        >
          Portal URL (copied):{" "}
          <a href={portalLink} target="_blank" rel="noreferrer" className="font-mono underline">
            {portalLink}
          </a>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {ROLE_FILTERS.map((role) => {
          const active = roleFilter === role;
          const count = counts[role] ?? 0;
          return (
            <button
              key={role}
              type="button"
              onClick={() => setRoleFilter(role)}
              className={
                active
                  ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              }
            >
              <span>{humanizeRole(role)}</span>
              <span
                className={
                  active
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] leading-none tabular-nums"
                    : "rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <DataGrid
        columns={columns}
        data={filteredParties}
        loading={loading}
        searchPlaceholder="Search customers & vendors by code, name, email, or tax ID..."
        emptyTitle="No matching parties found"
        emptyDescription="Add a customer or vendor to manage invoicing, procurement, and credit controls."
        emptyAction={
          <Button size="sm" onClick={() => setPartyDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Party
          </Button>
        }
      />

      <SlideOver
        open={partyDrawerOpen}
        onClose={() => setPartyDrawerOpen(false)}
        title="Add Customer / Vendor"
        description={`Configure commercial terms, ${taxMeta.taxIdLabel}, and credit limit.`}
        size="lg"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPartyDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-party-form" size="sm" disabled={submitting}>
              {submitting ? "Saving..." : "Save Party"}
            </Button>
          </>
        }
      >
        <form id="create-party-form" onSubmit={handleCreate} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Party Code" htmlFor="party-code" required>
              <Input
                id="party-code"
                required
                placeholder="e.g. CUST-002"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Legal / Trade Name" htmlFor="party-name" required className="sm:col-span-2">
              <Input
                id="party-name"
                required
                placeholder="e.g. Zenith Industrial Corp"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Party Role" htmlFor="party-type">
              <Select
                id="party-type"
                value={partyType}
                onChange={(e) => setPartyType(e.target.value as "CUSTOMER" | "VENDOR" | "BOTH")}
              >
                <option value="CUSTOMER">Customer</option>
                <option value="VENDOR">Vendor</option>
                <option value="BOTH">Customer &amp; Vendor</option>
              </Select>
            </Field>
            <Field label="Billing Currency" htmlFor="party-currency">
              <Select
                id="party-currency"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
                <option value="EUR">EUR (€)</option>
                <option value="AED">AED</option>
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={taxMeta.taxIdLabel} htmlFor="party-tax-id">
              <Input
                id="party-tax-id"
                placeholder={`Enter ${taxMeta.taxIdLabel}`}
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field label="Place of Supply / State" htmlFor="party-pos">
              <Input
                id="party-pos"
                placeholder="e.g. Maharashtra (27)"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Email" htmlFor="party-email">
              <Input
                id="party-email"
                type="email"
                placeholder="accounts@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Phone" htmlFor="party-phone">
              <Input
                id="party-phone"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Credit Limit" htmlFor="party-credit">
              <Input
                id="party-credit"
                value={creditLimit}
                onChange={(e) => setCreditLimit(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Payment Terms (Days)" htmlFor="party-terms">
              <Input
                id="party-terms"
                value={paymentTermsDays}
                onChange={(e) => setPaymentTermsDays(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
            <Field label="Interest Rate (%)" htmlFor="party-interest">
              <Input
                id="party-interest"
                value={interestRatePct}
                onChange={(e) => setInterestRatePct(e.target.value)}
                className="text-right font-mono tabular-nums"
              />
            </Field>
          </div>

          <Field label="MSME UDYAM Number" htmlFor="party-msme" hint="Optional statutory identifier">
            <Input
              id="party-msme"
              placeholder="e.g. UDYAM-MH-01-0012345"
              value={msmeUdyamNumber}
              onChange={(e) => setMsmeUdyamNumber(e.target.value)}
              className="font-mono"
            />
          </Field>
        </form>
      </SlideOver>

      <SlideOver
        open={addrDrawerOpen}
        onClose={() => setAddrDrawerOpen(false)}
        title="Add Billing / Shipping Address"
        description="Attach multiple site addresses to an existing customer or vendor."
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAddrDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-address-form"
              size="sm"
              disabled={submitting || !addrPartyId}
            >
              {submitting ? "Adding..." : "Add Address"}
            </Button>
          </>
        }
      >
        <form id="add-address-form" onSubmit={handleAddAddress} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <Field label="Party" htmlFor="addr-party" required>
            <Select
              id="addr-party"
              value={addrPartyId}
              onChange={(e) => setAddrPartyId(e.target.value)}
            >
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Address Label" htmlFor="addr-label" required>
              <Input
                id="addr-label"
                placeholder="Billing / Shipping"
                value={addrLabel}
                onChange={(e) => setAddrLabel(e.target.value)}
                required
              />
            </Field>
            <Field label="City" htmlFor="addr-city" required>
              <Input
                id="addr-city"
                placeholder="e.g. Mumbai"
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
                required
              />
            </Field>
          </div>

          <Field label="Address Line 1" htmlFor="addr-line1" required>
            <Input
              id="addr-line1"
              placeholder="Street, building, or industrial estate"
              value={addrLine1}
              onChange={(e) => setAddrLine1(e.target.value)}
              required
            />
          </Field>

          <Field label="State / Region" htmlFor="addr-state">
            <Input
              id="addr-state"
              placeholder="e.g. Maharashtra"
              value={addrState}
              onChange={(e) => setAddrState(e.target.value)}
            />
          </Field>
        </form>
      </SlideOver>
    </div>
  );
}
