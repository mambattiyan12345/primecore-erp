import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { recordEditLog } from "@/lib/governance/edit-log";
import { handleApiError } from "@/lib/api/error-handler";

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

/**
 * Multi-company user management backed by `OrganizationMembership` as the source of truth
 * (so switching companies never hides members or breaks last-OWNER protection).
 */
export async function GET() {
  try {
    const session = await requireSession("users:manage", { readOnly: true });

    const [memberships, directUsers] = await Promise.all([
      prisma.organizationMembership.findMany({
        where: { organizationId: session.organizationId },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              fullName: true,
              preferredUxMode: true,
              isActive: true,
              lastLoginAt: true,
              createdAt: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.user.findMany({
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
      }),
    ]);

    const userMap = new Map<
      string,
      {
        id: string;
        email: string;
        fullName: string;
        role: string;
        preferredUxMode: string;
        isActive: boolean;
        lastLoginAt: Date | null;
        createdAt: Date;
      }
    >();

    for (const m of memberships) {
      userMap.set(m.user.id, {
        id: m.user.id,
        email: m.user.email,
        fullName: m.user.fullName,
        role: m.role,
        preferredUxMode: m.user.preferredUxMode,
        isActive: m.user.isActive,
        lastLoginAt: m.user.lastLoginAt,
        createdAt: m.user.createdAt,
      });
    }

    // Backwards-compatible merge for any legacy user missing a membership row
    for (const u of directUsers) {
      if (!userMap.has(u.id)) {
        userMap.set(u.id, u);
      }
    }

    return NextResponse.json({ users: Array.from(userMap.values()) });
  } catch (error) {
    return handleApiError(error, "Failed to fetch users", 500);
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

      await tx.organizationMembership.create({
        data: {
          userId: created.id,
          organizationId: session.organizationId,
          role: input.role,
          isDefault: true,
          isOpenInWorkspace: true,
        },
      });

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
    return handleApiError(error, "Failed to create user", 400);
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("users:manage");
    const body = await req.json();
    const input = patchUserSchema.parse(body);

    const membership = await prisma.organizationMembership.findUnique({
      where: {
        userId_organizationId: {
          userId: input.userId,
          organizationId: session.organizationId,
        },
      },
      include: { user: true },
    });

    const fallbackUser = membership
      ? null
      : await prisma.user.findFirst({
          where: { id: input.userId, organizationId: session.organizationId },
        });

    const existingUser = membership?.user ?? fallbackUser;
    const currentOrgRole = membership?.role ?? fallbackUser?.role;

    if (!existingUser || !currentOrgRole) {
      return NextResponse.json({ error: "User not found in active company" }, { status: 404 });
    }

    if (currentOrgRole === "OWNER" && session.role !== "OWNER") {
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

    if (existingUser.id === session.userId && input.isActive === false) {
      return NextResponse.json(
        { error: "Cannot deactivate your own active session account." },
        { status: 400 }
      );
    }

    if (
      currentOrgRole === "OWNER" &&
      ((input.role !== undefined && input.role !== "OWNER") || input.isActive === false)
    ) {
      // Count active OWNERs via OrganizationMembership (multi-company source of truth)
      const activeOwnerMemberships = await prisma.organizationMembership.count({
        where: {
          organizationId: session.organizationId,
          role: "OWNER",
          user: { isActive: true },
        },
      });
      const fallbackActiveOwners =
        activeOwnerMemberships > 0
          ? activeOwnerMemberships
          : await prisma.user.count({
              where: {
                organizationId: session.organizationId,
                role: "OWNER",
                isActive: true,
              },
            });

      if (fallbackActiveOwners <= 1) {
        return NextResponse.json(
          { error: "Organization must retain at least one active OWNER." },
          { status: 400 }
        );
      }
    }

    const userUpdateData: Record<string, unknown> = {};
    // Only sync User.role when the user is currently active in THIS org (never clobber another org's active role)
    if (input.role !== undefined && existingUser.organizationId === session.organizationId) {
      userUpdateData.role = input.role;
    }
    if (input.isActive !== undefined) userUpdateData.isActive = input.isActive;
    if (input.fullName !== undefined) userUpdateData.fullName = input.fullName;
    if (input.newPassword) userUpdateData.passwordHash = await hashPassword(input.newPassword);

    const updated = await prisma.$transaction(async (tx) => {
      const nextUser =
        Object.keys(userUpdateData).length > 0
          ? await tx.user.update({
              where: { id: existingUser.id },
              data: userUpdateData,
              select: {
                id: true,
                email: true,
                fullName: true,
                role: true,
                isActive: true,
              },
            })
          : {
              id: existingUser.id,
              email: existingUser.email,
              fullName: existingUser.fullName,
              role: existingUser.role,
              isActive: existingUser.isActive,
            };

      const nextOrgRole = input.role ?? currentOrgRole;

      if (input.role !== undefined) {
        await tx.organizationMembership.upsert({
          where: {
            userId_organizationId: {
              userId: existingUser.id,
              organizationId: session.organizationId,
            },
          },
          create: {
            userId: existingUser.id,
            organizationId: session.organizationId,
            role: input.role,
            isDefault: existingUser.organizationId === session.organizationId,
            isOpenInWorkspace: true,
          },
          update: { role: input.role },
        });
      }

      await recordEditLog(
        {
          organizationId: session.organizationId,
          entityType: "User",
          entityId: existingUser.id,
          action: "UPDATE",
          previousJson: { role: currentOrgRole, isActive: existingUser.isActive },
          nextJson: { role: nextOrgRole, isActive: nextUser.isActive },
          reason: "Updated user RBAC/status",
          actorId: session.userId,
        },
        tx
      );

      return { ...nextUser, role: nextOrgRole };
    });

    return NextResponse.json({ user: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update user", 400);
  }
}
