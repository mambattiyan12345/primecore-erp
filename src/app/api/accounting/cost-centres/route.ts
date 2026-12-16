import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { getCostCentreSummary } from "@/lib/accounting/cost-centre";
import { recordEditLog } from "@/lib/governance/edit-log";

const createCostCentreSchema = z.object({
  categoryName: z.string().min(2).default("Departments"),
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(120),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const summary = await getCostCentreSummary(session.organizationId);
    return NextResponse.json({ costCentres: summary });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch cost centres" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const input = createCostCentreSchema.parse(body);

    const cc = await prisma.$transaction(async (tx) => {
      const category = await tx.costCentreCategory.upsert({
        where: {
          organizationId_name: {
            organizationId: session.organizationId,
            name: input.categoryName.trim(),
          },
        },
        create: {
          organizationId: session.organizationId,
          name: input.categoryName.trim(),
        },
        update: {},
      });

      const created = await tx.costCentre.create({
        data: {
          organizationId: session.organizationId,
          categoryId: category.id,
          code: input.code.trim(),
          name: input.name.trim(),
        },
      });

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "CostCentre",
          entityId: created.id,
          action: "CREATE",
          nextJson: created,
          reason: `Created cost centre ${created.code}`,
          actorId: session.userId,
        },
        tx
      );

      return created;
    });

    return NextResponse.json({ costCentre: cc }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create cost centre" }, { status: 500 });
  }
}
