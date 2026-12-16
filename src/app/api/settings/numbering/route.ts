import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

const upsertSeriesSchema = z.object({
  documentType: z.string().min(2),
  prefix: z.string().min(1),
  nextNumber: z.coerce.number().int().positive().default(1),
  padding: z.coerce.number().int().min(2).max(10).default(5),
  fiscalYearId: z.string().nullable().optional(),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const [series, fiscalYears] = await Promise.all([
      prisma.numberingSeries.findMany({
        where: { organizationId: session.organizationId },
        include: { fiscalYear: true },
        orderBy: { documentType: "asc" },
      }),
      prisma.fiscalYear.findMany({
        where: { organizationId: session.organizationId },
        orderBy: { startDate: "desc" },
      }),
    ]);
    return NextResponse.json({ series, fiscalYears });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load numbering series" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("locks:manage");
    const body = await req.json();
    const input = upsertSeriesSchema.parse(body);

    const record = await prisma.numberingSeries.upsert({
      where: {
        organizationId_documentType_prefix: {
          organizationId: session.organizationId,
          documentType: input.documentType.toUpperCase(),
          prefix: input.prefix.toUpperCase(),
        },
      },
      create: {
        organizationId: session.organizationId,
        documentType: input.documentType.toUpperCase(),
        prefix: input.prefix.toUpperCase(),
        nextNumber: input.nextNumber,
        padding: input.padding,
        fiscalYearId: input.fiscalYearId ?? null,
      },
      update: {
        nextNumber: input.nextNumber,
        padding: input.padding,
        fiscalYearId: input.fiscalYearId ?? null,
      },
    });
    return NextResponse.json({ series: record }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to save numbering series" }, { status: 400 });
  }
}
