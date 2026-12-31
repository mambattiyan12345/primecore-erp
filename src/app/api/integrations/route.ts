import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  assertActiveOrganizationForMutation,
  requireSession,
} from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { rollbackImportJob } from "@/lib/importers/tally-xml-json";
import { recordEditLog } from "@/lib/governance/edit-log";
import {
  ZOHO_BOOKS_PROVIDER,
  ZOHO_DATA_CENTERS,
  ZohoOAuthError,
  disconnectZohoConnection,
  getZohoOAuthConfig,
} from "@/lib/integrations/zoho-oauth";

const SAFE_ZOHO_ORG_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export async function GET() {
  try {
    const session = await requireSession("audit:read");
    const oauthConfig = getZohoOAuthConfig();

    const [org, connection, syncJobs, linkCounts] = await Promise.all([
      prisma.organization.findUniqueOrThrow({
        where: { id: session.organizationId },
        select: {
          id: true,
          name: true,
          status: true,
          baseCurrencyCode: true,
          activeTaxRegime: true,
        },
      }),
      prisma.integrationConnection.findUnique({
        where: {
          organizationId_provider: {
            organizationId: session.organizationId,
            provider: ZOHO_BOOKS_PROVIDER,
          },
        },
        // Security: NEVER select or return encryptedRefreshToken to clients
        select: {
          id: true,
          provider: true,
          dataCenter: true,
          externalOrgId: true,
          externalOrgName: true,
          scopes: true,
          status: true,
          lastSyncedAt: true,
          lastError: true,
          updatedAt: true,
        },
      }),
      prisma.importJob.findMany({
        where: { organizationId: session.organizationId },
        include: {
          errors: {
            select: { id: true, rowNumber: true, errorMessage: true },
            orderBy: { rowNumber: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.externalRecordLink.groupBy({
        by: ["source"],
        where: { organizationId: session.organizationId },
        _count: { _all: true },
      }),
    ]);

    const linkedRecordsBySource: Record<string, number> = {};
    for (const row of linkCounts) {
      linkedRecordsBySource[row.source] = row._count._all;
    }

    return NextResponse.json({
      organization: org,
      zoho: {
        configured: oauthConfig.configured,
        missingKeys: oauthConfig.missingKeys,
        dataCenters: Object.values(ZOHO_DATA_CENTERS).map((dc) => ({
          code: dc.code,
          label: dc.label,
        })),
        connection,
      },
      linkedRecordsBySource,
      syncJobs,
    });
  } catch (error) {
    return handleApiError(error, "Failed to load integrations status", 500);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const kind = String(body?.kind ?? "");

    if (kind === "ROLLBACK") {
      const session = await requireSession("accounting:post");
      const { importJobId } = z.object({ importJobId: z.string().min(1) }).parse(body);
      try {
        const job = await rollbackImportJob(session.organizationId, importJobId, session.userId);
        return NextResponse.json({ job });
      } catch (err) {
        if (err instanceof Error && /already rolled back|Cannot roll back/i.test(err.message)) {
          return NextResponse.json({ error: err.message }, { status: 409 });
        }
        throw err;
      }
    }

    if (kind === "DISCONNECT_ZOHO") {
      const session = await requireSession("org:manage");
      assertActiveOrganizationForMutation(
        session.organizationStatus,
        "disconnect Zoho Books"
      );
      const connection = await disconnectZohoConnection(session.organizationId, session.userId);
      return NextResponse.json({ connection });
    }

    if (kind === "SELECT_ZOHO_ORG") {
      const session = await requireSession("org:manage");
      assertActiveOrganizationForMutation(
        session.organizationStatus,
        "change the Zoho Books source organization"
      );
      const input = z
        .object({
          externalOrgId: z
            .string()
            .regex(SAFE_ZOHO_ORG_ID_RE, "Invalid Zoho organization ID format"),
          externalOrgName: z.string().min(1).max(200),
        })
        .parse(body);

      const updated = await prisma.$transaction(async (tx) => {
        const conn = await tx.integrationConnection.findUnique({
          where: {
            organizationId_provider: {
              organizationId: session.organizationId,
              provider: ZOHO_BOOKS_PROVIDER,
            },
          },
          select: { id: true, externalOrgId: true },
        });
        if (!conn) {
          throw new ZohoOAuthError("Zoho connection not found for this organization.", 404);
        }
        const saved = await tx.integrationConnection.update({
          where: {
            organizationId_provider: {
              organizationId: session.organizationId,
              provider: ZOHO_BOOKS_PROVIDER,
            },
          },
          data: {
            externalOrgId: input.externalOrgId,
            externalOrgName: input.externalOrgName,
          },
          select: {
            id: true,
            provider: true,
            dataCenter: true,
            externalOrgId: true,
            externalOrgName: true,
            status: true,
            lastSyncedAt: true,
          },
        });
        await recordEditLog(
          {
            organizationId: session.organizationId,
            entityType: "IntegrationConnection",
            entityId: conn.id,
            action: "UPDATE",
            previousJson: { externalOrgId: conn.externalOrgId },
            nextJson: {
              externalOrgId: input.externalOrgId,
              externalOrgName: input.externalOrgName,
            },
            reason: "Updated selected Zoho Books source organization",
            actorId: session.userId,
          },
          tx
        );
        return saved;
      });
      return NextResponse.json({ connection: updated });
    }

    return NextResponse.json({ error: "Unsupported integration action." }, { status: 400 });
  } catch (error) {
    if (error instanceof ZohoOAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Integration action failed", 500);
  }
}
