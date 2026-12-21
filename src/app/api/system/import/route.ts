import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  dryRunOrImportTally,
  rollbackImportJob,
} from "@/lib/importers/tally-xml-json";
import { importZohoCsvParties } from "@/lib/importers/zoho-csv";

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const jobs = await prisma.importJob.findMany({
      where: { organizationId: session.organizationId },
      include: { errors: true },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    return NextResponse.json({ jobs });
  } catch (error) {
    return handleApiError(error, "Failed to load import jobs", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:post");
    const body = await req.json();

    if (body.kind === "ROLLBACK") {
      const { importJobId } = z.object({ importJobId: z.string().min(1) }).parse(body);
      const job = await rollbackImportJob(session.organizationId, importJobId, session.userId);
      return NextResponse.json({ job });
    }

    const schema = z.object({
      sourceType: z.enum(["TALLY_XML", "TALLY_JSON", "ZOHO_CSV"]),
      fileName: z.string().min(1),
      rawContent: z.string().min(5),
      dryRun: z.boolean().default(false),
    });
    const input = schema.parse(body);

    if (input.sourceType === "ZOHO_CSV") {
      const result = await importZohoCsvParties({
        organizationId: session.organizationId,
        fileName: input.fileName,
        csvText: input.rawContent,
        dryRun: input.dryRun,
      });
      return NextResponse.json(result, { status: input.dryRun ? 200 : 201 });
    }

    const result = await dryRunOrImportTally({
      organizationId: session.organizationId,
      fileName: input.fileName,
      rawContent: input.rawContent,
      sourceType: input.sourceType,
      dryRun: input.dryRun,
      actorId: session.userId,
    });
    return NextResponse.json(result, { status: input.dryRun ? 200 : 201 });
  } catch (error) {
    return handleApiError(error, "Migration import failed", 400);
  }
}
