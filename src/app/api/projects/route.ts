import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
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
    return handleApiError(error, "Failed to fetch projects", 500);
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

      if (input.customerId) {
        const customer = await prisma.party.findFirst({
          where: { id: input.customerId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!customer) {
          throw new TenantOwnershipError("Customer does not belong to the active organization.");
        }
      }
      if (input.costCentreId) {
        const cc = await prisma.costCentre.findFirst({
          where: { id: input.costCentreId, organizationId: session.organizationId },
          select: { id: true },
        });
        if (!cc) {
          throw new TenantOwnershipError("Cost centre does not belong to the active organization.");
        }
      }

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
      const project = await prisma.erpProject.findFirst({
        where: { id: input.projectId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!project) {
        throw new TenantOwnershipError("Project does not belong to the active organization.");
      }

      const entry = await prisma.timesheetEntry.create({
        data: {
          organizationId: session.organizationId,
          projectId: project.id,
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
      const existing = await prisma.timesheetEntry.findFirst({
        where: { id: entryId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!existing) {
        throw new TenantOwnershipError("Timesheet entry does not belong to the active organization.");
      }
      const entry = await prisma.timesheetEntry.update({
        where: { id: existing.id },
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

      const [org, project, ownedAccounts] = await Promise.all([
        prisma.organization.findUniqueOrThrow({
          where: { id: session.organizationId },
          select: { baseCurrencyCode: true },
        }),
        prisma.erpProject.findFirst({
          where: { id: input.projectId, organizationId: session.organizationId },
        }),
        prisma.ledgerAccount.findMany({
          where: {
            id: { in: [input.receivableAccountId, input.revenueAccountId, input.outputTaxAccountId] },
            organizationId: session.organizationId,
          },
          select: { id: true },
        }),
      ]);

      if (!project) {
        throw new TenantOwnershipError("Project does not belong to the active organization.");
      }
      const uniqueInputAccs = new Set([
        input.receivableAccountId,
        input.revenueAccountId,
        input.outputTaxAccountId,
      ]);
      if (ownedAccounts.length !== uniqueInputAccs.size) {
        throw new TenantOwnershipError("One or more ledger accounts do not belong to the active organization.");
      }
      if (!project.customerId) {
        return NextResponse.json({ error: "Link a customer to the project before invoicing" }, { status: 400 });
      }

      // Atomically claim approved unbilled timesheets before posting invoice to prevent double-invoicing races
      const claimed = await prisma.$transaction(async (tx) => {
        const rows = await tx.timesheetEntry.findMany({
          where: {
            organizationId: session.organizationId,
            projectId: project.id,
            isBillable: true,
            status: "APPROVED",
            salesInvoiceId: null,
          },
        });
        if (rows.length === 0) return [];
        const claimRes = await tx.timesheetEntry.updateMany({
          where: {
            id: { in: rows.map((r) => r.id) },
            organizationId: session.organizationId,
            status: "APPROVED",
            salesInvoiceId: null,
          },
          data: { status: "INVOICED" },
        });
        if (claimRes.count !== rows.length) {
          throw new Error("Concurrent invoicing detected on project timesheets. Please retry.");
        }
        return rows;
      });

      if (claimed.length === 0) {
        return NextResponse.json({ error: "No approved unbilled timesheets for this project" }, { status: 400 });
      }

      const claimedIds = claimed.map((t) => t.id);
      const today = new Date().toISOString().slice(0, 10);
      try {
        const invoice = await createAndPostSalesInvoice({
          organizationId: session.organizationId,
          customerId: project.customerId,
          invoiceDate: today,
          dueDate: today,
          currencyCode: org.baseCurrencyCode,
          exchangeRate: "1",
          costCentreId: project.costCentreId,
          receivableAccountId: input.receivableAccountId,
          revenueAccountId: input.revenueAccountId,
          outputTaxAccountId: input.outputTaxAccountId,
          lines: claimed.map((t) => ({
            description: `${project.name} — ${t.taskName} (${t.personName})`,
            hsnSacCode: "998314",
            quantity: t.hours.toString(),
            unitPrice: t.billableRate.toString(),
            taxRatePct: "18",
          })),
          actorId: session.userId,
        });

        await prisma.timesheetEntry.updateMany({
          where: { id: { in: claimedIds }, organizationId: session.organizationId },
          data: { status: "INVOICED", salesInvoiceId: invoice.id },
        });
        return NextResponse.json({ invoice }, { status: 201 });
      } catch (invoiceError) {
        // Compensate: revert claimed timesheets back to APPROVED if invoice posting failed
        await prisma.timesheetEntry.updateMany({
          where: { id: { in: claimedIds }, organizationId: session.organizationId, salesInvoiceId: null },
          data: { status: "APPROVED" },
        });
        throw invoiceError;
      }
    }

    return NextResponse.json({ error: "Unsupported project operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Project operation failed", 400);
  }
}
