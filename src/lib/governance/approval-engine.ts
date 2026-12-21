import type { ApprovalStatus, Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { d, toDbDecimal } from "@/lib/decimal";
import { recordEditLog } from "@/lib/governance/edit-log";
import { assertNotLocked } from "@/lib/governance/record-lock";

/**
 * Checks whether an entity requires multi-step approval based on active ApprovalWorkflow rules.
 * If required, creates an ApprovalRequest at step 1 and returns it; otherwise returns null.
 */
export async function evaluateAndTriggerApproval(
  params: {
    organizationId: string;
    entityType: string;
    entityId: string;
    amount: string | number;
    requestedById: string;
  },
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;

  const workflows = await client.approvalWorkflow.findMany({
    where: {
      organizationId: params.organizationId,
      entityType: params.entityType,
      isActive: true,
    },
    include: {
      steps: { orderBy: { stepOrder: "asc" } },
    },
    orderBy: { minAmount: "desc" },
  });

  const amountDec = d(params.amount);
  const matching = workflows.find(
    (wf) => amountDec.gte(d(wf.minAmount.toString())) && wf.steps.length > 0
  );

  if (!matching) {
    return null;
  }

  const request = await client.approvalRequest.create({
    data: {
      organizationId: params.organizationId,
      workflowId: matching.id,
      entityType: params.entityType,
      entityId: params.entityId,
      amount: toDbDecimal(amountDec),
      status: "PENDING",
      currentStep: 1,
      requestedById: params.requestedById,
    },
    include: {
      workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } },
    },
  });

  await recordEditLog(
    {
      organizationId: params.organizationId,
      entityType: params.entityType,
      entityId: params.entityId,
      action: "CREATE",
      nextJson: { approvalRequestId: request.id, workflow: matching.name },
      reason: `Triggered multi-step approval workflow: ${matching.name}`,
      actorId: params.requestedById,
    },
    client
  );

  return request;
}

export async function processApprovalDecision(params: {
  organizationId: string;
  requestId: string;
  actorId: string;
  actorRole: Role;
  decision: "APPROVED" | "REJECTED";
  comment?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.approvalRequest.findFirst({
      where: { id: params.requestId, organizationId: params.organizationId },
      include: {
        workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } },
      },
    });

    if (!request) {
      throw new Error("Approval request not found");
    }
    if (request.status !== "PENDING") {
      throw new Error(`Approval request is already ${request.status}`);
    }

    // Maker-Checker Segregation of Duties (SoD): requester cannot approve their own request
    if (request.requestedById === params.actorId) {
      throw new Error(
        "Segregation of Duties violation: the user who submitted this request cannot approve or decide it."
      );
    }

    const step = request.workflow.steps.find(
      (s) => s.stepOrder === request.currentStep
    );
    if (!step) {
      throw new Error("Workflow step configuration missing");
    }

    if (
      params.actorRole !== "OWNER" &&
      params.actorRole !== "ADMIN" &&
      params.actorRole !== step.approverRole
    ) {
      throw new Error(
        `Role ${params.actorRole} cannot act on step ${step.stepOrder} (requires ${step.approverRole})`
      );
    }

    await tx.approvalAction.create({
      data: {
        requestId: request.id,
        stepOrder: step.stepOrder,
        actorId: params.actorId,
        decision: params.decision,
        comment: params.comment ?? null,
      },
    });

    const totalSteps = request.workflow.steps.length;
    let nextStatus: ApprovalStatus = "PENDING";
    let nextStep = request.currentStep;

    if (params.decision === "REJECTED") {
      nextStatus = "REJECTED";
    } else if (request.currentStep >= totalSteps) {
      nextStatus = "APPROVED";
    } else {
      nextStep = request.currentStep + 1;
    }

    const updated = await tx.approvalRequest.update({
      where: { id: request.id },
      data: {
        status: nextStatus,
        currentStep: nextStep,
      },
      include: {
        actions: true,
        workflow: { include: { steps: { orderBy: { stepOrder: "asc" } } } },
      },
    });

    // If Voucher approval finishes, enforce tenant ownership & re-check period/module/doc locks before posting
    if (request.entityType === "Voucher") {
      const voucher = await tx.voucher.findFirst({
        where: { id: request.entityId, organizationId: params.organizationId },
      });
      if (!voucher) {
        throw new Error("Referenced voucher not found in organization");
      }

      if (nextStatus === "APPROVED") {
        if (voucher.status === "CANCELLED") {
          throw new Error("Cannot post a cancelled voucher via approval");
        }
        await assertNotLocked(
          {
            organizationId: params.organizationId,
            postingDate: voucher.postingDate,
            entityType: "Voucher",
            entityId: voucher.id,
            moduleKey: "ACCOUNTING",
          },
          tx
        );
        await tx.voucher.update({
          where: { id: voucher.id },
          data: {
            status: "POSTED",
            postedById: params.actorId,
            postedAt: new Date(),
          },
        });
      } else if (nextStatus === "REJECTED") {
        await tx.voucher.update({
          where: { id: voucher.id },
          data: { status: "DRAFT" },
        });
      }
    }

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: request.entityType,
        entityId: request.entityId,
        action: params.decision === "APPROVED" ? "APPROVE" : "REJECT",
        previousJson: { status: request.status, currentStep: request.currentStep },
        nextJson: { status: nextStatus, currentStep: nextStep },
        reason: params.comment ?? `Approval ${params.decision} at step ${step.stepOrder}`,
        actorId: params.actorId,
      },
      tx
    );

    return updated;
  });
}
