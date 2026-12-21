import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";

const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/csv",
  "text/plain",
  "application/json",
  "application/xml",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function validateDocumentMimeType(mimeType: string): string {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(normalized)) {
    throw new Error(
      `Unsupported or unsafe MIME type "${normalized}". Allowed types: PDF, PNG, JPEG, WEBP, CSV, TXT, JSON, XML, Office documents.`
    );
  }
  return normalized;
}

function validateSafeDataUrl(dataUrl: string, declaredMime: string): string {
  if (dataUrl.length > 3_600_000) {
    throw new Error("Uploaded document data URL exceeds maximum safe size.");
  }
  const match = dataUrl.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,[A-Za-z0-9+/=\s]+$/i);
  if (!match) {
    throw new Error("Invalid data URL format; only base64-encoded allowlisted files are permitted.");
  }
  const embeddedMime = validateDocumentMimeType(match[1]);
  if (embeddedMime !== declaredMime) {
    throw new Error("Document MIME type does not match data URL content type.");
  }
  return dataUrl;
}

function validateSafeExternalUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid externalUrl format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// external document URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials inside externalUrl are not permitted.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "169.254.169.254"
  ) {
    throw new Error("Local or metadata hostnames are not permitted in externalUrl.");
  }
  return parsed.toString();
}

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
      folder: z.string().min(1).max(80).default("General"),
      fileName: z.string().min(1).max(200),
      mimeType: z.string().min(1).max(120),
      sizeBytes: z.coerce.number().int().min(0).max(2_500_000),
      entityType: z.string().nullable().optional(),
      entityId: z.string().nullable().optional(),
      dataUrl: z.string().nullable().optional(),
      externalUrl: z.string().nullable().optional(),
    });
    const input = schema.parse(await req.json());

    const safeMime = validateDocumentMimeType(input.mimeType);
    const safeFileName = input.fileName.replace(/[/\\<>:"|?*\x00-\x1f]/g, "_").trim();
    if (!safeFileName) {
      return NextResponse.json({ error: "Invalid fileName" }, { status: 400 });
    }

    const safeDataUrl = input.dataUrl ? validateSafeDataUrl(input.dataUrl, safeMime) : null;
    const safeExternalUrl = input.externalUrl
      ? validateSafeExternalUrl(input.externalUrl)
      : null;

    const doc = await prisma.$transaction(async (tx) => {
      const created = await tx.documentFile.create({
        data: {
          organizationId: session.organizationId,
          folder: input.folder.trim(),
          fileName: safeFileName,
          mimeType: safeMime,
          sizeBytes: input.sizeBytes,
          entityType: input.entityType ?? null,
          entityId: input.entityId ?? null,
          dataUrl: safeDataUrl,
          externalUrl: safeExternalUrl,
          uploadedBy: session.email,
        },
      });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "DocumentFile",
          entityId: created.id,
          action: "CREATE",
          nextJson: {
            folder: created.folder,
            fileName: created.fileName,
            mimeType: created.mimeType,
            sizeBytes: created.sizeBytes,
          },
          reason: `Uploaded document "${created.fileName}"`,
          actorId: session.userId,
        },
        tx
      );
      return created;
    });
    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Document upload failed" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

    const existing = await prisma.documentFile.findFirst({
      where: { id, organizationId: session.organizationId },
      select: { id: true, fileName: true, folder: true, mimeType: true, sizeBytes: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.documentFile.delete({ where: { id: existing.id } });
      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "DocumentFile",
          entityId: existing.id,
          action: "CANCEL",
          previousJson: existing,
          reason: `Deleted document "${existing.fileName}"`,
          actorId: session.userId,
        },
        tx
      );
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to delete document" }, { status: 400 });
  }
}
