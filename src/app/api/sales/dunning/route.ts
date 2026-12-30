import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  getOrganizationDunningQueue,
  sendPaymentReminder,
} from "@/lib/erp/dunning-engine";

const sendReminderSchema = z.object({
  action: z.literal("SEND_REMINDER").default("SEND_REMINDER"),
  invoiceId: z.string().min(1),
  customNote: z.string().max(500).optional(),
});

const createRuleSchema = z.object({
  action: z.literal("CREATE_RULE"),
  name: z.string().min(2).max(120),
  daysAfterDue: z.coerce.number().int().min(1).max(365),
  actionType: z.enum(["EMAIL_REMINDER", "FINAL_NOTICE", "ESCALATE"]).default("EMAIL_REMINDER"),
  retryPayment: z.boolean().default(false),
});

export async function GET() {
  try {
    const session = await requireSession("sales:read", { readOnly: true });
    const queue = await getOrganizationDunningQueue(session.organizationId);
    return NextResponse.json(queue);
  } catch (error) {
    return handleApiError(error, "Failed to load overdue payment reminder queue", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("sales:write");
    const body = (await req.json()) as Record<string, unknown>;

    if (body.action === "CREATE_RULE") {
      const input = createRuleSchema.parse(body);
      const rule = await prisma.$transaction(async (tx) => {
        const created = await tx.dunningRule.create({
          data: {
            organizationId: session.organizationId,
            name: input.name,
            daysAfterDue: input.daysAfterDue,
            actionType: input.actionType,
            retryPayment: input.retryPayment,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "DunningRule",
            entityId: created.id,
            action: "CREATE",
            nextJson: created,
            reason: `Created payment reminder rule "${created.name}" (${created.daysAfterDue}d)`,
            actorId: session.userId,
          },
          tx
        );
        return created;
      });
      return NextResponse.json({ rule }, { status: 201 });
    }

    const input = sendReminderSchema.parse(body);
    const reminder = await sendPaymentReminder({
      organizationId: session.organizationId,
      invoiceId: input.invoiceId,
      actorId: session.userId,
      customNote: input.customNote,
    });
    return NextResponse.json({ reminder }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Failed to process payment reminder", 400);
  }
}
