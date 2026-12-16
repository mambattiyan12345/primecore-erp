import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

export async function GET() {
  try {
    const session = await requireSession("org:manage");
    const documents = await prisma.documentFile.findMany({
      where: { organizationId: session.organizationId },
      orderBy: { createdAt: "desc" },
      take: 60,
    });
    return NextResponse.json({ documents });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch documents" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const schema = z.object({
      folder: z.string().default("General"),
      fileName: z.string().min(1),
      mimeType: z.string().default("application/octet-stream"),
      sizeBytes: z.coerce.number().int().min(0).max(2_500_000),
      entityType: z.string().nullable().optional(),
      entityId: z.string().nullable().optional(),
      dataUrl: z.string().nullable().optional(),
      externalUrl: z.string().nullable().optional(),
    });
    const input = schema.parse(await req.json());

    const doc = await prisma.documentFile.create({
      data: {
        organizationId: session.organizationId,
        folder: input.folder,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        dataUrl: input.dataUrl ?? null,
        externalUrl: input.externalUrl ?? null,
        uploadedBy: session.email,
      },
    });
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Document upload failed" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    await prisma.documentFile.delete({ where: { id, organizationId: session.organizationId } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to delete document" }, { status: 400 });
  }
}
