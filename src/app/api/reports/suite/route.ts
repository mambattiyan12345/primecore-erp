import { NextResponse } from "next/server";
import { AuthError, requireSession } from "@/lib/auth/session";
import { buildSuiteReport } from "@/lib/erp/reports-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read");
    const { searchParams } = new URL(req.url);
    const report = searchParams.get("report") ?? "statistics";
    const itemId = searchParams.get("itemId") ?? undefined;
    const voucherType = searchParams.get("voucherType") ?? undefined;

    const payload = await buildSuiteReport({
      organizationId: session.organizationId,
      report,
      itemId,
      voucherType,
    });

    return NextResponse.json(payload);
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load report" }, { status: 500 });
  }
}
