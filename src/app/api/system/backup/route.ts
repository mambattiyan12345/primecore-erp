import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import {
  exportOrganizationBackup,
  verifyAndRecordRestoreCheck,
} from "@/lib/erp/backup-restore";

export async function GET() {
  try {
    const session = await requireSession("org:manage");
    const jobs = await prisma.backupJob.findMany({
      where: { organizationId: session.organizationId },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    return NextResponse.json({ jobs });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load backup history" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const body = await req.json();

    if (body.kind === "RESTORE_VERIFY" || body.kind === "RESTORE_APPLY") {
      const schema = z.object({
        backupJsonString: z.string().min(10),
        expectedChecksum: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await verifyAndRecordRestoreCheck({
        organizationId: session.organizationId,
        applyRestore: body.kind === "RESTORE_APPLY",
        ...input,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const exported = await exportOrganizationBackup(session.organizationId);
    return NextResponse.json(exported, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Backup/Restore operation failed" },
      { status: 400 }
    );
  }
}
