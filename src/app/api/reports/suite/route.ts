import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { buildSuiteReport } from "@/lib/erp/reports-suite-service";

export async function GET(req: Request) {
  try {
    const session = await requireSession("reports:read", { readOnly: true });
    const { searchParams } = new URL(req.url);
    const report = searchParams.get("report") ?? "statistics";
    const itemId = searchParams.get("itemId") ?? undefined;
    const voucherType = searchParams.get("voucherType") ?? undefined;
    const basisMode = searchParams.get("basisMode") === "ALL" ? "ALL" : "POSTED_ONLY";

    const payload = await buildSuiteReport({
      organizationId: session.organizationId,
      report,
      itemId,
      voucherType,
      basisMode,
    });

    return NextResponse.json({ ...payload, basisMode });
  } catch (error) {
    return handleApiError(error, "Failed to load report", 500);
  }
}
