import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";

export async function GET() {
  try {
    const session = await requireSession("wms:operate", { readOnly: true });
    const [templates, rules, inspections] = await Promise.all([
      prisma.qualityTemplate.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { code: "asc" },
      }),
      prisma.qualityRule.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.qualityInspection.findMany({
        where: { organizationId: session.organizationId },
        include: { template: true, lines: true },
        orderBy: { inspectedAt: "desc" },
        take: 40,
      }),
    ]);
    return NextResponse.json({ templates, rules, inspections });
  } catch (error) {
    return handleApiError(error, "Failed to fetch quality data", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("wms:operate");
    const body = await req.json();

    if (body.kind === "TEMPLATE") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        sampleSizePct: z.string().default("10"),
        checklist: z.array(z.string()).default(["Visual Finish", "Dimensional Tolerance"]),
      });
      const input = schema.parse(body);
      const template = await prisma.qualityTemplate.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          sampleSizePct: toDbDecimal(input.sampleSizePct, 2),
          checklistJson: input.checklist,
        },
      });
      return NextResponse.json({ template }, { status: 201 });
    }

    if (body.kind === "RULE") {
      const schema = z.object({
        name: z.string().min(2),
        triggerOn: z.string().default("GRN_POST"),
        blockOnFail: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const rule = await prisma.qualityRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          triggerOn: input.triggerOn,
          blockOnFail: input.blockOnFail,
        },
      });
      return NextResponse.json({ rule }, { status: 201 });
    }

    const schema = z.object({
      templateId: z.string().nullable().optional(),
      sourceType: z.string().default("GoodsReceiptNote"),
      sourceId: z.string().default("GRN-INSPECT"),
      itemId: z.string().nullable().optional(),
      inspectedQty: z.string().refine((v) => d(v).gt(0)),
      passedQty: z.string().refine((v) => d(v).gte(0)),
      failedQty: z.string().refine((v) => d(v).gte(0)).default("0"),
      inspectorName: z.string().optional(),
      remarks: z.string().optional(),
    });
    const input = schema.parse(body);
    const inspected = d(input.inspectedQty);
    const passed = d(input.passedQty);
    const failed = d(input.failedQty);
    if (passed.plus(failed).gt(inspected)) {
      return NextResponse.json(
        { error: "Passed quantity plus failed quantity cannot exceed inspected quantity." },
        { status: 400 }
      );
    }

    const status = failed.isZero() ? "PASSED" : passed.gt(0) ? "CONDITIONAL" : "FAILED";

    const inspection = await prisma.$transaction(async (tx) => {
      if (input.templateId) {
        const tpl = await tx.qualityTemplate.findFirst({
          where: { id: input.templateId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!tpl) {
          throw new TenantOwnershipError("Quality template does not belong to the active organization.");
        }
      }
      if (input.itemId) {
        const item = await tx.item.findFirst({
          where: { id: input.itemId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!item) {
          throw new TenantOwnershipError("Item does not belong to the active organization.");
        }
      }

      const inspectionNumber = await generateDocumentNumber(
        session.organizationId,
        "QUALITY_INSP",
        "QC",
        tx
      );

      return tx.qualityInspection.create({
        data: {
          organizationId: session.organizationId,
          inspectionNumber,
          templateId: input.templateId ?? null,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          itemId: input.itemId ?? null,
          inspectedQty: toDbDecimal(inspected),
          passedQty: toDbDecimal(passed),
          failedQty: toDbDecimal(failed),
          status,
          inspectorName: input.inspectorName ?? session.fullName,
          remarks: input.remarks ?? null,
        },
        include: { template: true },
      });
    });

    return NextResponse.json({ inspection }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Quality operation failed", 400);
  }
}
