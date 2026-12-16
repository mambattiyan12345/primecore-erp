import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { getBudgetVarianceReport } from "@/lib/accounting/budget-engine";

const createBudgetSchema = z.object({
  fiscalYearId: z.string().min(1),
  name: z.string().min(2),
  description: z.string().optional(),
  lines: z
    .array(
      z.object({
        accountId: z.string().min(1),
        costCentreId: z.string().nullable().optional(),
        periodMonth: z.number().int().min(1).max(12),
        budgetedAmount: z.string().refine((v) => d(v).gte(0)),
      })
    )
    .min(1),
});

export async function GET(req: Request) {
  try {
    const session = await requireSession("accounting:read");
    const { searchParams } = new URL(req.url);
    const budgetId = searchParams.get("budgetId");

    if (budgetId) {
      const report = await getBudgetVarianceReport({
        organizationId: session.organizationId,
        budgetId,
      });
      return NextResponse.json(report);
    }

    const [budgets, fiscalYears] = await Promise.all([
      prisma.budget.findMany({
        where: { organizationId: session.organizationId },
        include: { fiscalYear: true, _count: { select: { lines: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.fiscalYear.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { startDate: "desc" },
      }),
    ]);

    return NextResponse.json({ budgets, fiscalYears });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load budgets" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("budgets:manage");
    const body = await req.json();
    const input = createBudgetSchema.parse(body);

    const budget = await prisma.budget.create({
      data: {
        organizationId: session.organizationId,
        fiscalYearId: input.fiscalYearId,
        name: input.name,
        description: input.description ?? null,
        lines: {
          create: input.lines.map((l) => ({
            accountId: l.accountId,
            costCentreId: l.costCentreId ?? null,
            periodMonth: l.periodMonth,
            budgetedAmount: toDbDecimal(l.budgetedAmount),
          })),
        },
      },
      include: { lines: true },
    });

    return NextResponse.json({ budget }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create budget" }, { status: 500 });
  }
}
