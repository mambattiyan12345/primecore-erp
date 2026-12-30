import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession, setSessionCookie } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { decidePendingAction } from "@/lib/bot/agent";
import type { CompanyLifecycleStatus, ErpRole } from "@/types/auth";

const decisionSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await req.json();
    const input = decisionSchema.parse(body);

    const result = await decidePendingAction({
      pendingActionId: id,
      decision: input.decision,
      session,
    });

    // If user approved a company lifecycle action (switch, shut, reopen, or delete),
    // update the active JWT session cookie immediately.
    if (
      result.status === "APPROVED" &&
      result.data &&
      result.data.requiresSessionRefresh === true &&
      typeof result.data.switchedOrganizationId === "string"
    ) {
      await setSessionCookie({
        ...session,
        organizationId: result.data.switchedOrganizationId,
        role: (result.data.switchedRole as ErpRole) ?? session.role,
        organizationStatus:
          (result.data.switchedOrganizationStatus as CompanyLifecycleStatus) ?? "ACTIVE",
      });
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error, "Failed to process action", 400);
  }
}
