import type { VoucherType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, divMoney, toDbDecimal, toMoneyString } from "@/lib/decimal";
import { getTrialBalance } from "@/lib/accounting/financial-reports";

export interface SuiteReportParams {
  organizationId: string;
  report: string;
  itemId?: string;
  voucherType?: string;
  basisMode?: "POSTED_ONLY" | "ALL";
}

const VALID_VOUCHER_TYPES = new Set<string>([
  "JOURNAL",
  "CONTRA",
  "PAYMENT",
  "RECEIPT",
  "SALES",
  "PURCHASE",
  "DEBIT_NOTE",
  "CREDIT_NOTE",
  "POS",
  "MANUFACTURING",
  "PAYROLL",
  "DEPRECIATION",
  "FOREX_REVAL",
  "DEF_REV",
]);

function aggregateStockByItem(
  entries: Array<{
    itemId: string;
    qtyDelta: { toString(): string };
    totalValue: { toString(): string };
    movementType: string;
  }>
) {
  const map = new Map<
    string,
    {
      qty: ReturnType<typeof d>;
      value: ReturnType<typeof d>;
      inQty: ReturnType<typeof d>;
      inValue: ReturnType<typeof d>;
      outQty: ReturnType<typeof d>;
      outValue: ReturnType<typeof d>;
    }
  >();

  for (const e of entries) {
    const cur = map.get(e.itemId) ?? {
      qty: d(0),
      value: d(0),
      inQty: d(0),
      inValue: d(0),
      outQty: d(0),
      outValue: d(0),
    };
    const q = d(e.qtyDelta.toString());
    const v = d(e.totalValue.toString());
    cur.qty = cur.qty.plus(q);
    cur.value = cur.value.plus(v);
    if (q.gte(0)) {
      cur.inQty = cur.inQty.plus(q);
      cur.inValue = cur.inValue.plus(v.abs());
    } else {
      cur.outQty = cur.outQty.plus(q.abs());
      cur.outValue = cur.outValue.plus(v.abs());
    }
    map.set(e.itemId, cur);
  }
  return map;
}

