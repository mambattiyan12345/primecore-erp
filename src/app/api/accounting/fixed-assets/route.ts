import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, toDbDecimal } from "@/lib/decimal";
import {
  computeDefaultScheduleIISalvage,
  disposeFixedAsset,
  INCOME_TAX_SEC32_BLOCKS,
  runMonthlyDepreciation,
  SCHEDULE_II_USEFUL_LIVES,
} from "@/lib/accounting/fixed-assets";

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
  // Schedule II Part C: defaults to 5% residual value if omitted
  salvageValue: z
    .string()
    .refine((v) => v === "" || d(v).gte(0))
    .optional(),
  costCentreId: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  serialTag: z.string().nullable().optional(),
});

const runDeprSchema = z.object({
  action: z.literal("RUN_DEPRECIATION"),
  periodDate: z.string().min(1),
  shiftMode: z.enum(["SINGLE", "DOUBLE", "TRIPLE"]).optional(),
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

    return NextResponse.json({
      categories,
      assets,
      scheduleIIPresets: SCHEDULE_II_USEFUL_LIVES,
      incomeTaxBlocks: INCOME_TAX_SEC32_BLOCKS,
    });
  } catch (error) {
    return handleApiError(error, "Failed to fetch fixed assets", 500);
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
      const { periodDate, shiftMode } = runDeprSchema.parse(body);
      const result = await runMonthlyDepreciation({
        organizationId: session.organizationId,
        periodDate,
        shiftMode,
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
    const category = await prisma.fixedAssetCategory.findFirst({
      where: { id: input.categoryId, organizationId: session.organizationId },
      select: { id: true },
    });
    if (!category) {
      throw new TenantOwnershipError("Fixed asset category does not belong to the active organization.");
    }

    // Default to Companies Act 2013 Schedule II 5% residual value when salvageValue is omitted/blank
    const resolvedSalvage =
      input.salvageValue === undefined || input.salvageValue === ""
        ? computeDefaultScheduleIISalvage(input.acquisitionCost)
        : input.salvageValue;

    if (d(resolvedSalvage).gt(d(input.acquisitionCost))) {
      return NextResponse.json(
        { error: "Salvage (residual) value cannot exceed acquisition cost" },
        { status: 400 }
      );
    }

    const asset = await prisma.fixedAsset.create({
      data: {
        organizationId: session.organizationId,
        categoryId: input.categoryId,
        assetCode: input.assetCode.trim(),
        name: input.name.trim(),
        acquisitionDate: new Date(input.acquisitionDate),
        acquisitionCost: toDbDecimal(input.acquisitionCost),
        salvageValue: toDbDecimal(resolvedSalvage),
        currentBookValue: toDbDecimal(input.acquisitionCost),
        costCentreId: input.costCentreId ?? null,
        location: input.location ?? null,
        serialTag: input.serialTag ?? null,
      },
      include: { category: true },
    });

    return NextResponse.json({ asset }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Fixed asset operation failed", 400);
  }
}
