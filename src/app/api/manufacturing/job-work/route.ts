import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d } from "@/lib/decimal";
import {
  billCustomerJobWorkIn,
  createAndIssueJobWork,
  receiveJobWorkOutput,
} from "@/lib/erp/job-work-service";

export async function GET() {
  try {
    const session = await requireSession("manufacturing:operate", { readOnly: true });
    const orders = await prisma.jobWorkOrder.findMany({
      where: { organizationId: session.organizationId },
      include: {
        subcontractor: true,
        outputItem: true,
        godown: true,
        challans: true,
        lines: { include: { item: true } },
        voucher: { select: { voucherNumber: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ orders });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load job work orders" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("manufacturing:operate");
    const body = await req.json();

    if (body.kind === "ISSUE") {
      const schema = z.object({
        subcontractorId: z.string().min(1),
        outputItemId: z.string().min(1),
        godownId: z.string().min(1),
        expectedQty: z.string().refine((v) => d(v).gt(0)),
        conversionFee: z.string().refine((v) => d(v).gte(0)),
        issueDate: z.string().min(1),
        materials: z
          .array(z.object({ itemId: z.string().min(1), issuedQty: z.string().refine((v) => d(v).gt(0)) }))
          .min(1),
      });
      const input = schema.parse(body);
      const order = await createAndIssueJobWork({
        organizationId: session.organizationId,
        ...input,
      });
      return NextResponse.json({ order }, { status: 201 });
    }

    if (body.kind === "RECEIVE") {
      const schema = z.object({
        jobWorkOrderId: z.string().min(1),
        receivedQty: z.string().refine((v) => d(v).gt(0)),
        receiptDate: z.string().min(1),
        inventoryAccountId: z.string().min(1),
        payableAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const order = await receiveJobWorkOutput({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ order });
    }

    if (body.kind === "JOB_WORK_IN") {
      const schema = z.object({
        customerId: z.string().min(1),
        serviceDescription: z.string().min(2),
        conversionFee: z.string().refine((v) => d(v).gt(0)),
        billingDate: z.string().min(1),
        receivableAccountId: z.string().min(1),
        serviceRevenueAccountId: z.string().min(1),
      });
      const input = schema.parse(body);
      const result = await billCustomerJobWorkIn({
        organizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.kind === "PRECLOSE") {
      const schema = z.object({ jobWorkOrderId: z.string().min(1) });
      const { jobWorkOrderId } = schema.parse(body);
      const order = await prisma.jobWorkOrder.update({
        where: { id: jobWorkOrderId, organizationId: session.organizationId },
        data: { status: "COMPLETED" },
      });
      return NextResponse.json({ order });
    }

    return NextResponse.json({ error: "Unsupported Job Work operation" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Job Work operation failed" },
      { status: 400 }
    );
  }
}
