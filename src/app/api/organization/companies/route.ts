import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession, setSessionCookie } from "@/lib/auth/session";
import { seedDefaultCoa } from "@/lib/accounting/chart-of-accounts";
import { recordEditLog } from "@/lib/governance/edit-log";

const createCompanySchema = z.object({
  action: z.literal("CREATE"),
  name: z.string().min(2),
  legalName: z.string().optional(),
  baseCurrencyCode: z.string().min(3).max(5).default("INR"),
  activeTaxRegime: z
    .enum(["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"])
    .default("INDIA_GST"),
  gstin: z.string().optional(),
  pan: z.string().optional(),
  msmeUdyamNumber: z.string().optional(),
  switchImmediately: z.boolean().default(true),
});

const switchCompanySchema = z.object({
  action: z.literal("SWITCH"),
  organizationId: z.string().min(1),
});

const updateProfileSchema = z.object({
  action: z.literal("UPDATE_PROFILE"),
  name: z.string().min(2).optional(),
  legalName: z.string().nullable().optional(),
  gstin: z.string().nullable().optional(),
  pan: z.string().nullable().optional(),
  ein: z.string().nullable().optional(),
  vatNumber: z.string().nullable().optional(),
  msmeUdyamNumber: z.string().nullable().optional(),
  logoUrl: z.string().nullable().optional(),
  templatePrefsJson: z.record(z.unknown()).optional(),
});

function validateSafeLogoUrl(rawUrl: string | null): string | null {
  if (rawUrl === null) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.includes("image/svg+xml") ||
    lower.includes("text/html")
  ) {
    throw new Error("Invalid logoUrl: only https:// image URLs are permitted (javascript:, data:, HTML, and SVG are blocked).");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid logoUrl format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Invalid logoUrl: only https:// URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Invalid logoUrl: embedded credentials are not permitted.");
  }
  if (parsed.pathname.toLowerCase().endsWith(".svg")) {
    throw new Error("Invalid logoUrl: SVG logos are not permitted; use PNG, JPEG, or WebP.");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "169.254.169.254"
  ) {
    throw new Error("Invalid logoUrl: localhost, internal, and metadata hosts are blocked.");
  }
  return parsed.toString();
}

