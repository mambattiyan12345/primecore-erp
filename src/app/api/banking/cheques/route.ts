import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, requireSession } from "@/lib/auth/session";
import { d, toDbDecimal } from "@/lib/decimal";

const createChequeSchema = z.object({
  bankAccountId: z.string().min(1),
  chequeNumber: z.string().min(3),
  payee: z.string().min(2),
  amount: z.string().refine((v) => d(v).gt(0)),
  chequeDate: z.string().min(1),
  status: z.enum(["ISSUED", "PDC", "CLEARED", "BOUNCED", "CANCELLED"]).default("ISSUED"),
});

export async function GET() {
  try {
    const session = await requireSession("accounting:read");
    const cheques = await prisma.chequeRegister.findMany({
      where: { organizationId: session.organizationId },
      include: { bankAccount: { select: { bankName: true, accountNumberMasked: true } } },
      orderBy: { chequeDate: "desc" },
    });
    return NextResponse.json({ cheques });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to load cheques" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const input = createChequeSchema.parse(body);
    const cheque = await prisma.chequeRegister.create({
      data: {
        organizationId: session.organizationId,
        bankAccountId: input.bankAccountId,
        chequeNumber: input.chequeNumber,
        payee: input.payee,
        amount: toDbDecimal(input.amount),
        chequeDate: new Date(input.chequeDate),
        status: input.status,
      },
    });
    return NextResponse.json({ cheque }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to issue cheque" }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const session = await requireSession("accounting:write");
    const body = await req.json();
    const schema = z.object({
      chequeId: z.string().min(1),
      status: z.enum(["ISSUED", "PDC", "CLEARED", "BOUNCED", "CANCELLED"]),
    });
    const input = schema.parse(body);
    const cheque = await prisma.chequeRegister.update({
      where: { id: input.chequeId, organizationId: session.organizationId },
      data: { status: input.status },
    });
    return NextResponse.json({ cheque });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Failed to update cheque status" }, { status: 400 });
  }
}
