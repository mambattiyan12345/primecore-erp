import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";
import { processApprovalDecision } from "@/lib/governance/approval-engine";

const createWorkflowSchema = z.object({
  action: z.literal("CREATE_WORKFLOW"),
  name: z.string().min(2),
  entityType: z.string().default("Voucher"),
  minAmount: z.string().refine((v) => d(v).gte(0)).default("0"),
  steps: z
    .array(
      z.object({
        stepOrder: z.number().int().positive(),
        approverRole: z.enum([
          "OWNER",
          "ADMIN",
          "ACCOUNTANT",
          "HR_PAYROLL",
          "PRODUCTION",
          "WAREHOUSE",
          "CASHIER_POS",
          "STAFF",
          "VIEWER",
        ]),
        description: z.string().optional(),
      })
    )
    .min(1),
});

const decideSchema = z.object({
  action: z.literal("DECIDE"),
  requestId: z.string().min(1),
  decision: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().optional(),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [workflows, requests] = await Promise.all([
      prisma.approvalWorkflow.findMany({
        where: { organizationId: session.organizationId },
        include: { steps: { orderBy: { stepOrder: "asc" } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.approvalRequest.findMany({
        where: { organizationId: session.organizationId },
        include: {
          workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } },
          requestedBy: { select: { fullName: true, email: true } },
          actions: {
            include: { actor: { select: { fullName: true, role: true } } },
            orderBy: { actedAt: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return NextResponse.json({ workflows, requests });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch approvals" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    if (body.action === "CREATE_WORKFLOW") {
      const session = await requireSession("approvals:configure");
      const input = createWorkflowSchema.parse(body);

      const workflow = await prisma.approvalWorkflow.create({
        data: {
          organizationId: session.organizationId,
          name: input.name,
          entityType: input.entityType,
          minAmount: toDbDecimal(input.minAmount),
          steps: {
            create: input.steps,
          },
        },
        include: { steps: true },
      });
      return NextResponse.json({ workflow }, { status: 201 });
    }

    const session = await requireSession("approvals:act");
    const input = decideSchema.parse(body);
    const updated = await processApprovalDecision({
      organizationId: session.organizationId,
      requestId: input.requestId,
      actorId: session.userId,
      actorRole: session.role,
      decision: input.decision,
      comment: input.comment,
    });

    return NextResponse.json({ request: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Approval action failed" },
      { status: 400 }
    );
  }
}
