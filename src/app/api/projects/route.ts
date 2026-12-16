import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { createAndPostSalesInvoice } from "@/lib/erp/o2c-service";

export async function GET() {
  try {
    const session = await requireSession("sales:read");
    const [projects, timesheets] = await Promise.all([
      prisma.erpProject.findMany({
        where: { organizationId: session.organizationId },
        include: { tasks: true, _count: { select: { timesheets: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.timesheetEntry.findMany({
        where: { organizationId: session.organizationId },
        include: { project: true },
        orderBy: { workDate: "desc" },
        take: 60,
      }),
    ]);
    return NextResponse.json({ projects, timesheets });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch projects" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = await req.json();

    if (body.kind === "PROJECT") {
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        customerId: z.string().nullable().optional(),
        costCentreId: z.string().nullable().optional(),
        budgetAmount: z.string().default("100000"),
        hourlyRate: z.string().default("2000"),
        defaultTaskName: z.string().default("Implementation Consulting"),
      });
      const input = schema.parse(body);
      const project = await prisma.erpProject.create({
        data: {
          organizationId: session.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          customerId: input.customerId ?? null,
          costCentreId: input.costCentreId ?? null,
          budgetAmount: toDbDecimal(input.budgetAmount),
          hourlyRate: toDbDecimal(input.hourlyRate),
          tasks: { create: [{ name: input.defaultTaskName, isBillable: true }] },
        },
        include: { tasks: true },
      });
      return NextResponse.json({ project }, { status: 201 });
    }

    if (body.kind === "TIMESHEET") {
      const schema = z.object({
        projectId: z.string().min(1),
        personName: z.string().min(1),
        taskName: z.string().min(1),
        workDate: z.string().min(1),
        hours: z.string().refine((v) => d(v).gt(0)),
        billableRate: z.string().refine((v) => d(v).gte(0)),
        isBillable: z.boolean().default(true),
      });
      const input = schema.parse(body);
      const entry = await prisma.timesheetEntry.create({
        data: {
          organizationId: session.organizationId,
          projectId: input.projectId,
          personName: input.personName,
          taskName: input.taskName,
          workDate: new Date(input.workDate),
          hours: toDbDecimal(input.hours, 2),
          billableRate: toDbDecimal(input.billableRate),
          isBillable: input.isBillable,
        },
      });
      return NextResponse.json({ entry }, { status: 201 });
    }

    if (body.kind === "APPROVE_TIMESHEET") {
      const schema = z.object({ entryId: z.string().min(1) });
      const { entryId } = schema.parse(body);
      const entry = await prisma.timesheetEntry.update({
        where: { id: entryId, organizationId: session.organizationId },
        data: { status: "APPROVED" },
      });
      return NextResponse.json({ entry });
    }

    if (body.kind === "INVOICE_TIMESHEETS") {
      const schema = z.object({
        projectId: z.string().min(1),
        receivableAccountId: z.string().min(1),
        revenueAccountId: z.string().min(1),
        outputTaxAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const project = await prisma.erpProject.findFirstOrThrow({
        where: { id: input.projectId, organizationId: session.organizationId },
      });
      if (!project.customerId) {
        return NextResponse.json({ error: "Link a customer to the project before invoicing" }, { status: 400 });
      }
      const approved = await prisma.timesheetEntry.findMany({
        where: {
          organizationId: session.organizationId,
          projectId: project.id,
          isBillable: true,
          status: "APPROVED",
          salesInvoiceId: null,
        },
      });
      if (approved.length === 0) {
        return NextResponse.json({ error: "No approved unbilled timesheets for this project" }, { status: 400 });
      }
      const today = new Date().toISOString().slice(0, 10);
      const invoice = await createAndPostSalesInvoice({
        organizationId: session.organizationId,
        customerId: project.customerId,
        invoiceDate: today,
        dueDate: today,
        currencyCode: "INR",
        exchangeRate: "1",
        costCentreId: project.costCentreId,
        receivableAccountId: input.receivableAccountId,
        revenueAccountId: input.revenueAccountId,
        outputTaxAccountId: input.outputTaxAccountId,
        lines: approved.map((t) => ({
          description: `${project.name} — ${t.taskName} (${t.personName})`,
          hsnSacCode: "998314",
          quantity: t.hours.toString(),
          unitPrice: t.billableRate.toString(),
          taxRatePct: "18",
        })),
        actorId: session.userId,
      });
      await prisma.timesheetEntry.updateMany({
        where: { id: { in: approved.map((t) => t.id) } },
        data: { status: "INVOICED", salesInvoiceId: invoice.id },
      });
      return NextResponse.json({ invoice }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported project operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Project operation failed" },
      { status: 400 }
    );
  }
}
