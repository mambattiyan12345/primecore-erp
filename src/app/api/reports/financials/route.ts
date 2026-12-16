import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { getTrialBalance } from "@/lib/accounting/financial-reports";
import { d, divMoney, toMoneyString } from "@/lib/decimal";

function computeAgingBuckets(
  items: Array<{ dueDate: Date; balanceDue: { toString(): string } }>,
  now: Date
) {
  const buckets = { b0_30: d(0), b31_60: d(0), b61_90: d(0), b90plus: d(0) };
  for (const item of items) {
    const bal = d(item.balanceDue.toString());
    if (bal.lte(0)) continue;
    const days = Math.max(0, Math.floor((now.getTime() - item.dueDate.getTime()) / (1000 * 60 * 60 * 24)));
    if (days <= 30) buckets.b0_30 = buckets.b0_30.plus(bal);
    else if (days <= 60) buckets.b31_60 = buckets.b31_60.plus(bal);
    else if (days <= 90) buckets.b61_90 = buckets.b61_90.plus(bal);
    else buckets.b90plus = buckets.b90plus.plus(bal);
  }
  return {
    b0_30: toMoneyString(buckets.b0_30),
    b31_60: toMoneyString(buckets.b31_60),
    b61_90: toMoneyString(buckets.b61_90),
    b90plus: toMoneyString(buckets.b90plus),
  };
}

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
    const { searchParams } = new URL(req.url);
    const asOfParam = searchParams.get("asOfDate");
    const asOfDate = asOfParam ? new Date(asOfParam) : undefined;

    const [tb, openInvoices, openBills] = await Promise.all([
      getTrialBalance({ organizationId: session.organizationId, asOfDate }),
      prisma.salesInvoice.findMany({
        where: { organizationId: session.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
        select: { dueDate: true, balanceDue: true },
      }),
      prisma.vendorBill.findMany({
        where: { organizationId: session.organizationId, status: { in: ["POSTED", "PARTIAL"] } },
        select: { dueDate: true, balanceDue: true },
      }),
    ]);

    let totalIncome = d(0);
    let totalExpense = d(0);
    let totalAssets = d(0);
    let totalLiabilities = d(0);
    let totalEquity = d(0);
    let currentAssets = d(0);
    let currentLiabilities = d(0);
    let cashEquivalents = d(0);

    for (const row of tb.rows) {
      const netDrMinusCr = d(row.closingDebit).minus(d(row.closingCredit));
      if (row.nature === "INCOME") totalIncome = totalIncome.plus(netDrMinusCr.negated());
      if (row.nature === "EXPENSE") totalExpense = totalExpense.plus(netDrMinusCr);
      if (row.nature === "ASSET") {
        totalAssets = totalAssets.plus(netDrMinusCr);
        if (row.scheduleIIICode?.startsWith("BS_CA")) currentAssets = currentAssets.plus(netDrMinusCr);
        if (row.scheduleIIICode === "BS_CA_CASH") cashEquivalents = cashEquivalents.plus(netDrMinusCr);
      }
      if (row.nature === "LIABILITY") {
        const liab = netDrMinusCr.negated();
        totalLiabilities = totalLiabilities.plus(liab);
        if (row.scheduleIIICode?.startsWith("BS_CL")) currentLiabilities = currentLiabilities.plus(liab);
      }
      if (row.nature === "EQUITY") totalEquity = totalEquity.plus(netDrMinusCr.negated());
    }

    const netProfit = totalIncome.minus(totalExpense);
    const totalEquityWithProfit = totalEquity.plus(netProfit);

    const currentRatio = currentLiabilities.gt(0)
      ? divMoney(currentAssets, currentLiabilities, 2).toFixed(2)
      : "N/A";
    const netMarginPct = totalIncome.gt(0)
      ? divMoney(netProfit.times(100), totalIncome, 2).toFixed(2)
      : "0.00";
    const debtToEquity = totalEquityWithProfit.gt(0)
      ? divMoney(totalLiabilities, totalEquityWithProfit, 2).toFixed(2)
      : "N/A";

    const now = new Date();

    return NextResponse.json({
      trialBalance: tb,
      summary: {
        totalIncome: toMoneyString(totalIncome),
        totalExpense: toMoneyString(totalExpense),
        netProfit: toMoneyString(netProfit),
        totalAssets: toMoneyString(totalAssets),
        totalLiabilities: toMoneyString(totalLiabilities),
        totalEquityIncludingProfit: toMoneyString(totalEquityWithProfit),
      },
      cashFlow: {
        operatingCashFlow: toMoneyString(netProfit),
        cashAndBankClosing: toMoneyString(cashEquivalents),
      },
      ratios: {
        currentRatio,
        netMarginPct,
        debtToEquity,
      },
      aging: {
        receivables: computeAgingBuckets(openInvoices, now),
        payables: computeAgingBuckets(openBills, now),
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to build financial report" }, { status: 500 });
  }
}
