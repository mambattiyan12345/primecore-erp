import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { importAndAutoReconcileStatement } from "@/lib/erp/banking-reconciliation";

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [bankAccounts, imports, rules, voucherLines] = await Promise.all([
      prisma.bankAccount.findMany({
        where: { organizationId: session.organizationId },
        include: { ledgerAccount: { select: { code: true, name: true } } },
        orderBy: { bankName: "asc" },
      }),
      prisma.bankStatementImport.findMany({
        where: { organizationId: session.organizationId },
        include: {
          bankAccount: { select: { bankName: true, accountNumberMasked: true } },
          lines: {
            include: { reconciliation: true },
            orderBy: { txnDate: "desc" },
            take: 100,
          },
        },
        orderBy: { importedAt: "desc" },
        take: 10,
      }),
      prisma.bankMatchRule.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.voucherLine.findMany({
        where: {
          account: { organizationId: session.organizationId, isBankOrCash: true },
          voucher: { organizationId: session.organizationId, status: "POSTED" },
        },
        include: { voucher: { select: { id: true, voucherNumber: true, postingDate: true, narration: true } } },
        orderBy: { voucher: { postingDate: "desc" } },
        take: 60,
      }),
    ]);

    return NextResponse.json({ bankAccounts, imports, rules, voucherLines });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load banking data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "BANK_ACCOUNT") {
      const schema = z.object({
        ledgerAccountId: z.string().min(1),
        bankName: z.string().min(2),
        accountNumberMasked: z.string().min(4),
        ifscOrRouting: z.string().optional(),
      });
      const input = schema.parse(body);
      const bankAccount = await prisma.bankAccount.create({
        data: {
          organizationId: session.organizationId,
          ledgerAccountId: input.ledgerAccountId,
          bankName: input.bankName,
          accountNumberMasked: input.accountNumberMasked,
          ifscOrRouting: input.ifscOrRouting ?? null,
        },
      });
      return NextResponse.json({ bankAccount }, { status: 201 });
    }

    if (body.kind === "IMPORT_CSV") {
      const schema = z.object({
        bankAccountId: z.string().min(1),
        fileName: z.string().default("statement.csv"),
        csvText: z.string().min(5),
      });
      const input = schema.parse(body);
      const result = await importAndAutoReconcileStatement({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "CREATE_RULE") {
      const schema = z.object({
        name: z.string().min(2),
        pattern: z.string().min(2),
        targetAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const rule = await prisma.bankMatchRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          pattern: input.pattern,
          targetAccountId: input.targetAccountId,
        },
      });
      return NextResponse.json({ rule }, { status: 201 });
    }

    if (body.kind === "MANUAL_MATCH") {
      const schema = z.object({
        statementLineId: z.string().min(1),
        voucherLineId: z.string().nullable().optional(),
        matchedVoucherNo: z.string().nullable().optional(),
        unmatch: z.boolean().default(false),
      });
      const input = schema.parse(body);
      if (input.unmatch) {
        await prisma.bankReconciliation.deleteMany({
          where: { statementLineId: input.statementLineId },
        });
        await prisma.bankStatementLine.update({
          where: { id: input.statementLineId },
          data: { matchStatus: "UNMATCHED" },
        });
        return NextResponse.json({ matched: false });
      }
      await prisma.bankReconciliation.upsert({
        where: { statementLineId: input.statementLineId },
        create: {
          statementLineId: input.statementLineId,
          voucherLineId: input.voucherLineId ?? null,
          matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
        },
        update: {
          voucherLineId: input.voucherLineId ?? null,
          matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
        },
      });
      await prisma.bankStatementLine.update({
        where: { id: input.statementLineId },
        data: { matchStatus: "RECONCILED" },
      });
      return NextResponse.json({ matched: true });
    }

    return NextResponse.json({ error: "Unsupported banking operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Banking operation failed" },
      { status: 400 }
    );
  }
}
