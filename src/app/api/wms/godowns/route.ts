import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";

export async function GET() {
  try {
    const session = await requireSession("wms:operate", { readOnly: true });
    const godowns = await prisma.godown.findMany({
      where: { organizationId: session.organizationId },
      include: {
        zones: { orderBy: { code: "asc" } },
        bins: { include: { zone: true }, orderBy: { binCode: "asc" } },
      },
      orderBy: { code: "asc" },
    });
    return NextResponse.json({ godowns });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load godowns" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("wms:operate");
    const body = await req.json();

    if (body.kind === "ZONE") {
      const schema = z.object({
        godownId: z.string().min(1),
        code: z.string().min(2),
        name: z.string().min(2),
      });
      const input = schema.parse(body);
      const zone = await prisma.storageZone.create({
        data: { godownId: input.godownId, code: input.code.trim(), name: input.name.trim() },
      });
      return NextResponse.json({ zone }, { status: 201 });
    }

    if (body.kind === "BIN") {
      const schema = z.object({
        godownId: z.string().min(1),
        zoneId: z.string().nullable().optional(),
        binCode: z.string().min(2),
      });
      const input = schema.parse(body);
      const bin = await prisma.storageBin.create({
        data: {
          godownId: input.godownId,
          zoneId: input.zoneId ?? null,
          binCode: input.binCode.trim(),
        },
      });
      return NextResponse.json({ bin }, { status: 201 });
    }

    const schema = z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      address: z.string().optional(),
      defaultBinCode: z.string().default("BIN-01"),
    });
    const input = schema.parse(body);
    const godown = await prisma.godown.create({
      data: {
        organizationId: session.organizationId,
        code: input.code.trim(),
        name: input.name.trim(),
        address: input.address ?? null,
        bins: {
          create: { binCode: input.defaultBinCode },
        },
      },
      include: { bins: true },
    });
    return NextResponse.json({ godown }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Godown operation failed" }, { status: 400 });
  }
}
