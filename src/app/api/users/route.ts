import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { recordEditLog } from "@/lib/governance/edit-log";

const roleEnum = z.enum([
  "OWNER",
  "ADMIN",
  "ACCOUNTANT",
  "HR_PAYROLL",
  "PRODUCTION",
  "WAREHOUSE",
  "CASHIER_POS",
  "STAFF",
  "VIEWER",
]);

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2),
  password: z.string().min(8),
  role: roleEnum,
});

const patchUserSchema = z.object({
  userId: z.string().min(1),
  role: roleEnum.optional(),
  isActive: z.boolean().optional(),
  fullName: z.string().min(2).optional(),
  newPassword: z.string().min(8).optional(),
});

export async function GET() {
  try {
    const session = await requireSession("users:manage");
    const users = await prisma.user.findMany({
      where: { organizationId: session.organizationId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        preferredUxMode: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json({ users });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("users:manage");
    const body = await req.json();
    const input = createUserSchema.parse(body);
    const normalizedEmail = input.email.toLowerCase().trim();

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }

    const passwordHash = await hashPassword(input.password);
    const user = await prisma.user.create({
      data: {
        organizationId: session.organizationId,
        email: normalizedEmail,
        fullName: input.fullName,
        passwordHash,
        role: input.role,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });

    await prisma.organizationMembership
      .create({
        data: {
          userId: user.id,
          organizationId: session.organizationId,
          role: input.role,
          isDefault: true,
        },
      })
      .catch(() => null);

    await recordEditLog({
      organizationId: session.organizationId,
      entityType: "User",
      entityId: user.id,
      action: "CREATE",
      nextJson: { email: user.email, role: user.role },
      reason: "Created team user via User & RBAC Manager",
      actorId: session.userId,
    });

    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create user" }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("users:manage");
    const body = await req.json();
    const input = patchUserSchema.parse(body);

    const existing = await prisma.user.findFirst({
      where: { id: input.userId, organizationId: session.organizationId },
    });
    if (!existing) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const updateData: Record<string, unknown> = {};
    if (input.role !== undefined) updateData.role = input.role;
    if (input.isActive !== undefined) updateData.isActive = input.isActive;
    if (input.fullName !== undefined) updateData.fullName = input.fullName;
    if (input.newPassword) updateData.passwordHash = await hashPassword(input.newPassword);

    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: updateData,
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
      },
    });

    await recordEditLog({
      organizationId: session.organizationId,
      entityType: "User",
      entityId: existing.id,
      action: "UPDATE",
      previousJson: { role: existing.role, isActive: existing.isActive },
      nextJson: { role: updated.role, isActive: updated.isActive },
      reason: "Updated user RBAC/status",
      actorId: session.userId,
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update user" }, { status: 400 });
  }
}