export async function buildSuiteReport(params: SuiteReportParams) {
  const { organizationId, report, itemId, voucherType } = params;
  const basisMode: "POSTED_ONLY" | "ALL" = params.basisMode === "ALL" ? "ALL" : "POSTED_ONLY";
  const voucherStatusWhere =
    basisMode === "POSTED_ONLY"
      ? { status: "POSTED" as const }
      : { status: { not: "CANCELLED" as const } };
  const docStatusWhere =
    basisMode === "POSTED_ONLY"
      ? { status: { in: ["POSTED" as const, "PARTIAL" as const, "PAID" as const] } }
      : { status: { not: "CANCELLED" as const } };

  switch (report) {
    case "statistics": {
      const [
        accountGroups,
        ledgers,
        costCentres,
        parties,
        items,
        godowns,
        uoms,
        people,
        workCenters,
        voucherGroups,
      ] = await Promise.all([
        prisma.accountGroup.count({ where: { organizationId } }),
        prisma.ledgerAccount.count({ where: { organizationId } }),
        prisma.costCentre.count({ where: { organizationId } }),
        prisma.party.count({ where: { organizationId } }),
        prisma.item.count({ where: { organizationId } }),
        prisma.godown.count({ where: { organizationId } }),
        prisma.unitOfMeasure.count({ where: { organizationId } }),
        prisma.person.count({ where: { organizationId } }),
        prisma.workCenter.count({ where: { organizationId } }),
        prisma.voucher.groupBy({
          by: ["voucherType", "status"],
          where: { organizationId, ...voucherStatusWhere },
          _count: { _all: true },
          _sum: { totalBaseDebit: true },
        }),
      ]);

      return {
        report,
        basisMode,
        title: "Master and Voucher Statistics",
        masters: [
          { type: "Account Groups", count: accountGroups, href: "/accounting/coa" },
          { type: "Ledger Accounts", count: ledgers, href: "/accounting/coa" },
          { type: "Cost Centres", count: costCentres, href: "/accounting/cost-centres" },
          { type: "Customers & Vendors", count: parties, href: "/sales/customers" },
          { type: "Stock Items", count: items, href: "/wms/items" },
          { type: "Godowns / Warehouses", count: godowns, href: "/wms/godowns" },
          { type: "Units of Measure", count: uoms, href: "/wms/items" },
          { type: "People & Employees", count: people, href: "/payroll/people" },
          { type: "Work Centers", count: workCenters, href: "/manufacturing/boms" },
        ],
        vouchers: voucherGroups.map((g) => ({
          voucherType: g.voucherType,
          status: g.status,
          count: g._count._all,
          totalBaseAmount: toMoneyString(d(g._sum.totalBaseDebit?.toString() ?? "0")),
        })),
      };
    }

    case "sales-dashboard": {
      const [invoices, orders, posInvoices] = await Promise.all([
        prisma.salesInvoice.findMany({
          where: { organizationId, ...docStatusWhere },
          include: { customer: true },
          orderBy: { invoiceDate: "desc" },
        }),
        prisma.salesOrder.findMany({
          where: { organizationId },
          include: { customer: true },
          orderBy: { orderDate: "desc" },
        }),
        prisma.posInvoice.findMany({
          where: { organizationId },
          orderBy: { saleDate: "desc" },
        }),
      ]);

      let totalSales = d(0);
      let totalOutstanding = d(0);
      const byCustomer = new Map<string, { name: string; total: ReturnType<typeof d>; due: ReturnType<typeof d>; count: number }>();

      for (const inv of invoices) {
        const gt = d(inv.grandTotal.toString()).times(d(inv.exchangeRate.toString()));
        const due = d(inv.balanceDue.toString()).times(d(inv.exchangeRate.toString()));
        totalSales = totalSales.plus(gt);
        totalOutstanding = totalOutstanding.plus(due);
        const cur = byCustomer.get(inv.customerId) ?? { name: inv.customer.name, total: d(0), due: d(0), count: 0 };
        cur.total = cur.total.plus(gt);
        cur.due = cur.due.plus(due);
        cur.count += 1;
        byCustomer.set(inv.customerId, cur);
      }

      const posTotal = posInvoices.reduce((acc, p) => acc.plus(d(p.grandTotal.toString())), d(0));

      return {
        report,
        title: "Sales Dashboard (Predefined Saved View)",
        kpis: {
          invoiceCount: invoices.length,
          orderCount: orders.length,
          posCount: posInvoices.length,
          totalInvoicedBase: toMoneyString(totalSales),
          totalPosBase: toMoneyString(posTotal),
          receivablesOutstandingBase: toMoneyString(totalOutstanding),
        },
        topParties: Array.from(byCustomer.values())
          .sort((a, b) => b.total.minus(a.total).toNumber())
          .slice(0, 8)
          .map((c) => ({
            name: c.name,
            count: c.count,
            totalBase: toMoneyString(c.total),
            outstandingBase: toMoneyString(c.due),
          })),
        recentDocuments: invoices.slice(0, 12).map((inv) => ({
          id: inv.id,
          number: inv.invoiceNumber,
          date: inv.invoiceDate.toISOString().slice(0, 10),
          party: inv.customer.name,
          currency: inv.currencyCode,
          total: toMoneyString(inv.grandTotal.toString()),
          balanceDue: toMoneyString(inv.balanceDue.toString()),
          status: inv.status,
        })),
      };
    }

    case "purchase-dashboard": {
      const [bills, pos] = await Promise.all([
        prisma.vendorBill.findMany({
          where: { organizationId, ...docStatusWhere },
          include: { vendor: true },
          orderBy: { billDate: "desc" },
        }),
        prisma.purchaseOrder.findMany({
          where: { organizationId },
          include: { vendor: true },
          orderBy: { orderDate: "desc" },
        }),
      ]);

      let totalPurchases = d(0);
      let totalPayables = d(0);
      let varianceCount = 0;
      const byVendor = new Map<string, { name: string; total: ReturnType<typeof d>; due: ReturnType<typeof d>; count: number }>();

      for (const bill of bills) {
        const gt = d(bill.grandTotal.toString()).times(d(bill.exchangeRate.toString()));
        const due = d(bill.balanceDue.toString()).times(d(bill.exchangeRate.toString()));
        totalPurchases = totalPurchases.plus(gt);
        totalPayables = totalPayables.plus(due);
        if (bill.matchStatus === "QTY_VARIANCE" || bill.matchStatus === "PRICE_VARIANCE") {
          varianceCount += 1;
        }
        const cur = byVendor.get(bill.vendorId) ?? { name: bill.vendor.name, total: d(0), due: d(0), count: 0 };
        cur.total = cur.total.plus(gt);
        cur.due = cur.due.plus(due);
        cur.count += 1;
        byVendor.set(bill.vendorId, cur);
      }

      return {
        report,
        title: "Purchase Dashboard (Predefined Saved View)",
        kpis: {
          billCount: bills.length,
          poCount: pos.length,
          threeWayVarianceCount: varianceCount,
          totalBilledBase: toMoneyString(totalPurchases),
          payablesOutstandingBase: toMoneyString(totalPayables),
        },
        topParties: Array.from(byVendor.values())
          .sort((a, b) => b.total.minus(a.total).toNumber())
          .slice(0, 8)
          .map((v) => ({
            name: v.name,
            count: v.count,
            totalBase: toMoneyString(v.total),
            outstandingBase: toMoneyString(v.due),
          })),
        recentDocuments: bills.slice(0, 12).map((b) => ({
          id: b.id,
          number: b.billNumber,
          date: b.billDate.toISOString().slice(0, 10),
          party: b.vendor.name,
          currency: b.currencyCode,
          total: toMoneyString(b.grandTotal.toString()),
          balanceDue: toMoneyString(b.balanceDue.toString()),
          status: `${b.status} (${b.matchStatus})`,
        })),
      };
    }

    case "cash-bank-book": {
      const [tb, cashBankIds, bankAccounts] = await Promise.all([
        getTrialBalance({ organizationId }),
        prisma.ledgerAccount.findMany({
          where: { organizationId, isBankOrCash: true },
          select: { id: true },
        }),
        prisma.bankAccount.findMany({
          where: { organizationId },
          include: { ledgerAccount: true },
        }),
      ]);
      const idSet = new Set(cashBankIds.map((x) => x.id));
      const rows = tb.rows.filter((r) => idSet.has(r.accountId) || r.scheduleIIICode === "BS_CA_CASH");

      return {
        report,
        title: "Cash / Bank Book",
        rows,
        bankAccounts: bankAccounts.map((b) => ({
          id: b.id,
          bankName: b.bankName,
          accountNumberMasked: b.accountNumberMasked,
          currencyCode: b.currencyCode,
          ledgerName: b.ledgerAccount.name,
          lastReconciledBal: toMoneyString(b.lastReconciledBal.toString()),
        })),
      };
    }

    case "stock-summary":
    case "stock-movement":
    case "stock-groups": {
      const [items, entries] = await Promise.all([
        prisma.item.findMany({
          where: { organizationId },
          include: { uom: true },
          orderBy: { sku: "asc" },
        }),
        prisma.stockLedgerEntry.findMany({
          where: { organizationId },
          select: { itemId: true, qtyDelta: true, totalValue: true, movementType: true },
        }),
      ]);

      const agg = aggregateStockByItem(entries);
      const itemRows = items.map((item) => {
        const s = agg.get(item.id);
        const qty = s?.qty ?? d(0);
        const val = s?.value ?? d(0);
        const avgCost = qty.gt(0) ? divMoney(val, qty, 4) : d(item.standardCost.toString());
        return {
          id: item.id,
          sku: item.sku,
          name: item.name,
          itemType: item.itemType,
          uom: item.uom.code,
          valuationMethod: item.valuationMethod,
          inQty: toDbDecimal(s?.inQty ?? d(0)),
          inValue: toMoneyString(s?.inValue ?? d(0)),
          outQty: toDbDecimal(s?.outQty ?? d(0)),
          outValue: toMoneyString(s?.outValue ?? d(0)),
          closingQty: toDbDecimal(qty),
          avgRate: toMoneyString(avgCost),
          closingValue: toMoneyString(val),
          reorderPoint: toDbDecimal(item.reorderPoint.toString()),
          belowReorder: qty.lte(d(item.reorderPoint.toString())),
        };
      });

      const groupMap = new Map<string, { itemType: string; itemCount: number; totalQty: ReturnType<typeof d>; totalValue: ReturnType<typeof d> }>();
      for (const r of itemRows) {
        const g = groupMap.get(r.itemType) ?? { itemType: r.itemType, itemCount: 0, totalQty: d(0), totalValue: d(0) };
        g.itemCount += 1;
        g.totalQty = g.totalQty.plus(d(r.closingQty));
        g.totalValue = g.totalValue.plus(d(r.closingValue));
        groupMap.set(r.itemType, g);
      }

      return {
        report,
        title:
          report === "stock-movement"
            ? "Stock Movement Analysis"
            : report === "stock-groups"
            ? "Stock Group Summary"
            : "Stock Summary",
        items: itemRows,
        groups: Array.from(groupMap.values()).map((g) => ({
          itemType: g.itemType,
          itemCount: g.itemCount,
          totalQty: toDbDecimal(g.totalQty),
          totalValue: toMoneyString(g.totalValue),
        })),
      };
    }

    case "stock-query": {
      const allItems = await prisma.item.findMany({
        where: { organizationId },
        include: { uom: true },
        orderBy: { name: "asc" },
      });
      const selected = allItems.find((i) => i.id === itemId) ?? allItems[0] ?? null;

      if (!selected) {
        return { report, title: "Stock Query", items: [], selectedItem: null, godowns: [], batches: [], serials: [], recentEntries: [] };
      }

      const [entries, batches, serials] = await Promise.all([
        prisma.stockLedgerEntry.findMany({
          where: { organizationId, itemId: selected.id },
          include: { godown: true, bin: true },
          orderBy: { postingDate: "desc" },
        }),
        prisma.batchLot.findMany({
          where: { organizationId, itemId: selected.id },
          include: { bin: true },
        }),
        prisma.serialNumber.findMany({
          where: { organizationId, itemId: selected.id },
          include: { bin: true },
          take: 25,
        }),
      ]);

      const byGodown = new Map<string, { godownName: string; code: string; qty: ReturnType<typeof d>; value: ReturnType<typeof d> }>();
      let totalQty = d(0);
      let totalValue = d(0);
      for (const e of entries) {
        const q = d(e.qtyDelta.toString());
        const v = d(e.totalValue.toString());
        totalQty = totalQty.plus(q);
        totalValue = totalValue.plus(v);
        const g = byGodown.get(e.godownId) ?? { godownName: e.godown.name, code: e.godown.code, qty: d(0), value: d(0) };
        g.qty = g.qty.plus(q);
        g.value = g.value.plus(v);
        byGodown.set(e.godownId, g);
      }

      return {
        report,
        title: "Stock Query",
        items: allItems.map((i) => ({ id: i.id, sku: i.sku, name: i.name })),
        selectedItem: {
          id: selected.id,
          sku: selected.sku,
          name: selected.name,
          uom: selected.uom.code,
          itemType: selected.itemType,
          valuationMethod: selected.valuationMethod,
          standardCost: toMoneyString(selected.standardCost.toString()),
          sellingPrice: toMoneyString(selected.sellingPrice.toString()),
          closingQty: toDbDecimal(totalQty),
          closingValue: toMoneyString(totalValue),
          avgRate: toMoneyString(totalQty.gt(0) ? divMoney(totalValue, totalQty, 4) : d(selected.standardCost.toString())),
        },
        godowns: Array.from(byGodown.values()).map((g) => ({
          code: g.code,
          godownName: g.godownName,
          qty: toDbDecimal(g.qty),
          value: toMoneyString(g.value),
        })),
        batches: batches.map((b) => ({
          batchNumber: b.batchNumber,
          qtyOnHand: toDbDecimal(b.qtyOnHand.toString()),
          expiryDate: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : "—",
          binCode: b.bin?.binCode ?? "—",
        })),
        serials: serials.map((s) => ({
          serialCode: s.serialCode,
          status: s.status,
          binCode: s.bin?.binCode ?? "—",
        })),
        recentEntries: entries.slice(0, 20).map((e) => ({
          id: e.id,
          date: e.postingDate.toISOString().slice(0, 10),
          movementType: e.movementType,
          godown: e.godown.name,
          qtyDelta: toDbDecimal(e.qtyDelta.toString()),
          unitCost: toMoneyString(e.unitCost.toString()),
          totalValue: toMoneyString(e.totalValue.toString()),
          notes: e.notes ?? e.sourceType ?? "—",
        })),
      };
    }

    case "stock-ageing": {
      const [items, entries] = await Promise.all([
        prisma.item.findMany({ where: { organizationId }, include: { uom: true }, orderBy: { sku: "asc" } }),
        prisma.stockLedgerEntry.findMany({
          where: { organizationId, qtyDelta: { gt: 0 }, remainingLayerQty: { gt: 0 } },
          select: { itemId: true, postingDate: true, remainingLayerQty: true, unitCost: true },
        }),
      ]);
      const now = Date.now();
      const map = new Map<string, { b0_30: ReturnType<typeof d>; b31_60: ReturnType<typeof d>; b61_90: ReturnType<typeof d>; b90plus: ReturnType<typeof d>; val: ReturnType<typeof d> }>();
      for (const e of entries) {
        // Strictly age only unconsumed FIFO stock layers — never re-count depleted (0 remaining) layers
        const q = d(e.remainingLayerQty.toString());
        if (q.lte(0)) continue;
        const ageDays = Math.max(0, Math.floor((now - e.postingDate.getTime()) / (1000 * 60 * 60 * 24)));
        const cur = map.get(e.itemId) ?? { b0_30: d(0), b31_60: d(0), b61_90: d(0), b90plus: d(0), val: d(0) };
        if (ageDays <= 30) cur.b0_30 = cur.b0_30.plus(q);
        else if (ageDays <= 60) cur.b31_60 = cur.b31_60.plus(q);
        else if (ageDays <= 90) cur.b61_90 = cur.b61_90.plus(q);
        else cur.b90plus = cur.b90plus.plus(q);
        cur.val = cur.val.plus(q.times(d(e.unitCost.toString())));
        map.set(e.itemId, cur);
      }

      return {
        report,
        title: "Stock Ageing Analysis",
        rows: items.map((i) => {
          const r = map.get(i.id);
          return {
            id: i.id,
            sku: i.sku,
            name: i.name,
            uom: i.uom.code,
            b0_30: toDbDecimal(r?.b0_30 ?? d(0)),
            b31_60: toDbDecimal(r?.b31_60 ?? d(0)),
            b61_90: toDbDecimal(r?.b61_90 ?? d(0)),
            b90plus: toDbDecimal(r?.b90plus ?? d(0)),
            estimatedInwardValue: toMoneyString(r?.val ?? d(0)),
          };
        }),
      };
    }

    case "bills-receivable":
    case "bills-payable": {
      const now = Date.now();
      if (report === "bills-receivable") {
        const list = await prisma.salesInvoice.findMany({
          where: { organizationId, balanceDue: { gt: 0 }, ...docStatusWhere },
          include: { customer: true },
          orderBy: { dueDate: "asc" },
        });
        return {
          report,
          basisMode,
          title: "Bills Receivable (Outstanding Invoices)",
          rows: list.map((i) => ({
            number: i.invoiceNumber,
            date: i.invoiceDate.toISOString().slice(0, 10),
            dueDate: i.dueDate.toISOString().slice(0, 10),
            party: i.customer.name,
            currency: i.currencyCode,
            grandTotal: toMoneyString(i.grandTotal.toString()),
            balanceDue: toMoneyString(i.balanceDue.toString()),
            overdueDays: Math.max(0, Math.floor((now - i.dueDate.getTime()) / (1000 * 60 * 60 * 24))),
            status: i.status,
          })),
        };
      }
      const list = await prisma.vendorBill.findMany({
        where: { organizationId, balanceDue: { gt: 0 }, ...docStatusWhere },
        include: { vendor: true },
        orderBy: { dueDate: "asc" },
      });
      return {
        report,
        basisMode,
        title: "Bills Payable (Outstanding Vendor Bills)",
        rows: list.map((b) => ({
          number: b.billNumber,
          date: b.billDate.toISOString().slice(0, 10),
          dueDate: b.dueDate.toISOString().slice(0, 10),
          party: b.vendor.name,
          currency: b.currencyCode,
          grandTotal: toMoneyString(b.grandTotal.toString()),
          balanceDue: toMoneyString(b.balanceDue.toString()),
          overdueDays: Math.max(0, Math.floor((now - b.dueDate.getTime()) / (1000 * 60 * 60 * 24))),
          status: b.status,
        })),
      };
    }

    case "funds-flow": {
      const tb = await getTrialBalance({ organizationId });
      let currentAssets = d(0);
      let currentLiabilities = d(0);
      let fixedAssets = d(0);
      let longTermLiabilities = d(0);
      for (const r of tb.rows) {
        const net = d(r.closingDebit).minus(d(r.closingCredit));
        if (r.nature === "ASSET") {
          if (r.scheduleIIICode?.startsWith("BS_CA")) currentAssets = currentAssets.plus(net);
          else fixedAssets = fixedAssets.plus(net);
        } else if (r.nature === "LIABILITY") {
          const liab = net.negated();
          if (r.scheduleIIICode?.startsWith("BS_CL")) currentLiabilities = currentLiabilities.plus(liab);
          else longTermLiabilities = longTermLiabilities.plus(liab);
        }
      }
      const workingCapital = currentAssets.minus(currentLiabilities);
      return {
        report,
        title: "Funds Flow & Working Capital Summary",
        metrics: {
          currentAssets: toMoneyString(currentAssets),
          currentLiabilities: toMoneyString(currentLiabilities),
          netWorkingCapital: toMoneyString(workingCapital),
          fixedAssets: toMoneyString(fixedAssets),
          longTermLiabilities: toMoneyString(longTermLiabilities),
        },
      };
    }

    case "banking-utilities": {
      const [unmatchedLines, cheques] = await Promise.all([
        prisma.bankStatementLine.findMany({
          where: { statementImport: { organizationId }, matchStatus: "UNMATCHED" },
          include: { statementImport: { include: { bankAccount: true } } },
          orderBy: { txnDate: "desc" },
          take: 40,
        }),
        prisma.chequeRegister.findMany({
          where: { organizationId },
          include: { bankAccount: true },
          orderBy: { chequeDate: "desc" },
          take: 40,
        }),
      ]);
      return {
        report,
        title: "Banking Utilities — Unreconciled Lines & Cheque Register",
        unmatchedLines: unmatchedLines.map((l) => ({
          id: l.id,
          bank: l.statementImport.bankAccount.bankName,
          date: l.txnDate.toISOString().slice(0, 10),
          description: l.description,
          debit: toMoneyString(l.debitAmount.toString()),
          credit: toMoneyString(l.creditAmount.toString()),
        })),
        cheques: cheques.map((c) => ({
          id: c.id,
          bank: c.bankAccount.bankName,
          chequeNumber: c.chequeNumber,
          payee: c.payee,
          date: c.chequeDate.toISOString().slice(0, 10),
          amount: toMoneyString(c.amount.toString()),
          status: c.status,
        })),
      };
    }

    case "group-summary": {
      const tb = await getTrialBalance({ organizationId });
      const groups = new Map<string, { groupName: string; nature: string; openingDr: ReturnType<typeof d>; openingCr: ReturnType<typeof d>; closingDr: ReturnType<typeof d>; closingCr: ReturnType<typeof d>; count: number }>();
      for (const r of tb.rows) {
        const g = groups.get(r.groupName) ?? {
          groupName: r.groupName,
          nature: r.nature,
          openingDr: d(0),
          openingCr: d(0),
          closingDr: d(0),
          closingCr: d(0),
          count: 0,
        };
        g.count += 1;
        g.openingDr = g.openingDr.plus(d(r.openingDebit));
        g.openingCr = g.openingCr.plus(d(r.openingCredit));
        g.closingDr = g.closingDr.plus(d(r.closingDebit));
        g.closingCr = g.closingCr.plus(d(r.closingCredit));
        groups.set(r.groupName, g);
      }
      return {
        report,
        title: "Account Group Summary",
        rows: Array.from(groups.values()).map((g) => ({
          groupName: g.groupName,
          nature: g.nature,
          ledgerCount: g.count,
          openingDr: toMoneyString(g.openingDr),
          openingCr: toMoneyString(g.openingCr),
          closingDr: toMoneyString(g.closingDr),
          closingCr: toMoneyString(g.closingCr),
        })),
      };
    }

    case "registers": {
      const vType = voucherType && VALID_VOUCHER_TYPES.has(voucherType) ? (voucherType as VoucherType) : undefined;
      const vouchers = await prisma.voucher.findMany({
        where: { organizationId, ...voucherStatusWhere, ...(vType ? { voucherType: vType } : {}) },
        orderBy: { postingDate: "desc" },
        take: 100,
      });
      const total = vouchers.reduce((acc, v) => acc.plus(d(v.totalBaseDebit.toString())), d(0));
      return {
        report,
        basisMode,
        title: `${vType ?? "All"} Voucher Register`,
        voucherType: vType ?? "ALL",
        totalAmountBase: toMoneyString(total),
        rows: vouchers.map((v) => ({
          id: v.id,
          voucherNumber: v.voucherNumber,
          voucherType: v.voucherType,
          date: v.postingDate.toISOString().slice(0, 10),
          currency: v.currencyCode,
          amountBase: toMoneyString(v.totalBaseDebit.toString()),
          status: v.status,
          narration: v.narration ?? "—",
        })),
      };
    }

    case "forex-exposure": {
      const [org, runs, invoices, bills] = await Promise.all([
        prisma.organization.findUnique({ where: { id: organizationId }, select: { baseCurrencyCode: true } }),
        prisma.forexRevaluationRun.findMany({ where: { organizationId }, orderBy: { revalDate: "desc" }, take: 20 }),
        prisma.salesInvoice.findMany({ where: { organizationId, balanceDue: { gt: 0 } }, include: { customer: true } }),
        prisma.vendorBill.findMany({ where: { organizationId, balanceDue: { gt: 0 } }, include: { vendor: true } }),
      ]);
      const base = org?.baseCurrencyCode ?? "INR";
      const foreignInvoices = invoices.filter((i) => i.currencyCode !== base);
      const foreignBills = bills.filter((b) => b.currencyCode !== base);

      return {
        report,
        title: "Forex Exposure & Revaluation Runs",
        baseCurrency: base,
        openReceivables: foreignInvoices.map((i) => ({
          number: i.invoiceNumber,
          party: i.customer.name,
          currency: i.currencyCode,
          rate: i.exchangeRate.toString(),
          foreignDue: toMoneyString(i.balanceDue.toString()),
          baseDue: toMoneyString(d(i.balanceDue.toString()).times(d(i.exchangeRate.toString()))),
        })),
        openPayables: foreignBills.map((b) => ({
          number: b.billNumber,
          party: b.vendor.name,
          currency: b.currencyCode,
          rate: b.exchangeRate.toString(),
          foreignDue: toMoneyString(b.balanceDue.toString()),
          baseDue: toMoneyString(d(b.balanceDue.toString()).times(d(b.exchangeRate.toString()))),
        })),
        runs: runs.map((r) => ({
          id: r.id,
          date: r.revalDate.toISOString().slice(0, 10),
          netGainOrLoss: toMoneyString(r.netGainOrLoss.toString()),
        })),
      };
    }

    case "sales-tracking": {
      const [orders, challans] = await Promise.all([
        prisma.salesOrder.findMany({ where: { organizationId }, include: { customer: true }, orderBy: { orderDate: "desc" } }),
        prisma.deliveryChallan.findMany({ where: { organizationId }, include: { customer: true }, orderBy: { dispatchDate: "desc" } }),
      ]);
      return {
        report,
        title: "Sales Tracking — Orders & Delivery Challans",
        orders: orders.map((o) => ({
          number: o.orderNumber,
          date: o.orderDate.toISOString().slice(0, 10),
          customer: o.customer.name,
          total: toMoneyString(o.grandTotal.toString()),
          status: o.status,
        })),
        challans: challans.map((c) => ({
          number: c.challanNumber,
          date: c.dispatchDate.toISOString().slice(0, 10),
          customer: c.customer.name,
          vehicle: c.vehicleNumber ?? "—",
          status: c.status,
        })),
      };
    }

    case "purchase-tracking": {
      const [pos, grns, bills] = await Promise.all([
        prisma.purchaseOrder.findMany({ where: { organizationId }, include: { vendor: true }, orderBy: { orderDate: "desc" } }),
        prisma.goodsReceiptNote.findMany({ where: { organizationId }, include: { vendor: true }, orderBy: { receiptDate: "desc" } }),
        prisma.vendorBill.findMany({ where: { organizationId }, include: { vendor: true }, orderBy: { billDate: "desc" } }),
      ]);
      return {
        report,
        title: "Purchase Tracking — POs, GRNs & 3-Way Match",
        orders: pos.map((p) => ({
          number: p.poNumber,
          date: p.orderDate.toISOString().slice(0, 10),
          vendor: p.vendor.name,
          total: toMoneyString(p.grandTotal.toString()),
          status: p.status,
        })),
        grns: grns.map((g) => ({
          number: g.grnNumber,
          date: g.receiptDate.toISOString().slice(0, 10),
          vendor: g.vendor.name,
          status: g.status,
        })),
        matchExceptions: bills
          .filter((b) => b.matchStatus !== "MATCHED")
          .map((b) => ({
            billNumber: b.billNumber,
            vendor: b.vendor.name,
            matchStatus: b.matchStatus,
            total: toMoneyString(b.grandTotal.toString()),
          })),
      };
    }

    case "job-work-reports": {
      const [jobWorks, prodOrders] = await Promise.all([
        prisma.jobWorkOrder.findMany({
          where: { organizationId },
          include: { subcontractor: true, outputItem: true, godown: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.productionOrder.findMany({
          where: { organizationId },
          include: { item: true, godown: true },
          orderBy: { createdAt: "desc" },
        }),
      ]);
      return {
        report,
        title: "Job Work & Production Summary",
        jobWorks: jobWorks.map((j) => ({
          number: j.jobWorkNumber,
          subcontractor: j.subcontractor.name,
          item: `${j.outputItem.sku} — ${j.outputItem.name}`,
          expectedQty: toDbDecimal(j.expectedQty.toString()),
          receivedQty: toDbDecimal(j.receivedQty.toString()),
          conversionFee: toMoneyString(j.conversionFee.toString()),
          status: j.status,
        })),
        productionOrders: prodOrders.map((p) => ({
          number: p.orderNumber,
          item: `${p.item.sku} — ${p.item.name}`,
          targetQty: toDbDecimal(p.targetQty.toString()),
          completedQty: toDbDecimal(p.completedQty.toString()),
          status: p.status,
        })),
      };
    }

    case "cost-analysis": {
      const [centres, lines, budgets] = await Promise.all([
        prisma.costCentre.findMany({ where: { organizationId }, include: { category: true } }),
        prisma.voucherLine.findMany({
          where: { voucher: { organizationId, ...voucherStatusWhere }, costCentreId: { not: null } },
          select: { costCentreId: true, baseDebit: true, baseCredit: true },
        }),
        prisma.budget.findMany({
          where: { organizationId },
          include: { lines: true },
        }),
      ]);
      const totals = new Map<string, { dr: ReturnType<typeof d>; cr: ReturnType<typeof d> }>();
      for (const l of lines) {
        if (!l.costCentreId) continue;
        const c = totals.get(l.costCentreId) ?? { dr: d(0), cr: d(0) };
        c.dr = c.dr.plus(d(l.baseDebit.toString()));
        c.cr = c.cr.plus(d(l.baseCredit.toString()));
        totals.set(l.costCentreId, c);
      }
      return {
        report,
        title: "Cost Analysis — Cost Centres & Budgets",
        centres: centres.map((c) => {
          const t = totals.get(c.id) ?? { dr: d(0), cr: d(0) };
          return {
            code: c.code,
            name: c.name,
            category: c.category.name,
            debitBase: toMoneyString(t.dr),
            creditBase: toMoneyString(t.cr),
            netDrMinusCr: toMoneyString(t.dr.minus(t.cr)),
          };
        }),
        budgets: budgets.map((b) => ({
          name: b.name,
          lineCount: b.lines.length,
          allocatedTotal: toMoneyString(
            b.lines.reduce((acc, l) => acc.plus(d(l.budgetedAmount.toString())), d(0))
          ),
        })),
      };
    }

    case "payroll-reports": {
      const [runs, payslips] = await Promise.all([
        prisma.payrollRun.findMany({ where: { organizationId }, orderBy: { payDate: "desc" } }),
        prisma.payslip.findMany({
          where: { payrollRun: { organizationId } },
          include: { person: true, payrollRun: true },
          orderBy: { payrollRun: { payDate: "desc" } },
          take: 50,
        }),
      ]);
      return {
        report,
        title: "Payroll Register & Statutory Summary",
        runs: runs.map((r) => ({
          runNumber: r.runNumber,
          periodMonth: r.periodMonth,
          gross: toMoneyString(r.totalGross.toString()),
          deductions: toMoneyString(r.totalDeductions.toString()),
          employerContrib: toMoneyString(r.totalEmployerContrib.toString()),
          netPay: toMoneyString(r.totalNetPay.toString()),
          status: r.status,
        })),
        payslips: payslips.map((p) => ({
          id: p.id,
          runNumber: p.payrollRun.runNumber,
          employee: `${p.person.employeeCode} — ${p.person.fullName}`,
          gross: toMoneyString(p.grossEarnings.toString()),
          employeeEpf: toMoneyString(p.employeeEpf.toString()),
          tds: toMoneyString(p.tdsWithheld.toString()),
          loanEmi: toMoneyString(p.loanEmiDeducted.toString()),
          netPayable: toMoneyString(p.netPayable.toString()),
        })),
      };
    }

    case "exception-reports": {
      const now = new Date();
      const [items, stockEntries, overdueInvoices, overdueBills, unmatchedBank, pendingApprovals, draftVouchers] =
        await Promise.all([
          prisma.item.findMany({ where: { organizationId }, select: { id: true, sku: true, name: true } }),
          prisma.stockLedgerEntry.findMany({ where: { organizationId }, select: { itemId: true, qtyDelta: true } }),
          prisma.salesInvoice.findMany({
            where: { organizationId, balanceDue: { gt: 0 }, dueDate: { lt: now } },
            include: { customer: true },
          }),
          prisma.vendorBill.findMany({
            where: { organizationId, balanceDue: { gt: 0 }, dueDate: { lt: now } },
            include: { vendor: true },
          }),
          prisma.bankStatementLine.count({ where: { statementImport: { organizationId }, matchStatus: "UNMATCHED" } }),
          prisma.approvalRequest.count({ where: { organizationId, status: "PENDING" } }),
          prisma.voucher.count({ where: { organizationId, status: { in: ["DRAFT", "PENDING_APPROVAL"] } } }),
        ]);

      const qtyByItem = new Map<string, ReturnType<typeof d>>();
      for (const s of stockEntries) {
        qtyByItem.set(s.itemId, (qtyByItem.get(s.itemId) ?? d(0)).plus(d(s.qtyDelta.toString())));
      }
      const negativeStock = items
        .filter((i) => (qtyByItem.get(i.id) ?? d(0)).lt(0))
        .map((i) => ({ sku: i.sku, name: i.name, qty: toDbDecimal(qtyByItem.get(i.id) ?? d(0)) }));

      return {
        report,
        title: "Exception Reports",
        summary: {
          negativeStockCount: negativeStock.length,
          overdueReceivablesCount: overdueInvoices.length,
          overduePayablesCount: overdueBills.length,
          unmatchedBankLines: unmatchedBank,
          pendingApprovals,
          draftOrPendingVouchers: draftVouchers,
        },
        negativeStock,
        overdueInvoices: overdueInvoices.map((i) => ({
          number: i.invoiceNumber,
          party: i.customer.name,
          dueDate: i.dueDate.toISOString().slice(0, 10),
          balanceDue: toMoneyString(i.balanceDue.toString()),
        })),
        overdueBills: overdueBills.map((b) => ({
          number: b.billNumber,
          party: b.vendor.name,
          dueDate: b.dueDate.toISOString().slice(0, 10),
          balanceDue: toMoneyString(b.balanceDue.toString()),
        })),
      };
    }

    case "audit-tools": {
      const [vouchers, cheques, loans, relatedParties] = await Promise.all([
        prisma.voucher.findMany({
          where: { organizationId, ...voucherStatusWhere },
          include: { lines: { include: { account: { select: { name: true, code: true } } } } },
          orderBy: { postingDate: "desc" },
          take: 200,
        }),
        prisma.chequeRegister.findMany({
          where: { organizationId, status: "ISSUED" },
          orderBy: { chequeDate: "asc" },
          take: 30,
        }),
        prisma.loanAdvance.findMany({
          where: { organizationId, status: "ACTIVE" },
          include: { person: { select: { employeeCode: true, fullName: true } } },
        }),
        prisma.party.findMany({
          where: { organizationId, creditLimit: { gt: 0 } },
          take: 20,
        }),
      ]);

      // Relative Size Factor (RSF) per ledger account — strict decimal.js arithmetic
      const amtByAccount = new Map<string, { accountName: string; amounts: ReturnType<typeof d>[] }>();
      const repeatedMap = new Map<string, { key: string; count: number; amount: string; type: string; date: string }>();
      const holidayTransactions: Array<Record<string, string>> = [];

      for (const v of vouchers) {
        const amt = v.lines.reduce((s, l) => s.plus(d(l.baseDebit.toString())), d(0));
        const amtStr = amt.toFixed(2);
        const dStr = v.postingDate.toISOString().slice(0, 10);
        if (v.postingDate.getUTCDay() === 0) {
          holidayTransactions.push({
            voucherNumber: v.voucherNumber,
            voucherType: v.voucherType,
            postingDate: dStr,
            amount: toMoneyString(amtStr),
            narration: v.narration ?? "—",
          });
        }
        const repKey = `${v.voucherType}|${amtStr}`;
        const curRep = repeatedMap.get(repKey) ?? {
          key: repKey,
          count: 0,
          amount: toMoneyString(amtStr),
          type: v.voucherType,
          date: dStr,
        };
        curRep.count += 1;
        repeatedMap.set(repKey, curRep);

        for (const l of v.lines) {
          const dr = d(l.baseDebit.toString());
          const cr = d(l.baseCredit.toString());
          const lineAmt = dr.gte(cr) ? dr : cr;
          if (lineAmt.lte(0)) continue;
          const bucket = amtByAccount.get(l.accountId) ?? {
            accountName: `${l.account.code} — ${l.account.name}`,
            amounts: [],
          };
          bucket.amounts.push(lineAmt);
          amtByAccount.set(l.accountId, bucket);
        }
      }

      const rsfOutliers = Array.from(amtByAccount.values())
        .filter((b) => b.amounts.length >= 2)
        .map((b) => {
          const sorted = [...b.amounts].sort((x, y) => y.comparedTo(x));
          const maxAmt = sorted[0] ?? d(0);
          const secondAmt = sorted[1] ?? d(1);
          const rsf = secondAmt.gt(0) ? maxAmt.dividedBy(secondAmt) : d(1);
          return {
            account: b.accountName,
            maxAmount: toMoneyString(maxAmt),
            secondHighest: toMoneyString(secondAmt),
            rsfRatio: rsf.toFixed(2),
            _rsfDec: rsf,
            txCount: b.amounts.length,
          };
        })
        .filter((r) => r._rsfDec.gte(2))
        .sort((a, b) => b._rsfDec.comparedTo(a._rsfDec))
        .map(({ _rsfDec: _ignored, ...rest }) => rest);

      const repeatedTransactions = Array.from(repeatedMap.values())
        .filter((r) => r.count >= 2)
        .map((r) => ({ voucherType: r.type, amount: r.amount, occurrences: r.count, latestDate: r.date }));

      const ninetyDaysAgo = new Date(Date.now() - 90 * 86400_000);
      const staleCheques = cheques
        .filter((c) => c.chequeDate <= ninetyDaysAgo)
        .map((c) => ({
          chequeNumber: c.chequeNumber,
          payee: c.payee,
          chequeDate: c.chequeDate.toISOString().slice(0, 10),
          amount: toMoneyString(c.amount.toString()),
        }));

      const highestVouchers = [...vouchers]
        .map((v) => ({
          v,
          amt: v.lines.reduce((s, l) => s.plus(d(l.baseDebit.toString())), d(0)),
        }))
        .sort((a, b) => b.amt.comparedTo(a.amt))
        .slice(0, 10)
        .map(({ v, amt }) => ({
          voucherNumber: v.voucherNumber,
          type: v.voucherType,
          date: v.postingDate.toISOString().slice(0, 10),
          amount: toMoneyString(amt),
          href: `/accounting/vouchers/new?editId=${v.id}`,
        }));

      const pendingAdvances = loans.map((l) => ({
        loanNumber: l.loanNumber,
        person: `${l.person.employeeCode} — ${l.person.fullName}`,
        principal: toMoneyString(l.principalAmount.toString()),
        remainingBalance: toMoneyString(l.remainingBalance.toString()),
      }));

      return {
        report,
        title: "Tally Audit & Data Analysis Tools (RSF, Repeated, Holiday & Stale Cheques)",
        summary: {
          rsfOutlierAccounts: rsfOutliers.length,
          repeatedPatterns: repeatedTransactions.length,
          sundayHolidayVouchers: holidayTransactions.length,
          staleChequesCount: staleCheques.length,
          pendingLoansAdvances: pendingAdvances.length,
          creditCheckedParties: relatedParties.length,
        },
        rsfOutliers,
        repeatedTransactions,
        holidayTransactions,
        staleCheques,
        highestVouchers,
        pendingAdvances,
      };
    }

    case "inventory-abc": {
      const [items, stockEntries] = await Promise.all([
        prisma.item.findMany({ where: { organizationId } }),
        prisma.stockLedgerEntry.findMany({ where: { organizationId } }),
      ]);
      const agg = aggregateStockByItem(stockEntries);
      const valued = items
        .map((it) => {
          const st = agg.get(it.id);
          const qty = st?.qty ?? d(0);
          const val = st?.value.gte(0) ? st.value : d(0);
          return { sku: it.sku, name: it.name, qty: toDbDecimal(qty), valueDec: val, value: toMoneyString(val) };
        })
        .sort((a, b) => b.valueDec.comparedTo(a.valueDec));
      const sumVal = valued.reduce((s, x) => s.plus(x.valueDec), d(0));
      const totalValDenom = sumVal.gt(0) ? sumVal : d(1);
      let running = d(0);
      const abcItems = valued.map((v) => {
        running = running.plus(v.valueDec);
        const cumPct = running.dividedBy(totalValDenom).times(100);
        const category = cumPct.lte(80)
          ? "A (Top 80% Value)"
          : cumPct.lte(95)
          ? "B (Next 15%)"
          : "C (Bottom 5%)";
        return { sku: v.sku, name: v.name, qty: v.qty, value: v.value, cumulativePct: `${cumPct.toFixed(1)}%`, abcClass: category };
      });
      return {
        report,
        title: "Inventory ABC Pareto Classification",
        summary: {
          totalItems: abcItems.length,
          totalInventoryValue: toMoneyString(sumVal),
          classACount: abcItems.filter((i) => i.abcClass.startsWith("A")).length,
        },
        abcItems,
      };
    }

    case "saas-metrics": {
      const [subs, defSchedules] = await Promise.all([
        prisma.customerSubscription.findMany({ where: { organizationId }, include: { plan: true, customer: true } }),
        prisma.deferredRevenueSchedule.findMany({ where: { subscription: { organizationId } } }),
      ]);
      let mrr = d(0);
      for (const s of subs) {
        if (s.status === "ACTIVE") {
          const p = d(s.plan.price.toString());
          mrr = mrr.plus(s.plan.billingInterval === "ANNUAL" ? p.div(12) : s.plan.billingInterval === "QUARTERLY" ? p.div(3) : p);
        }
      }
      const unrecDef = defSchedules.reduce(
        (s, r) => s.plus(d(r.totalDeferred.toString()).minus(d(r.recognizedToDate.toString()))),
        d(0)
      );
      return {
        report,
        title: "SaaS Subscriptions, MRR/ARR & Deferred Revenue Analytics",
        summary: {
          activeSubscriptions: subs.filter((s) => s.status === "ACTIVE").length,
          mrr: toMoneyString(mrr.toFixed(2)),
          arr: toMoneyString(mrr.times(12).toFixed(2)),
          unrecognizedDeferredRevenue: toMoneyString(unrecDef.toFixed(2)),
        },
        rows: subs.map((s) => ({
          code: s.subscriptionNumber,
          customer: s.customer.name,
          plan: s.plan.name,
          interval: s.plan.billingInterval,
          price: toMoneyString(s.plan.price.toString()),
          status: s.status,
        })),
      };
    }

    case "landed-cost-summary": {
      const allocations = await prisma.landedCostAllocation.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 40,
      });
      return {
        report,
        title: "Purchase Landed Cost Allocations (Freight, Customs & Insurance)",
        summary: {
          allocationsCount: allocations.length,
          totalCapitalized: toMoneyString(
            allocations.reduce((s, a) => s.plus(d(a.amount.toString())), d(0)).toFixed(2)
          ),
        },
        landedCosts: allocations.map((a) => ({
          costLabel: a.costLabel,
          grnId: a.grnId,
          amount: toMoneyString(a.amount.toString()),
          allocationMode: a.allocationMode,
          createdAt: a.createdAt.toISOString().slice(0, 10),
        })),
      };
    }

    case "verification-reports":
    default: {
      const [tb, editLogsCount, activeLocks, recentLogs] = await Promise.all([
        getTrialBalance({ organizationId }),
        prisma.editLog.count({ where: { organizationId } }),
        prisma.recordLock.findMany({ where: { organizationId, isActive: true } }),
        prisma.editLog.findMany({
          where: { organizationId },
          include: { actor: { select: { email: true } } },
          orderBy: { createdAt: "desc" },
          take: 25,
        }),
      ]);

      return {
        report: "verification-reports",
        title: "Verification Reports — Integrity, Locks & Edit Trail",
        checks: {
          trialBalanceTallied: tb.totals.isBalanced,
          closingDebit: tb.totals.closingDebit,
          closingCredit: tb.totals.closingCredit,
          totalEditLogEntries: editLogsCount,
          activeRecordLocks: activeLocks.length,
        },
        locks: activeLocks.map((l) => ({
          scopeType: l.scopeType,
          reason: l.reason,
          lockedAt: l.lockedAt.toISOString().slice(0, 10),
        })),
        recentLogs: recentLogs.map((l) => ({
          id: l.id,
          entityType: l.entityType,
          action: l.action,
          actor: l.actor?.email ?? "system",
          reason: l.reason ?? "—",
          createdAt: l.createdAt.toISOString().slice(0, 19).replace("T", " "),
        })),
      };
    }
  }
}
