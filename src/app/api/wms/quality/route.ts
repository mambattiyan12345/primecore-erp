import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { generateDocumentNumber } from "@/lib/erp/numbering";

export async function GET() {
  try {
    const session = await requireSession("wms:operate");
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
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch quality data" }, { status: 500 });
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
    const failed = d(input.failedQty);
    const status = failed.isZero() ? "PASSED" : d(input.passedQty).gt(0) ? "CONDITIONAL" : "FAILED";
    const inspectionNumber = await prisma.$transaction((tx) =>
      generateDocumentNumber(session.organizationId, "QUALITY_INSP", "QC", tx)
    );

    const inspection = await prisma.qualityInspection.create({
      data: {
        organizationId: session.organizationId,
        inspectionNumber,
        templateId: input.templateId ?? null,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        itemId: input.itemId ?? null,
        inspectedQty: toDbDecimal(input.inspectedQty),
        passedQty: toDbDecimal(input.passedQty),
        failedQty: toDbDecimal(input.failedQty),
        status,
        inspectorName: input.inspectorName ?? session.fullName,
        remarks: input.remarks ?? null,
      },
      include: { template: true },
    });
    return NextResponse.json({ inspection }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Quality operation failed" }, { status: 400 });
  }
}
