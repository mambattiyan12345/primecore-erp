import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { importAndAutoReconcileStatement } from "@/lib/erp/banking-reconciliation";

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [bankAccounts, imports] = await Promise.all([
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
    ]);

    return NextResponse.json({ bankAccounts, imports });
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
