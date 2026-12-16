import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

export interface GlobalSearchMatch {
  id: string;
  kind:
    | "LEDGER"
    | "PARTY"
    | "ITEM"
    | "GODOWN"
    | "COST_CENTRE"
    | "PERSON"
    | "VOUCHER"
    | "INVOICE"
    | "BILL";
  title: string;
  subtitle: string;
  href: string;
  badge: string;
}

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") ?? "").trim();

    if (!q) {
      return NextResponse.json({ results: [] satisfies GlobalSearchMatch[] });
    }

    const orgId = session.organizationId;

    const [
      ledgers,
      parties,
      items,
      godowns,
      costCentres,
      people,
      vouchers,
      invoices,
      bills,
    ] = await Promise.all([
      prisma.ledgerAccount.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
          ],
        },
        include: { group: true },
        take: 8,
      }),
      prisma.party.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
            { taxId: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 8,
      }),
      prisma.item.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { sku: { contains: q, mode: "insensitive" } },
            { hsnSacCode: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 8,
      }),
      prisma.godown.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 5,
      }),
      prisma.costCentre.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { code: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 5,
      }),
      prisma.person.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { fullName: { contains: q, mode: "insensitive" } },
            { employeeCode: { contains: q, mode: "insensitive" } },
          ],
        },
        take: 5,
      }),
      prisma.voucher.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { voucherNumber: { contains: q, mode: "insensitive" } },
            { referenceNumber: { contains: q, mode: "insensitive" } },
            { narration: { contains: q, mode: "insensitive" } },
          ],
        },
        orderBy: { postingDate: "desc" },
        take: 8,
      }),
      prisma.salesInvoice.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { invoiceNumber: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
          ],
        },
        include: { customer: true },
        orderBy: { invoiceDate: "desc" },
        take: 6,
      }),
      prisma.vendorBill.findMany({
        where: {
          organizationId: orgId,
          OR: [
            { billNumber: { contains: q, mode: "insensitive" } },
            { vendorInvoiceRef: { contains: q, mode: "insensitive" } },
            { vendor: { name: { contains: q, mode: "insensitive" } } },
          ],
        },
        include: { vendor: true },
        orderBy: { billDate: "desc" },
        take: 6,
      }),
    ]);

    const results: GlobalSearchMatch[] = [
      ...ledgers.map((l) => ({
        id: l.id,
        kind: "LEDGER" as const,
        title: `${l.code} — ${l.name}`,
        subtitle: `Group: ${l.group.name} (${l.currencyCode})`,
        href: `/reports/ledger-book?accountId=${l.id}`,
        badge: "Ledger",
      })),
      ...parties.map((p) => ({
        id: p.id,
        kind: "PARTY" as const,
        title: `${p.code} — ${p.name}`,
        subtitle: `${p.partyType}${p.taxId ? ` | Tax ID: ${p.taxId}` : ""} (${p.currencyCode})`,
        href: "/sales/customers",
        badge: p.partyType,
      })),
      ...items.map((i) => ({
        id: i.id,
        kind: "ITEM" as const,
        title: `${i.sku} — ${i.name}`,
        subtitle: `Type: ${i.itemType} | Sell: ${i.sellingPrice.toString()}`,
        href: `/reports/suite?report=stock-query&itemId=${i.id}`,
        badge: "Stock Item",
      })),
      ...godowns.map((g) => ({
        id: g.id,
        kind: "GODOWN" as const,
        title: `${g.code} — ${g.name}`,
        subtitle: g.address ?? "Warehouse / Godown",
        href: "/wms/godowns",
        badge: "Godown",
      })),
      ...costCentres.map((c) => ({
        id: c.id,
        kind: "COST_CENTRE" as const,
        title: `${c.code} — ${c.name}`,
        subtitle: "Cost Centre",
        href: "/accounting/cost-centres",
        badge: "Cost Centre",
      })),
      ...people.map((pe) => ({
        id: pe.id,
        kind: "PERSON" as const,
        title: `${pe.employeeCode} — ${pe.fullName}`,
        subtitle: pe.workerType,
        href: "/payroll/people",
        badge: "People",
      })),
      ...vouchers.map((v) => ({
        id: v.id,
        kind: "VOUCHER" as const,
        title: `${v.voucherNumber} (${v.voucherType})`,
        subtitle: `${v.postingDate.toISOString().slice(0, 10)} | Amt: ${v.totalBaseDebit.toString()} ${v.narration ? `— ${v.narration}` : ""}`,
        href: "/accounting/vouchers",
        badge: v.status,
      })),
      ...invoices.map((inv) => ({
        id: inv.id,
        kind: "INVOICE" as const,
        title: `${inv.invoiceNumber} — ${inv.customer.name}`,
        subtitle: `${inv.currencyCode} ${inv.grandTotal.toString()} | Due: ${inv.balanceDue.toString()}`,
        href: "/sales/invoices",
        badge: "Sales Invoice",
      })),
      ...bills.map((b) => ({
        id: b.id,
        kind: "BILL" as const,
        title: `${b.billNumber} — ${b.vendor.name}`,
        subtitle: `${b.currencyCode} ${b.grandTotal.toString()} | Due: ${b.balanceDue.toString()}`,
        href: "/purchases/bills",
        badge: "Vendor Bill",
      })),
    ];

    return NextResponse.json({ results });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}
