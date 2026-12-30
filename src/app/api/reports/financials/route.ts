import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getFinancialStatements } from "@/lib/accounting/financial-reports";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read", { readOnly: true });
    const { searchParams } = new URL(req.url);
    const fromParam = searchParams.get("fromDate");
    const asOfParam = searchParams.get("asOfDate");

    const fromDate = fromParam
      ? /^\d{4}-\d{2}-\d{2}$/.test(fromParam)
        ? new Date(`${fromParam}T00:00:00.000Z`)
        : new Date(fromParam)
      : undefined;
    const asOfDate = asOfParam
      ? /^\d{4}-\d{2}-\d{2}$/.test(asOfParam)
        ? new Date(`${asOfParam}T23:59:59.999Z`)
        : new Date(asOfParam)
      : undefined;

    if (fromDate && Number.isNaN(fromDate.getTime())) {
      return NextResponse.json({ error: "Invalid fromDate parameter" }, { status: 400 });
    }
    if (asOfDate && Number.isNaN(asOfDate.getTime())) {
      return NextResponse.json({ error: "Invalid asOfDate parameter" }, { status: 400 });
    }

    const statements = await getFinancialStatements({
      organizationId: session.organizationId,
      fromDate,
      asOfDate,
    });

    return NextResponse.json(statements);
  } catch (error) {
    return handleApiError(error, "Failed to build financial report", 500);
  }
}
