import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  assertActiveOrganizationForMutation,
  AuthError,
  requireSession,
  setSessionCookie,
} from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { recordEditLog } from "@/lib/governance/edit-log";

const patchContextSchema = z.object({
  preferredUxMode: z.enum(["MODERN", "POWER"]).optional(),
  activeTaxRegime: z
    .enum(["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"])
    .optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    const [org, user, periods] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
      }),
      prisma.user.findUniqueOrThrow({
        where: { id: session.userId },
        select: { id: true, email: true, fullName: true, role: true, preferredUxMode: true },
      }),
      prisma.accountingPeriod.findMany({
        where: { fiscalYear: { organizationId: session.organizationId } },
        orderBy: { startDate: "asc" },
        take: 24,
      }),
    ]);

    return NextResponse.json({ organization: org, user, periods });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load context" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession();
    const body = await req.json();
    const input = patchContextSchema.parse(body);

    let nextUxMode = session.preferredUxMode;

    if (input.preferredUxMode) {
      await prisma.user.update({
        where: { id: session.userId },
        data: { preferredUxMode: input.preferredUxMode },
      });
      nextUxMode = input.preferredUxMode;
      await setSessionCookie({ ...session, preferredUxMode: nextUxMode });
    }

    if (input.activeTaxRegime) {
      if (!hasPermission(session.role, "org:manage")) {
        throw new AuthError("Forbidden: missing permission 'org:manage'", 403);
      }
      assertActiveOrganizationForMutation(session.organizationStatus, "Tax regime changes");
      const prev = await prisma.organization.findUnique({
        where: { id: session.organizationId },
        select: { activeTaxRegime: true },
      });
      await prisma.organization.update({
        where: { id: session.organizationId },
        data: { activeTaxRegime: input.activeTaxRegime },
      });
      await recordEditLog({
        organizationId: session.organizationId,
        entityType: "Organization",
        entityId: session.organizationId,
        action: "UPDATE",
        previousJson: prev,
        nextJson: { activeTaxRegime: input.activeTaxRegime },
        reason: `Switched live tax regime to ${input.activeTaxRegime}`,
        actorId: session.userId,
      });
    }

    const updatedOrg = await prisma.organization.findUniqueOrThrow({
      where: { id: session.organizationId },
    });

    return NextResponse.json({
      preferredUxMode: nextUxMode,
      activeTaxRegime: updatedOrg.activeTaxRegime,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to update context" }, { status: 500 });
  }
}
