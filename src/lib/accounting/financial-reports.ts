import { prisma } from "@/lib/db";
import { d, toMoneyString } from "@/lib/decimal";
import type { TrialBalanceRow } from "@/types/accounting";

export async function getTrialBalance(params: {
  organizationId: string;
  asOfDate?: Date;
}) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { organizationId: params.organizationId, isActive: true },
    include: { group: true },
    orderBy: { code: "asc" },
  });

  const postedLines = await prisma.voucherLine.findMany({
    where: {
      voucher: {
        organizationId: params.organizationId,
        status: "POSTED",
        ...(params.asOfDate ? { postingDate: { lte: params.asOfDate } } : {}),
      },
    },
    select: {
      accountId: true,
      baseDebit: true,
      baseCredit: true,
    },
  });

  const byAccount = new Map<string, { dr: ReturnType<typeof d>; cr: ReturnType<typeof d> }>();
  for (const line of postedLines) {
    const curr = byAccount.get(line.accountId) ?? { dr: d(0), cr: d(0) };
    curr.dr = curr.dr.plus(d(line.baseDebit.toString()));
    curr.cr = curr.cr.plus(d(line.baseCredit.toString()));
    byAccount.set(line.accountId, curr);
  }

  let grandDebit = d(0);
  let grandCredit = d(0);

  const rows: TrialBalanceRow[] = accounts.map((acc) => {
    const openAmt = d(acc.openingBalance.toString());
    const openDr = acc.openingSide === "DR" ? openAmt : d(0);
    const openCr = acc.openingSide === "CR" ? openAmt : d(0);
    const period = byAccount.get(acc.id) ?? { dr: d(0), cr: d(0) };

    const net = openDr.minus(openCr).plus(period.dr).minus(period.cr);
    const closeDr = net.gte(0) ? net : d(0);
    const closeCr = net.lt(0) ? net.abs() : d(0);

    grandDebit = grandDebit.plus(closeDr);
    grandCredit = grandCredit.plus(closeCr);

    return {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      nature: acc.group.nature,
      groupName: acc.group.name,
      scheduleIIICode: acc.group.scheduleIIICode,
      openingDebit: toMoneyString(openDr),
      openingCredit: toMoneyString(openCr),
      periodDebit: toMoneyString(period.dr),
      periodCredit: toMoneyString(period.cr),
      closingDebit: toMoneyString(closeDr),
      closingCredit: toMoneyString(closeCr),
      openingSide: acc.openingSide,
    };
  });

  return {
    rows,
    totals: {
      closingDebit: toMoneyString(grandDebit),
      closingCredit: toMoneyString(grandCredit),
      isBalanced: toMoneyString(grandDebit) === toMoneyString(grandCredit),
    },
  };
}
