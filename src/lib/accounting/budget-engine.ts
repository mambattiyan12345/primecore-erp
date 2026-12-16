import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";

export async function getBudgetVarianceReport(params: {
  organizationId: string;
  budgetId: string;
}) {
  const budget = await prisma.budget.findFirstOrThrow({
    where: { id: params.budgetId, organizationId: params.organizationId },
    include: {
      fiscalYear: true,
      lines: {
        include: {
          account: true,
          costCentre: true,
        },
      },
    },
  });

  const vouchers = await prisma.voucherLine.findMany({
    where: {
      voucher: {
        organizationId: params.organizationId,
        status: "POSTED",
        postingDate: {
          gte: budget.fiscalYear.startDate,
          lte: budget.fiscalYear.endDate,
        },
      },
    },
    include: {
      voucher: { select: { postingDate: true } },
    },
  });

  const rows = budget.lines.map((bl) => {
    const matchingLines = vouchers.filter((vl) => {
      const month = vl.voucher.postingDate.getUTCMonth() + 1;
      const matchesAccount = vl.accountId === bl.accountId;
      const matchesCc = bl.costCentreId ? vl.costCentreId === bl.costCentreId : true;
      return matchesAccount && matchesCc && month === bl.periodMonth;
    });

    const actualNet = matchingLines.reduce((acc, vl) => {
      const dr = d(vl.baseDebit.toString());
      const cr = d(vl.baseCredit.toString());
      return bl.account.groupId ? acc.plus(dr).minus(cr) : acc.plus(dr).minus(cr);
    }, d(0));

    const budgeted = d(bl.budgetedAmount.toString());
    const variance = budgeted.minus(actualNet.abs());

    return {
      id: bl.id,
      accountCode: bl.account.code,
      accountName: bl.account.name,
      costCentreName: bl.costCentre?.name ?? "All",
      periodMonth: bl.periodMonth,
      budgetedAmount: toDbDecimal(budgeted, 2),
      actualAmount: toDbDecimal(actualNet.abs(), 2),
      varianceAmount: toDbDecimal(variance, 2),
      utilizationPercent: budgeted.gt(0)
        ? toDbDecimal(actualNet.abs().dividedBy(budgeted).times(100), 2)
        : "0.00",
    };
  });

  return { budget, rows };
}
