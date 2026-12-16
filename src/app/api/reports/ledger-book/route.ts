import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toMoneyString } from "@/lib/decimal";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
    const { searchParams } = new URL(req.url);
    const accountId = searchParams.get("accountId");

    if (!accountId) {
      const accounts = await prisma.ledgerAccount.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      });
      return NextResponse.json({ accounts, entries: [] });
    }

    const account = await prisma.ledgerAccount.findFirstOrThrow({
      where: { id: accountId, organizationId: session.organizationId },
      include: { group: true },
    });

    const lines = await prisma.voucherLine.findMany({
      where: {
        accountId: account.id,
        voucher: { organizationId: session.organizationId, status: "POSTED" },
      },
      include: {
        voucher: {
          select: {
            id: true,
            voucherNumber: true,
            voucherType: true,
            postingDate: true,
            narration: true,
          },
        },
        costCentre: { select: { code: true, name: true } },
      },
      orderBy: [{ voucher: { postingDate: "asc" } }, { lineOrder: "asc" }],
    });

    let running =
      account.openingSide === "DR"
        ? d(account.openingBalance.toString())
        : d(account.openingBalance.toString()).negated();

    const entries = lines.map((l) => {
      running = running.plus(d(l.baseDebit.toString())).minus(d(l.baseCredit.toString()));
      return {
        id: l.id,
        voucherId: l.voucher.id,
        voucherNumber: l.voucher.voucherNumber,
        voucherType: l.voucher.voucherType,
        postingDate: l.voucher.postingDate.toISOString().slice(0, 10),
        costCentre: l.costCentre?.code ?? "—",
        narration: l.narration ?? l.voucher.narration ?? "—",
        baseDebit: toMoneyString(l.baseDebit.toString()),
        baseCredit: toMoneyString(l.baseCredit.toString()),
        runningBalance: `${toMoneyString(running.abs())} ${running.gte(0) ? "Dr" : "Cr"}`,
      };
    });

    return NextResponse.json({ account, entries });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load ledger book" }, { status: 500 });
  }
}
