import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { assertActiveOrganizationForMutation, requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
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
    return handleApiError(error, "Failed to load backup history", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    const body = await req.json();

    if (body.kind === "RESTORE_VERIFY" || body.kind === "RESTORE_APPLY") {
      if (body.kind === "RESTORE_APPLY") {
        assertActiveOrganizationForMutation(session.organizationStatus, "Backup restore writes");
      }
      const schema = z.object({
        backupJsonString: z.string().min(10),
        expectedChecksum: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await verifyAndRecordRestoreCheck({
        organizationId: session.organizationId,
        applyRestore: body.kind === "RESTORE_APPLY",
        actorId: session.userId,
        ...input,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const exported = await exportOrganizationBackup(session.organizationId);
    return NextResponse.json(exported, { status: 201 });
  } catch (error) {
    return handleApiError(error, "Backup/Restore operation failed", 400);
  }
}
