import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

export async function GET() {
  try {
    const session = await requireSession("org:manage");
    const [customFields, reportingTags, workflowRules, webhooks] = await Promise.all([
      prisma.customFieldDef.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
      prisma.reportingTag.findMany({ where: { organizationId: session.organizationId }, orderBy: { name: "asc" } }),
      prisma.workflowRule.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
      prisma.webhookEndpoint.findMany({ where: { organizationId: session.organizationId }, orderBy: { createdAt: "desc" } }),
    ]);
    return NextResponse.json({ customFields, reportingTags, workflowRules, webhooks });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load customization settings" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const body = await req.json();

    if (body.kind === "CUSTOM_FIELD") {
      const schema = z.object({
        moduleName: z.string().min(2),
        fieldKey: z.string().min(2),
        label: z.string().min(2),
        fieldType: z.enum(["TEXT", "NUMBER", "DATE", "SELECT"]).default("TEXT"),
        optionsCsv: z.string().optional(),
        isRequired: z.boolean().default(false),
      });
      const input = schema.parse(body);
      const optionsJson = input.optionsCsv
        ? input.optionsCsv.split(",").map((s) => s.trim()).filter(Boolean)
        : null;
      const customField = await prisma.customFieldDef.create({
        data: {
          organizationId: session.organizationId,
          moduleName: input.moduleName,
          fieldKey: input.fieldKey.trim().toLowerCase().replace(/\s+/g, "_"),
          label: input.label.trim(),
          fieldType: input.fieldType,
          optionsJson: optionsJson ? (optionsJson as Prisma.InputJsonValue) : undefined,
          isRequired: input.isRequired,
        },
      });
      return NextResponse.json({ customField }, { status: 201 });
    }

    if (body.kind === "REPORTING_TAG") {
      const schema = z.object({ name: z.string().min(2), valuesCsv: z.string().min(1) });
      const input = schema.parse(body);
      const valuesJson = input.valuesCsv.split(",").map((s) => s.trim()).filter(Boolean);
      const reportingTag = await prisma.reportingTag.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          valuesJson: valuesJson as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({ reportingTag }, { status: 201 });
    }

    if (body.kind === "WORKFLOW_RULE") {
      const schema = z.object({
        name: z.string().min(2),
        moduleName: z.string().min(2),
        triggerEvent: z.string().min(2),
        conditionField: z.string().default("grandTotal"),
        conditionThreshold: z.string().default("50000"),
        actionType: z.string().min(2),
        actionTarget: z.string().default("APPROVER_ALERT"),
      });
      const input = schema.parse(body);
      const workflowRule = await prisma.workflowRule.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          moduleName: input.moduleName,
          triggerEvent: input.triggerEvent,
          conditionJson: { field: input.conditionField, gte: input.conditionThreshold } as Prisma.InputJsonValue,
          actionType: input.actionType,
          actionConfig: { target: input.actionTarget } as Prisma.InputJsonValue,
        },
      });
      return NextResponse.json({ workflowRule }, { status: 201 });
    }

    if (body.kind === "WEBHOOK") {
      const schema = z.object({
        name: z.string().min(2),
        eventName: z.string().min(2),
        targetUrl: z.string().url(),
      });
      const input = schema.parse(body);
      const webhook = await prisma.webhookEndpoint.create({
        data: {
          organizationId: session.organizationId,
          name: input.name.trim(),
          eventName: input.eventName.trim(),
          targetUrl: input.targetUrl.trim(),
        },
      });
      return NextResponse.json({ webhook }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported customization kind" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Customization action failed" }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const { kind, id, isActive } = z
      .object({
        kind: z.enum(["WORKFLOW_RULE", "WEBHOOK", "REPORTING_TAG"]),
        id: z.string().min(1),
        isActive: z.boolean(),
      })
      .parse(await req.json());

    if (kind === "WORKFLOW_RULE") {
      await prisma.workflowRule.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    } else if (kind === "WEBHOOK") {
      await prisma.webhookEndpoint.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    } else {
      await prisma.reportingTag.update({ where: { id, organizationId: session.organizationId }, data: { isActive } });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Toggle failed" }, { status: 400 });
  }
}
