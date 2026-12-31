import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  TallyExportBalanceError,
  TallyExportLimitError,
  exportOrganizationTallyXml,
} from "@/lib/exporters/tally-xml-export";

export const maxDuration = 60;

const querySchema = z.object({
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "fromDate must be YYYY-MM-DD")
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "toDate must be YYYY-MM-DD")
    .optional(),
  includeGroups: z.enum(["true", "false"]).optional(),
  includeLedgers: z.enum(["true", "false"]).optional(),
  includeStockItems: z.enum(["true", "false"]).optional(),
  includeCostCentres: z.enum(["true", "false"]).optional(),
  includeVouchers: z.enum(["true", "false"]).optional(),
  preview: z.enum(["true", "false"]).optional(),
});

export async function GET(req: Request) {
  try {
    // Strictly requires audit:read (OWNER, ADMIN, ACCOUNTANT, external CA VIEWER) —
    // prevents STAFF/PRODUCTION/HR_PAYROLL from exporting complete GL + PAYROLL vouchers.
    const session = await requireSession("audit:read");
    const url = new URL(req.url);
    const parsed = querySchema.parse({
      fromDate: url.searchParams.get("fromDate") || undefined,
      toDate: url.searchParams.get("toDate") || undefined,
      includeGroups: url.searchParams.get("includeGroups") || undefined,
      includeLedgers: url.searchParams.get("includeLedgers") || undefined,
      includeStockItems: url.searchParams.get("includeStockItems") || undefined,
      includeCostCentres: url.searchParams.get("includeCostCentres") || undefined,
      includeVouchers: url.searchParams.get("includeVouchers") || undefined,
      preview: url.searchParams.get("preview") || undefined,
    });

    const isPreview = parsed.preview === "true";
    const result = await exportOrganizationTallyXml({
      organizationId: session.organizationId,
      actorId: session.userId,
      fromDate: parsed.fromDate,
      toDate: parsed.toDate,
      includeGroups: parsed.includeGroups !== "false",
      includeLedgers: parsed.includeLedgers !== "false",
      includeStockItems: parsed.includeStockItems !== "false",
      includeCostCentres: parsed.includeCostCentres !== "false",
      includeVouchers: parsed.includeVouchers !== "false",
      preview: isPreview,
    });

    if (isPreview) {
      return NextResponse.json({
        fileName: result.fileName,
        reportName: result.reportName,
        counts: result.counts,
        totals: result.totals,
      });
    }

    return new NextResponse(result.xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.fileName.replace(/"/g, "")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store, max-age=0",
        "X-Tally-Voucher-Count": String(result.counts.vouchers),
        "X-Tally-Total-Debit": result.totals.totalDebit,
        "X-Tally-Total-Credit": result.totals.totalCredit,
      },
    });
  } catch (error) {
    if (error instanceof TallyExportBalanceError) {
      return NextResponse.json(
        {
          error: error.message,
          voucherNumber: error.voucherNumber,
          totalDebit: error.totalDebit,
          totalCredit: error.totalCredit,
        },
        { status: 422 }
      );
    }
    if (error instanceof TallyExportLimitError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return handleApiError(error, "Failed to export TallyPrime XML", 500);
  }
}
