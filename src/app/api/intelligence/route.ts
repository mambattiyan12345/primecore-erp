import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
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
    const session = await requireSession("accounting:read");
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
    const session = await requireSession("reports:read");
    const { alertId, isResolved } = z
      .object({ alertId: z.string().min(1), isResolved: z.boolean().default(true) })
      .parse(await req.json());
    const alert = await prisma.anomalyAlert.update({
      where: { id: alertId, organizationId: session.organizationId },
      data: { isResolved },
    });
    return NextResponse.json({ alert });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update anomaly status" }, { status: 400 });
  }
}
