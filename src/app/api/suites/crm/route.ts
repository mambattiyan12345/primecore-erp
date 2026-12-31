import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError, TenantOwnershipError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  computeWeightedDealForecast,
  convertCrmDealToDocument,
  convertCrmLeadToParty,
  createCrmActivity,
  createCrmDeal,
  createCrmLead,
  createCrmPipeline,
  CRM_ACTIVITY_TYPES,
  CRM_LEAD_STATUSES,
  ensureDefaultCrmPipelines,
  updateCrmDeal,
  updateCrmLead,
} from "@/lib/suites/sales-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("crm:read", { readOnly: true });
    const url = new URL(req.url);
    const teamType = url.searchParams.get("teamType");

    const pipelines = await ensureDefaultCrmPipelines(session.organizationId);
    const [leads, deals, activities, parties] = await Promise.all([
      prisma.crmLead.findMany({
        where: { organizationId: session.organizationId },
        include: {
          convertedParty: { select: { id: true, code: true, name: true } },
          _count: { select: { deals: true, activities: true } },
        },
        orderBy: [{ score: "desc" }, { createdAt: "desc" }],
        take: 150,
      }),
      prisma.crmDeal.findMany({
        where: {
          organizationId: session.organizationId,
          ...(teamType ? { pipeline: { teamType } } : {}),
        },
        include: {
          pipeline: { select: { id: true, name: true, teamType: true, stagesJson: true } },
          party: { select: { id: true, code: true, name: true } },
          lead: { select: { id: true, leadNumber: true, name: true } },
          salesQuote: { select: { id: true, quoteNumber: true, grandTotal: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true, grandTotal: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: 200,
      }),
      prisma.crmActivity.findMany({
        where: { organizationId: session.organizationId },
        include: {
          lead: { select: { id: true, leadNumber: true, name: true } },
          deal: { select: { id: true, dealNumber: true, title: true } },
          party: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.party.findMany({
        where: {
          organizationId: session.organizationId,
          partyType: { in: ["CUSTOMER", "BOTH"] },
          isActive: true,
        },
        select: { id: true, code: true, name: true, email: true, phone: true },
        orderBy: { name: "asc" },
        take: 150,
      }),
    ]);

    const forecast = computeWeightedDealForecast(deals);

    return NextResponse.json({
      pipelines,
      leads,
      deals,
      activities,
      parties,
      forecast,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load CRM & Bigin workspace", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "PIPELINE") {
      const input = z
        .object({
          name: z.string().min(2),
          teamType: z.enum(["SALES", "ONBOARDING", "RENEWALS", "SUPPORT"]).default("SALES"),
          stages: z.array(z.string().min(1)).min(2),
          isDefault: z.boolean().optional(),
        })
        .parse(body);
      const pipeline = await createCrmPipeline({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ pipeline }, { status: 201 });
    }

    if (body.kind === "LEAD") {
      const input = z
        .object({
          name: z.string().min(2),
          companyName: z.string().nullable().optional(),
          email: z.string().email().or(z.literal("")).nullable().optional(),
          phone: z.string().nullable().optional(),
          source: z.string().default("DIRECT"),
          status: z.enum(CRM_LEAD_STATUSES).default("NEW"),
          estimatedValue: z.string().default("0"),
          currencyCode: z.string().optional(),
          ownerName: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(body);
      const lead = await createCrmLead({
        organizationId: session.organizationId,
        ...input,
        email: input.email || null,
        actorId: session.userId,
      });
      return NextResponse.json({ lead }, { status: 201 });
    }

    if (body.kind === "CONVERT_LEAD") {
      const input = z
        .object({
          leadId: z.string().min(1),
          existingPartyId: z.string().nullable().optional(),
          createDeal: z.boolean().default(true),
          pipelineId: z.string().nullable().optional(),
          dealTitle: z.string().nullable().optional(),
          dealAmount: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await convertCrmLeadToParty({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "DEAL") {
      const input = z
        .object({
          pipelineId: z.string().min(1),
          title: z.string().min(2),
          stage: z.string().optional(),
          amount: z.string().default("0"),
          currencyCode: z.string().optional(),
          probabilityPct: z.string().default("25"),
          expectedCloseDate: z.string().nullable().optional(),
          ownerName: z.string().nullable().optional(),
          partyId: z.string().nullable().optional(),
          leadId: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(body);
      const deal = await createCrmDeal({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ deal }, { status: 201 });
    }

    if (body.kind === "CONVERT_DEAL") {
      const input = z
        .object({
          dealId: z.string().min(1),
          targetType: z.enum(["QUOTE", "INVOICE"]),
          taxRatePct: z.string().default("18"),
          hsnSacCode: z.string().nullable().optional(),
          customerId: z.string().nullable().optional(),
          exchangeRate: z.string().nullable().optional(),
        })
        .parse(body);
      const result = await convertCrmDealToDocument({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "ACTIVITY") {
      const input = z
        .object({
          activityType: z.enum(CRM_ACTIVITY_TYPES),
          subject: z.string().min(2),
          notes: z.string().nullable().optional(),
          status: z.enum(["OPEN", "COMPLETED", "CANCELLED"]).default("OPEN"),
          dueAt: z.string().nullable().optional(),
          leadId: z.string().nullable().optional(),
          dealId: z.string().nullable().optional(),
          partyId: z.string().nullable().optional(),
          metadataJson: z.record(z.string(), z.unknown()).nullable().optional(),
        })
        .parse(body);
      const activity = await createCrmActivity({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ activity }, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported CRM action" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "CRM operation failed", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const body = await req.json();

    if (body.kind === "LEAD") {
      const input = z
        .object({
          leadId: z.string().min(1),
          name: z.string().min(2).optional(),
          companyName: z.string().nullable().optional(),
          email: z.string().email().or(z.literal("")).nullable().optional(),
          phone: z.string().nullable().optional(),
          source: z.string().optional(),
          status: z.enum(CRM_LEAD_STATUSES).optional(),
          estimatedValue: z.string().optional(),
          ownerName: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(body);
      const lead = await updateCrmLead({
        organizationId: session.organizationId,
        ...input,
        email: input.email === "" ? null : input.email,
        actorId: session.userId,
      });
      return NextResponse.json({ lead });
    }

    if (body.kind === "DEAL") {
      const input = z
        .object({
          dealId: z.string().min(1),
          pipelineId: z.string().optional(),
          title: z.string().min(2).optional(),
          stage: z.string().optional(),
          amount: z.string().optional(),
          probabilityPct: z.string().optional(),
          expectedCloseDate: z.string().nullable().optional(),
          status: z.enum(["OPEN", "WON", "LOST"]).optional(),
          ownerName: z.string().nullable().optional(),
          partyId: z.string().nullable().optional(),
          notes: z.string().nullable().optional(),
        })
        .parse(body);
      const deal = await updateCrmDeal({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ deal });
    }

    if (body.kind === "ACTIVITY") {
      const input = z
        .object({
          activityId: z.string().min(1),
          status: z.enum(["OPEN", "COMPLETED", "CANCELLED"]),
          notes: z.string().nullable().optional(),
        })
        .parse(body);
      const existing = await prisma.crmActivity.findFirst({
        where: { id: input.activityId, organizationId: session.organizationId },
        select: { id: true, status: true, subject: true },
      });
      if (!existing) {
        throw new TenantOwnershipError("Activity does not belong to the active organization.");
      }
      const activity = await prisma.$transaction(async (tx) => {
        const updated = await tx.crmActivity.update({
          where: { id: existing.id },
          data: {
            status: input.status,
            completedAt: input.status === "COMPLETED" ? new Date() : null,
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "CrmActivity",
            entityId: existing.id,
            action: "UPDATE",
            previousJson: { status: existing.status },
            nextJson: { status: updated.status },
            reason: `Updated CRM activity "${existing.subject}" -> ${updated.status}`,
            actorId: session.userId,
          },
          tx
        );
        return updated;
      });
      return NextResponse.json({ activity });
    }

    return NextResponse.json({ error: "Unsupported CRM update kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "CRM update failed", 400);
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("crm:write");
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id");
    if (!kind || !id) {
      return NextResponse.json({ error: "kind and id query parameters are required." }, { status: 400 });
    }

    if (kind === "LEAD") {
      const lead = await prisma.crmLead.findFirst({
        where: { id, organizationId: session.organizationId },
        select: { id: true, leadNumber: true, name: true, convertedPartyId: true },
      });
      if (!lead) throw new TenantOwnershipError("CRM lead does not belong to this organization.");
      if (lead.convertedPartyId) {
        return NextResponse.json(
          { error: "Converted leads cannot be deleted to preserve customer lineage." },
          { status: 409 }
        );
      }
      await prisma.$transaction(async (tx) => {
        await tx.crmLead.delete({ where: { id: lead.id } });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "CrmLead",
            entityId: lead.id,
            action: "CANCEL",
            previousJson: lead,
            reason: `Deleted CRM Lead ${lead.leadNumber}`,
            actorId: session.userId,
          },
          tx
        );
      });
      return NextResponse.json({ deleted: true });
    }

    if (kind === "DEAL") {
      const deal = await prisma.crmDeal.findFirst({
        where: { id, organizationId: session.organizationId },
        select: {
          id: true,
          dealNumber: true,
          title: true,
          salesInvoiceId: true,
          salesQuoteId: true,
          salesOrderId: true,
        },
      });
      if (!deal) throw new TenantOwnershipError("CRM deal does not belong to this organization.");
      if (deal.salesInvoiceId || deal.salesQuoteId || deal.salesOrderId) {
        return NextResponse.json(
          { error: "Deals linked to Quotes, Orders, or Invoices cannot be deleted." },
          { status: 409 }
        );
      }
      await prisma.$transaction(async (tx) => {
        await tx.crmDeal.delete({ where: { id: deal.id } });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "CrmDeal",
            entityId: deal.id,
            action: "CANCEL",
            previousJson: deal,
            reason: `Deleted CRM Deal ${deal.dealNumber}`,
            actorId: session.userId,
          },
          tx
        );
      });
      return NextResponse.json({ deleted: true });
    }

    return NextResponse.json({ error: "Unsupported CRM delete kind" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "CRM delete failed", 400);
  }
}
