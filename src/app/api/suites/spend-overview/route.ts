import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { getSpendOverview } from "@/lib/suites/finance-commerce-service";

export async function GET() {
  try {
    const session = await requireSession("accounting:read", { readOnly: true });
    const overview = await getSpendOverview(session.organizationId);
    return NextResponse.json(overview);
  } catch (error) {
    return handleApiError(error, "Failed to load spend control overview", 500);
  }
}
