import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { RecordLockError } from "@/lib/governance/record-lock";
import { buildTaxSnapshot } from "@/lib/tax/snapshot";

export async function GET(req: Request) {
  try {
    const session = await requireSession("accounting:read");
    const { searchParams } = new URL(req.url);
    const voucherType = searchParams.get("voucherType");

    const vouchers = await prisma.voucher.findMany({
      where: {
        organizationId: session.organizationId,
        ...(voucherType ? { voucherType: voucherType as never } : {}),
      },
      include: {
        lines: {
          include: {
            account: { select: { id: true, code: true, name: true } },
            costCentre: { select: { id: true, code: true, name: true } },
          },
          orderBy: { lineOrder: "asc" },
        },
      },
      orderBy: [{ postingDate: "desc" }, { createdAt: "desc" }],
      take: 100,
    });

    return NextResponse.json({ vouchers });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to fetch vouchers" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:post");
    const body = await req.json();

    let taxSnapshotJson = body.taxSnapshotJson;
    if (body.taxPreviewInput) {
      taxSnapshotJson = buildTaxSnapshot(body.taxPreviewInput);
    }

    const result = await createAndPostVoucher(
      {
        ...body,
        organizationId: session.organizationId,
        taxSnapshotJson,
      },
      session.userId
    );

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof RecordLockError) {
      return NextResponse.json({ error: error.message }, { status: 423 });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.errors[0]?.message ?? "Voucher validation failed", issues: error.errors },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create voucher" },
      { status: 400 }
    );
  }
}
