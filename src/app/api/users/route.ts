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

    if (input.role === "OWNER" && session.role !== "OWNER") {
      return NextResponse.json(
        { error: "Forbidden: only an Organization OWNER can create another OWNER account." },
        { status: 403 }
      );
    }

    const normalizedEmail = input.email.toLowerCase().trim();

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }

    const passwordHash = await hashPassword(input.password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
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

      await tx.organizationMembership
        .create({
          data: {
            userId: created.id,
            organizationId: session.organizationId,
            role: input.role,
            isDefault: true,
          },
        })
        .catch(() => null);

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "User",
          entityId: created.id,
          action: "CREATE",
          nextJson: { email: created.email, role: created.role },
          reason: "Created team user via User & RBAC Manager",
          actorId: session.userId,
        },
        tx
      );

      return created;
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

    if (existing.role === "OWNER" && session.role !== "OWNER") {
      return NextResponse.json(
        { error: "Forbidden: only an Organization OWNER can modify an OWNER account." },
        { status: 403 }
      );
    }

    if (input.role === "OWNER" && session.role !== "OWNER") {
      return NextResponse.json(
        { error: "Forbidden: only an Organization OWNER can assign the OWNER role." },
        { status: 403 }
      );
    }

    if (
      existing.id === session.userId &&
      input.isActive === false
    ) {
      return NextResponse.json(
        { error: "Cannot deactivate your own active session account." },
        { status: 400 }
      );
    }

    if (
      existing.role === "OWNER" &&
      ((input.role !== undefined && input.role !== "OWNER") || input.isActive === false)
    ) {
      const activeOwnerCount = await prisma.user.count({
        where: {
          organizationId: session.organizationId,
          role: "OWNER",
          isActive: true,
        },
      });
      if (activeOwnerCount <= 1) {
        return NextResponse.json(
          { error: "Organization must retain at least one active OWNER." },
          { status: 400 }
        );
      }
    }

    const updateData: Record<string, unknown> = {};
    if (input.role !== undefined) updateData.role = input.role;
    if (input.isActive !== undefined) updateData.isActive = input.isActive;
    if (input.fullName !== undefined) updateData.fullName = input.fullName;
    if (input.newPassword) updateData.passwordHash = await hashPassword(input.newPassword);

    const updated = await prisma.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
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

      if (input.role !== undefined) {
        await tx.organizationMembership
          .upsert({
            where: {
              userId_organizationId: {
                userId: existing.id,
                organizationId: session.organizationId,
              },
            },
            create: {
              userId: existing.id,
              organizationId: session.organizationId,
              role: input.role,
              isDefault: true,
            },
            update: { role: input.role },
          })
          .catch(() => null);
      }

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "User",
          entityId: existing.id,
          action: "UPDATE",
          previousJson: { role: existing.role, isActive: existing.isActive },
          nextJson: { role: nextUser.role, isActive: nextUser.isActive },
          reason: "Updated user RBAC/status",
          actorId: session.userId,
        },
        tx
      );

      return nextUser;
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update user" }, { status: 400 });
  }
}
