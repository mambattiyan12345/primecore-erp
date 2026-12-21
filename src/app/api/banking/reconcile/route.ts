import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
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
    return handleApiError(error, "Failed to load banking data", 500);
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
      const ledger = await prisma.ledgerAccount.findFirst({
        where: { id: input.ledgerAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!ledger) {
        throw new TenantOwnershipError("Ledger account does not belong to the active organization.");
      }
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
      const bankAccount = await prisma.bankAccount.findFirst({
        where: { id: input.bankAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!bankAccount) {
        throw new TenantOwnershipError("Bank account does not belong to the active organization.");
      }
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
      const targetAccount = await prisma.ledgerAccount.findFirst({
        where: { id: input.targetAccountId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!targetAccount) {
        throw new TenantOwnershipError("Target account does not belong to the active organization.");
      }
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

      const matched = await prisma.$transaction(async (tx) => {
        const statementLine = await tx.bankStatementLine.findFirst({
          where: {
            id: input.statementLineId,
            statementImport: { organizationId: session.organizationId },
          },
          select: { id: true },
        });
        if (!statementLine) {
          throw new TenantOwnershipError("Bank statement line does not belong to the active organization.");
        }

        if (input.unmatch) {
          await tx.bankReconciliation.deleteMany({
            where: { statementLineId: statementLine.id },
          });
          await tx.bankStatementLine.update({
            where: { id: statementLine.id },
            data: { matchStatus: "UNMATCHED" },
          });
          return false;
        }

        if (input.voucherLineId) {
          const voucherLine = await tx.voucherLine.findFirst({
            where: {
              id: input.voucherLineId,
              voucher: { organizationId: session.organizationId },
            },
            select: { id: true },
          });
          if (!voucherLine) {
            throw new TenantOwnershipError("Voucher line does not belong to the active organization.");
          }
        }

        await tx.bankReconciliation.upsert({
          where: { statementLineId: statementLine.id },
          create: {
            statementLineId: statementLine.id,
            voucherLineId: input.voucherLineId ?? null,
            matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
          },
          update: {
            voucherLineId: input.voucherLineId ?? null,
            matchedVoucherNo: input.matchedVoucherNo ?? "MANUAL",
          },
        });
        await tx.bankStatementLine.update({
          where: { id: statementLine.id },
          data: { matchStatus: "RECONCILED" },
        });
        return true;
      });

      return NextResponse.json({ matched });
    }

    return NextResponse.json({ error: "Unsupported banking operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Banking operation failed", 400);
  }
}