export async function GET() {
  try {
    const session = await requireSession();
    const currentOrg = await prisma.organization.findUniqueOrThrow({
      where: { id: session.organizationId },
    });

    let companies: Array<{
      organizationId: string;
      name: string;
      baseCurrencyCode: string;
      activeTaxRegime: string;
      role: string;
      isCurrent: boolean;
    }> = [];

    try {
      const memberships = await prisma.organizationMembership.findMany({
        where: { userId: session.userId },
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      });
      if (memberships.length > 0) {
        companies = memberships.map((m) => ({
          organizationId: m.organizationId,
          name: m.organization.name,
          baseCurrencyCode: m.organization.baseCurrencyCode,
          activeTaxRegime: m.organization.activeTaxRegime,
          role: m.role,
          isCurrent: m.organizationId === session.organizationId,
        }));
      }
    } catch {
      // Fallback if OrganizationMembership migration is pending
    }

    if (companies.length === 0) {
      companies = [
        {
          organizationId: currentOrg.id,
          name: currentOrg.name,
          baseCurrencyCode: currentOrg.baseCurrencyCode,
          activeTaxRegime: currentOrg.activeTaxRegime,
          role: session.role,
          isCurrent: true,
        },
      ];
    }

    return NextResponse.json({ currentOrganization: currentOrg, companies });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load companies" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession();
    const body = await req.json();
    const input = createCompanySchema.parse(body);

    const created = await prisma.$transaction(
      async (tx) => {
        const org = await tx.organization.create({
          data: {
            name: input.name,
            legalName: input.legalName ?? input.name,
            baseCurrencyCode: input.baseCurrencyCode.toUpperCase(),
            activeTaxRegime: input.activeTaxRegime,
            gstin: input.gstin ?? null,
            pan: input.pan ?? null,
            msmeUdyamNumber: input.msmeUdyamNumber ?? null,
            defaultUxMode: session.preferredUxMode,
          },
        });

        await tx.organizationMembership.create({
          data: {
            userId: session.userId,
            organizationId: org.id,
            role: "OWNER",
            isDefault: false,
          },
        });

        // Ensure original organization membership also exists for seamless switching back
        await tx.organizationMembership.upsert({
          where: {
            userId_organizationId: {
              userId: session.userId,
              organizationId: session.organizationId,
            },
          },
          create: {
            userId: session.userId,
            organizationId: session.organizationId,
            role: session.role,
            isDefault: true,
          },
          update: {},
        });

        const now = new Date();
        const fyYear = now.getUTCMonth() < 3 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
        const fyStart = new Date(Date.UTC(fyYear, 3, 1));
        const fyEnd = new Date(Date.UTC(fyYear + 1, 2, 31, 23, 59, 59, 999));
        const fy = await tx.fiscalYear.create({
          data: {
            organizationId: org.id,
            code: `FY${fyYear}-${String((fyYear + 1) % 100).padStart(2, "0")}`,
            startDate: fyStart,
            endDate: fyEnd,
          },
        });
        for (let i = 0; i < 12; i++) {
          const y = i < 9 ? fyYear : fyYear + 1;
          const m = (i + 3) % 12;
          const start = new Date(Date.UTC(y, m, 1));
          const end = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
          await tx.accountingPeriod.create({
            data: {
              fiscalYearId: fy.id,
              name: start.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }),
              periodIndex: i + 1,
              startDate: start,
              endDate: end,
            },
          });
        }

        await seedDefaultCoa(tx, org.id, org.baseCurrencyCode);
        return org;
      },
      { maxWait: 15000, timeout: 30000 }
    );

    if (input.switchImmediately) {
      await prisma.user.update({
        where: { id: session.userId },
        data: { organizationId: created.id },
      });
      await setSessionCookie({ ...session, organizationId: created.id, role: "OWNER" });
    }

    return NextResponse.json({ organization: created }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create company" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession();
    const body = await req.json();

    if (body.action === "SWITCH") {
      const input = switchCompanySchema.parse(body);
      const membership = await prisma.organizationMembership.findUnique({
        where: {
          userId_organizationId: {
            userId: session.userId,
            organizationId: input.organizationId,
          },
        },
        include: { organization: true },
      });
      if (!membership) {
        return NextResponse.json({ error: "Access denied for target company" }, { status: 403 });
      }
      await prisma.user.update({
        where: { id: session.userId },
        data: { organizationId: membership.organizationId, role: membership.role },
      });
      await setSessionCookie({
        ...session,
        organizationId: membership.organizationId,
        role: membership.role,
      });
      return NextResponse.json({ organization: membership.organization, role: membership.role });
    }

    const adminSession = await requireSession("org:manage");
    const input = updateProfileSchema.parse(body);
    const safeLogoUrl =
      input.logoUrl !== undefined ? validateSafeLogoUrl(input.logoUrl) : undefined;
    const updated = await prisma.organization.update({
      where: { id: adminSession.organizationId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
        ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
        ...(input.pan !== undefined ? { pan: input.pan } : {}),
        ...(input.ein !== undefined ? { ein: input.ein } : {}),
        ...(input.vatNumber !== undefined ? { vatNumber: input.vatNumber } : {}),
        ...(input.msmeUdyamNumber !== undefined ? { msmeUdyamNumber: input.msmeUdyamNumber } : {}),
        ...(safeLogoUrl !== undefined ? { logoUrl: safeLogoUrl } : {}),
        ...(input.templatePrefsJson !== undefined
          ? { templatePrefsJson: input.templatePrefsJson as never }
          : {}),
      },
    });
    await recordEditLog({
      organizationId: adminSession.organizationId,
      entityType: "Organization",
      entityId: adminSession.organizationId,
      action: "UPDATE",
      nextJson: input,
      reason: "Updated organization profile & print template preferences",
      actorId: adminSession.userId,
    });
    return NextResponse.json({ organization: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update organization" },
      { status: 400 }
    );
  }
}
