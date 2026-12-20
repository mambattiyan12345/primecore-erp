import { NextResponse } from "next/server";
import { AuthError, requireSession } from "@/lib/auth/session";
import { getFinancialStatements } from "@/lib/accounting/financial-reports";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
    const { searchParams } = new URL(req.url);
    const asOfParam = searchParams.get("asOfDate");
    const asOfDate = asOfParam ? new Date(asOfParam) : undefined;

    const statements = await getFinancialStatements({
      organizationId: session.organizationId,
      asOfDate,
    });

    return NextResponse.json(statements);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to build financial report" }, { status: 500 });
  }
}
