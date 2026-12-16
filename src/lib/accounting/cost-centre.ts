import { prisma } from "@/lib/db";
import { d, toMoneyString } from "@/lib/decimal";

export async function getCostCentreSummary(organizationId: string) {
  const costCentres = await prisma.costCentre.findMany({
    where: { organizationId, isActive: true },
    include: {
      category: true,
      voucherLines: {
        where: { voucher: { status: "POSTED" } },
        select: { baseDebit: true, baseCredit: true },
      },
    },
    orderBy: { code: "asc" },
  });

  return costCentres.map((cc) => {
    const totalDebit = cc.voucherLines.reduce(
      (sum, l) => sum.plus(d(l.baseDebit.toString())),
      d(0)
    );
    const totalCredit = cc.voucherLines.reduce(
      (sum, l) => sum.plus(d(l.baseCredit.toString())),
      d(0)
    );
    return {
      id: cc.id,
      code: cc.code,
      name: cc.name,
      categoryName: cc.category.name,
      totalDebit: toMoneyString(totalDebit),
      totalCredit: toMoneyString(totalCredit),
      netBalance: toMoneyString(totalDebit.minus(totalCredit)),
    };
  });
}
