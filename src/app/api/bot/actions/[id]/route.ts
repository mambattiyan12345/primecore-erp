import { NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireSession, setSessionCookie } from "@/lib/auth/session";
import { decidePendingAction } from "@/lib/bot/agent";
import type { ErpRole } from "@/types/auth";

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

    // If user approved a `switch_company` action, update the active JWT session cookie immediately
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
      });
    }

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to process action" },
      { status: 400 }
    );
  }
}
