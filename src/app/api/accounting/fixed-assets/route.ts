import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { disposeFixedAsset, runMonthlyDepreciation } from "@/lib/accounting/fixed-assets";

const createCategorySchema = z.object({
  action: z.literal("CREATE_CATEGORY"),
  name: z.string().min(2),
  method: z.enum(["SLM", "WDV"]).default("SLM"),
  ratePercent: z.string().refine((v) => d(v).gte(0)),
  usefulLifeMonths: z.coerce.number().int().positive().default(60),
  assetAccountId: z.string().min(1),
  accumDeprAccountId: z.string().min(1),
  deprExpenseAccountId: z.string().min(1),
});

const createAssetSchema = z.object({
  categoryId: z.string().min(1),
  assetCode: z.string().min(2),
  name: z.string().min(2),
  acquisitionDate: z.string().min(1),
  acquisitionCost: z.string().refine((v) => d(v).gt(0)),
  salvageValue: z.string().refine((v) => d(v).gte(0)).default("0"),
  costCentreId: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  serialTag: z.string().nullable().optional(),
});

const runDeprSchema = z.object({
  action: z.literal("RUN_DEPRECIATION"),
  periodDate: z.string().min(1),
});

const disposeSchema = z.object({
  action: z.literal("DISPOSE"),
  assetId: z.string().min(1),
  disposalDate: z.string().min(1),
  saleProceeds: z.string().refine((v) => d(v).gte(0)),
  bankOrDebtorAccountId: z.string().min(1),
  gainLossAccountId: z.string().min(1),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [categories, assets] = await Promise.all([
      prisma.fixedAssetCategory.findMany({
        where: { organizationId: session.organizationId },
      }),
      prisma.fixedAsset.findMany({
        where: { organizationId: session.organizationId },
        include: {
          category: true,
          costCentre: true,
          schedules: { orderBy: { periodDate: "desc" }, take: 12 },
          disposals: true,
        },
        orderBy: { assetCode: "asc" },
      }),
    ]);

    return NextResponse.json({ categories, assets });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch fixed assets" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("assets:manage");
    const body = await req.json();

    if (body.action === "CREATE_CATEGORY") {
      const input = createCategorySchema.parse(body);
      const category = await prisma.fixedAssetCategory.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          method: input.method,
          ratePercent: toDbDecimal(input.ratePercent, 2),
          usefulLifeMonths: input.usefulLifeMonths,
          assetAccountId: input.assetAccountId,
          accumDeprAccountId: input.accumDeprAccountId,
          deprExpenseAccountId: input.deprExpenseAccountId,
        },
      });
      return NextResponse.json({ category }, { status: 201 });
    }

    if (body.action === "RUN_DEPRECIATION") {
      const { periodDate } = runDeprSchema.parse(body);
      const result = await runMonthlyDepreciation({
        organizationId: session.organizationId,
        periodDate,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.action === "DISPOSE") {
      const input = disposeSchema.parse(body);
      const result = await disposeFixedAsset({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const input = createAssetSchema.parse(body);
    const asset = await prisma.fixedAsset.create({
      data: {
        organizationId: session.organizationId,
        categoryId: input.categoryId,
        assetCode: input.assetCode.trim(),
        name: input.name.trim(),
        acquisitionDate: new Date(input.acquisitionDate),
        acquisitionCost: toDbDecimal(input.acquisitionCost),
        salvageValue: toDbDecimal(input.salvageValue),
        currentBookValue: toDbDecimal(input.acquisitionCost),
        costCentreId: input.costCentreId ?? null,
        location: input.location ?? null,
        serialTag: input.serialTag ?? null,
      },
      include: { category: true },
    });

    return NextResponse.json({ asset }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Fixed asset operation failed" },
      { status: 400 }
    );
  }
}
