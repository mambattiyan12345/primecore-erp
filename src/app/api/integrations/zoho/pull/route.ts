import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { ZohoOAuthError } from "@/lib/integrations/zoho-oauth";
import {
  ALL_ZOHO_SYNC_ENTITIES,
  pullAndImportZohoBooks,
  type ZohoSyncEntityKind,
} from "@/lib/integrations/zoho-books-client";

export const maxDuration = 60;

const pullSchema = z.object({
  entities: z
    .array(
      z.enum(["chartofaccounts", "contacts", "items", "invoices", "bills", "journals"])
    )
    .min(1)
    .default(ALL_ZOHO_SYNC_ENTITIES),
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "fromDate must be YYYY-MM-DD")
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "toDate must be YYYY-MM-DD")
    .optional(),
  dryRun: z.boolean().default(true),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:post");
    const body = await req.json();
    const input = pullSchema.parse(body);

    const result = await pullAndImportZohoBooks({
      organizationId: session.organizationId,
      actorId: session.userId,
      entities: input.entities as ZohoSyncEntityKind[],
      fromDate: input.fromDate,
      toDate: input.toDate,
      dryRun: input.dryRun,
    });

    return NextResponse.json(result, { status: input.dryRun ? 200 : 201 });
  } catch (error) {
    if (error instanceof ZohoOAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to pull data from Zoho Books", 500);
  }
}
