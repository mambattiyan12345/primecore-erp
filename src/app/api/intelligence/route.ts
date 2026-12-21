import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  generateCashflowForecast,
  runAnomalyScan,
} from "@/lib/erp/anomaly-forecast-engine";
import { parseDocumentWithOptionalAi } from "@/lib/importers/ai-doc-parser";

export async function GET() {
  try {
    const session = await requireSession("reports:read");
    const [alerts, forecasts] = await Promise.all([
      prisma.anomalyAlert.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { detectedAt: "desc" },
        take: 40,
      }),
      prisma.cashflowForecast.findMany({
        where: { organizationId: session.organizationId },
        include: { lines: true },
        orderBy: { generatedAt: "desc" },
        take: 10,
      }),
    ]);

    return NextResponse.json({ alerts, forecasts });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load intelligence data" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();

    if (body.kind === "ANOMALY_SCAN") {
      const alerts = await runAnomalyScan(session.organizationId);
      return NextResponse.json({ alerts }, { status: 201 });
    }

    if (body.kind === "FORECAST") {
      const horizonDays = Number(body.horizonDays ?? 90);
      const forecast = await generateCashflowForecast(session.organizationId, horizonDays);
      return NextResponse.json({ forecast }, { status: 201 });
    }

    if (body.kind === "DOC_PARSE") {
      const schema = z.object({ rawText: z.string().min(5) });
      const { rawText } = schema.parse(body);
      const parsed = await parseDocumentWithOptionalAi(rawText);
      return NextResponse.json({ parsed });
    }

    return NextResponse.json({ error: "Unsupported intelligence action" }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Intelligence operation failed" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const { alertId, isResolved } = z
      .object({ alertId: z.string().min(1), isResolved: z.boolean().default(true) })
      .parse(await req.json());

    const existing = await prisma.anomalyAlert.findFirst({
      where: { id: alertId, organizationId: session.organizationId },
    });
    if (!existing) {
      return NextResponse.json({ error: "Anomaly alert not found" }, { status: 404 });
    }

    const alert = await prisma.$transaction(async (tx) => {
      const updated = await tx.anomalyAlert.update({
        where: { id: existing.id },
        data: { isResolved },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "AnomalyAlert",
          entityId: updated.id,
          action: "UPDATE",
          previousJson: { isResolved: existing.isResolved, severity: existing.severity },
          nextJson: { isResolved: updated.isResolved, severity: updated.severity },
          reason: isResolved
            ? `Resolved anomaly alert (${existing.ruleCode})`
            : `Reopened anomaly alert (${existing.ruleCode})`,
          actorId: session.userId,
        },
        tx
      );
      return updated;
    });
    return NextResponse.json({ alert });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update anomaly status" }, { status: 400 });
  }
}
