import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { seedDefaultCoa } from "@/lib/accounting/chart-of-accounts";

const registerSchema = z.object({
  organizationName: z.string().min(2),
  fullName: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  baseCurrencyCode: z.enum(["INR", "USD", "GBP", "EUR"]).default("INR"),
  activeTaxRegime: z
    .enum(["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"])
    .default("INDIA_GST"),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = registerSchema.parse(body);
    const normalizedEmail = input.email.toLowerCase().trim();

    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }

    const passwordHash = await hashPassword(input.password);

    const result = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: input.organizationName,
          baseCurrencyCode: input.baseCurrencyCode,
          activeTaxRegime: input.activeTaxRegime,
          defaultUxMode: "MODERN",
        },
      });

      const user = await tx.user.create({
        data: {
          organizationId: org.id,
          email: normalizedEmail,
          passwordHash,
          fullName: input.fullName,
          role: "OWNER",
          preferredUxMode: "MODERN",
        },
      });

      const now = new Date();
      const fyStart = new Date(Date.UTC(now.getUTCFullYear(), 3, 1));
      const fyEnd = new Date(Date.UTC(now.getUTCFullYear() + 1, 2, 31, 23, 59, 59, 999));

      const fy = await tx.fiscalYear.create({
        data: {
          organizationId: org.id,
          code: `FY${now.getUTCFullYear()}-${String((now.getUTCFullYear() + 1) % 100).padStart(2, "0")}`,
          startDate: fyStart,
          endDate: fyEnd,
        },
      });

      for (let i = 0; i < 12; i++) {
        const y = i < 9 ? now.getUTCFullYear() : now.getUTCFullYear() + 1;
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

      await tx.organizationMembership.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          role: "OWNER",
          isDefault: true,
        },
      });

      await seedDefaultCoa(tx, org.id, org.baseCurrencyCode);

      return { org, user };
    }, { maxWait: 15000, timeout: 30000 });

    await setSessionCookie({
      userId: result.user.id,
      organizationId: result.org.id,
      email: result.user.email,
      fullName: result.user.fullName,
      role: result.user.role,
      preferredUxMode: result.user.preferredUxMode,
    });

    return NextResponse.json(
      {
        user: {
          id: result.user.id,
          email: result.user.email,
          fullName: result.user.fullName,
          role: result.user.role,
          organizationId: result.org.id,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}
