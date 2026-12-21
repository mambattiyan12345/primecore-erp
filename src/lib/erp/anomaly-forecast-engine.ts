import type { AnomalySeverity } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, roundMoney, sumMoney, toDbDecimal } from "@/lib/decimal";

export async function runAnomalyScan(organizationId: string) {
  const [vouchers, bills, items, stockEntries] = await Promise.all([
    prisma.voucher.findMany({
      where: { organizationId, status: "POSTED" },
      orderBy: { postingDate: "desc" },
      take: 200,
    }),
    prisma.vendorBill.findMany({
      where: { organizationId },
      include: { vendor: true },
    }),
    prisma.item.findMany({ where: { organizationId, isActive: true } }),
    prisma.stockLedgerEntry.findMany({
      where: { organizationId },
      select: { itemId: true, qtyDelta: true },
    }),
  ]);

  const detected: Array<{
    ruleCode: string;
    severity: AnomalySeverity;
    entityType: string;
    entityId: string;
    message: string;
  }> = [];

  // 1) Weekend Journal Postings
  for (const v of vouchers) {
    const day = v.postingDate.getUTCDay();
    if (v.voucherType === "JOURNAL" && (day === 0 || day === 6)) {
      detected.push({
        ruleCode: "WEEKEND_JOURNAL",
        severity: "MEDIUM",
        entityType: "Voucher",
        entityId: v.id,
        message: `Manual Journal ${v.voucherNumber} posted on weekend (${v.postingDate.toISOString().slice(0, 10)}) for ${v.totalBaseDebit}`,
      });
    }
  }

  // 2) Duplicate Vendor Invoice Reference or 3-Way Match Variance
  const seenRefs = new Set<string>();
  for (const b of bills) {
    if (b.vendorInvoiceRef) {
      const key = `${b.vendorId}:${b.vendorInvoiceRef.toLowerCase()}`;
      if (seenRefs.has(key)) {
        detected.push({
          ruleCode: "DUPLICATE_VENDOR_REF",
          severity: "CRITICAL",
          entityType: "VendorBill",
          entityId: b.id,
          message: `Duplicate vendor invoice reference "${b.vendorInvoiceRef}" detected on ${b.billNumber} (${b.vendor.name})`,
        });
      }
      seenRefs.add(key);
    }
    if (b.matchStatus === "QTY_VARIANCE" || b.matchStatus === "PRICE_VARIANCE" || b.matchStatus === "OVERRIDE_APPROVED") {
      detected.push({
        ruleCode: "THREE_WAY_VARIANCE",
        severity: "HIGH",
        entityType: "VendorBill",
        entityId: b.id,
        message: `Vendor Bill ${b.billNumber} has 3-Way Match status ${b.matchStatus}`,
      });
    }
  }

  // 3) Reorder point / low-stock warning
  const qtyByItem = new Map<string, ReturnType<typeof d>>();
  for (const e of stockEntries) {
    qtyByItem.set(e.itemId, (qtyByItem.get(e.itemId) ?? d(0)).plus(d(e.qtyDelta.toString())));
  }
  for (const item of items) {
    const onHand = qtyByItem.get(item.id) ?? d(0);
    const reorder = d(item.reorderPoint.toString());
    if (reorder.gt(0) && onHand.lt(reorder)) {
      detected.push({
        ruleCode: "LOW_STOCK_RISK",
        severity: "MEDIUM",
        entityType: "Item",
        entityId: item.id,
        message: `Item ${item.sku} (${item.name}) stock ${onHand.toFixed(2)} is below reorder point ${reorder.toFixed(2)}`,
      });
    }
  }

  // 4) Overdue Receivables
  const overdueInvoices = await prisma.salesInvoice.findMany({
    where: {
      organizationId,
      status: { in: ["POSTED", "PARTIAL"] },
      dueDate: { lt: new Date() },
      balanceDue: { gt: 0 },
    },
    include: { customer: true },
  });
  for (const inv of overdueInvoices) {
    detected.push({
      ruleCode: "OVERDUE_RECEIVABLE",
      severity: "HIGH",
      entityType: "SalesInvoice",
      entityId: inv.id,
      message: `Overdue receivable ${inv.invoiceNumber} (${inv.customer.name}): Balance ${inv.balanceDue} due since ${inv.dueDate.toISOString().slice(0, 10)}`,
    });
  }

  // 5) >2σ Expense Spike Detection
  const expenseLines = await prisma.voucherLine.findMany({
    where: {
      voucher: { organizationId, status: "POSTED" },
      account: { group: { nature: "EXPENSE" } },
      baseDebit: { gt: 0 },
    },
    include: { voucher: { select: { voucherNumber: true } }, account: { select: { name: true } } },
    take: 200,
  });
  const spikes = detectTwoSigmaSpikes(
    expenseLines.map((l) => ({
      id: l.id,
      label: `${l.voucher.voucherNumber} (${l.account.name})`,
      amount: l.baseDebit.toString(),
    }))
  );
  for (const sp of spikes) {
    detected.push({
      ruleCode: "EXPENSE_SPIKE_2SIGMA",
      severity: "HIGH",
      entityType: "VoucherLine",
      entityId: sp.id,
      message: `Expense spike (>2σ) on ${sp.label}: ${sp.amount} exceeds threshold ${sp.threshold} (mean ${sp.mean})`,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.anomalyAlert.deleteMany({
      where: { organizationId, isResolved: false },
    });

    if (detected.length > 0) {
      await tx.anomalyAlert.createMany({
        data: detected.map((a) => ({
          organizationId,
          ...a,
        })),
      });
    }
  });

  return prisma.anomalyAlert.findMany({
    where: { organizationId },
    orderBy: { detectedAt: "desc" },
    take: 50,
  });
}

export async function generateCashflowForecast(organizationId: string, horizonDays = 90) {
  const [bankLedgers, openInvoices, openBills, payrollRuns] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: { organizationId, isBankOrCash: true },
      include: { voucherLines: { where: { voucher: { status: "POSTED" } } } },
    }),
    prisma.salesInvoice.findMany({
      where: { organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: { balanceDue: true, dueDate: true },
    }),
    prisma.vendorBill.findMany({
      where: { organizationId, status: { in: ["POSTED", "PARTIAL"] } },
      select: { balanceDue: true, dueDate: true },
    }),
    prisma.payrollRun.findMany({
      where: { organizationId },
      orderBy: { payDate: "desc" },
      take: 3,
      select: { totalNetPay: true },
    }),
  ]);

  let openingCash = d(0);
  for (const acc of bankLedgers) {
    const open = acc.openingSide === "DR" ? d(acc.openingBalance.toString()) : d(acc.openingBalance.toString()).negated();
    const net = acc.voucherLines.reduce(
      (s, l) => s.plus(d(l.baseDebit.toString())).minus(d(l.baseCredit.toString())),
      open
    );
    openingCash = openingCash.plus(net);
  }

  const avgPayroll =
    payrollRuns.length > 0
      ? sumMoney(payrollRuns.map((p) => p.totalNetPay.toString())).dividedBy(payrollRuns.length)
      : d(0);

  const now = new Date();
  const buckets = [
    { label: "0–30 Days", minDay: -365, maxDay: 30 },
    { label: "31–60 Days", minDay: 31, maxDay: 60 },
    { label: "61–90 Days", minDay: 61, maxDay: 90 },
  ].filter((_, idx) => (idx + 1) * 30 <= horizonDays || idx === 0);

  const linePayloads = buckets.map((b) => {
    const inflow = sumMoney(
      openInvoices
        .filter((inv) => {
          const days = Math.ceil((inv.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
          return days >= b.minDay && days <= b.maxDay;
        })
        .map((i) => i.balanceDue.toString())
    );
    const apOutflow = sumMoney(
      openBills
        .filter((bill) => {
          const days = Math.ceil((bill.dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
          return days >= b.minDay && days <= b.maxDay;
        })
        .map((bill) => bill.balanceDue.toString())
    );
    const outflow = roundMoney(apOutflow.plus(avgPayroll), 2);
    const net = roundMoney(inflow.minus(outflow), 2);
    return {
      bucketLabel: b.label,
      inflowAmount: toDbDecimal(inflow),
      outflowAmount: toDbDecimal(outflow),
      netCashflow: toDbDecimal(net),
    };
  });

  const totalInflow = roundMoney(sumMoney(linePayloads.map((l) => l.inflowAmount)), 2);
  const totalOutflow = roundMoney(sumMoney(linePayloads.map((l) => l.outflowAmount)), 2);
  const projectedClosing = roundMoney(openingCash.plus(totalInflow).minus(totalOutflow), 2);

  return prisma.cashflowForecast.create({
    data: {
      organizationId,
      horizonDays,
      openingCash: toDbDecimal(openingCash),
      projectedInflow: toDbDecimal(totalInflow),
      projectedOutflow: toDbDecimal(totalOutflow),
      projectedClosing: toDbDecimal(projectedClosing),
      lines: { create: linePayloads },
    },
    include: { lines: true },
  });
}

/**
 * Pure statistical >2-sigma (2 standard deviations) spike detector using strict decimal.js arithmetic.
 */
export function detectTwoSigmaSpikes(
  entries: Array<{ id: string; label: string; amount: string }>
): Array<{ id: string; label: string; amount: string; mean: string; threshold: string }> {
  if (entries.length < 3) return [];
  const amounts = entries.map((e) => d(e.amount));
  const count = d(amounts.length);
  const sum = amounts.reduce((acc, x) => acc.plus(x), d(0));
  const mean = sum.dividedBy(count);
  const variance = amounts
    .reduce((acc, x) => acc.plus(x.minus(mean).pow(2)), d(0))
    .dividedBy(count);
  const stdDev = variance.sqrt();
  if (stdDev.lte(0)) return [];
  const threshold = mean.plus(stdDev.times(2));

  return entries
    .map((e, idx) => ({ entry: e, amt: amounts[idx] }))
    .filter(({ amt }) => amt.gt(threshold))
    .map(({ entry, amt }) => ({
      id: entry.id,
      label: entry.label,
      amount: roundMoney(amt, 2).toFixed(2),
      mean: roundMoney(mean, 2).toFixed(2),
      threshold: roundMoney(threshold, 2).toFixed(2),
    }));
}
