import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { d } from "@/lib/decimal";
import {
  billPracticeComplianceTask,
  createPracticeComplianceTask,
  listPracticeHub,
  PRACTICE_FILING_TYPES,
  updatePracticeComplianceTask,
} from "@/lib/suites/finance-commerce-service";

export async function GET() {
  try {
    const session = await requireSession("practice:manage", { readOnly: true });
    const data = await listPracticeHub({
      userId: session.userId,
      firmOrganizationId: session.organizationId,
    });
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error, "Failed to load CA Practice hub", 500);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSession("practice:manage");
    const body = await req.json();

    if (body.kind === "CREATE_TASK") {
      const schema = z.object({
        clientOrganizationId: z.string().min(1),
        filingType: z.enum(PRACTICE_FILING_TYPES),
        periodCode: z.string().min(2),
        dueDate: z.string().min(1),
        status: z
          .enum(["PENDING", "IN_PROGRESS", "UNDER_REVIEW", "FILED", "BILLED"])
          .default("PENDING"),
        notes: z.string().nullable().optional(),
        workpaperChecklist: z
          .array(z.object({ label: z.string().min(1), done: z.boolean() }))
          .optional(),
      });
      const input = schema.parse(body);
      const task = await createPracticeComplianceTask({
        firmOrganizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ task }, { status: 201 });
    }

    if (body.kind === "UPDATE_TASK") {
      const schema = z.object({
        taskId: z.string().min(1),
        status: z.enum(["PENDING", "IN_PROGRESS", "UNDER_REVIEW", "FILED", "BILLED"]).optional(),
        notes: z.string().nullable().optional(),
        workpaperChecklist: z
          .array(z.object({ label: z.string().min(1), done: z.boolean() }))
          .optional(),
      });
      const input = schema.parse(body);
      const task = await updatePracticeComplianceTask({
        firmOrganizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json({ task });
    }

    if (body.kind === "BILL_TASK") {
      const schema = z.object({
        taskId: z.string().min(1),
        feeAmount: z.string().refine((v) => {
          try {
            return d(v).gt(0);
          } catch {
            return false;
          }
        }, "Fee amount must be a valid number > 0"),
        sacCode: z.enum(["998221", "998222"]).default("998222"),
        taxRatePct: z
          .string()
          .refine((v) => {
            try {
              return d(v).gte(0) && d(v).lte(100);
            } catch {
              return false;
            }
          }, "Tax rate must be between 0 and 100")
          .optional(),
        invoiceDate: z.string().optional(),
        description: z.string().optional(),
      });
      const input = schema.parse(body);
      const result = await billPracticeComplianceTask({
        firmOrganizationId: session.organizationId,
        ...input,
        actorId: session.userId,
      });
      return NextResponse.json(result, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported practice operation" }, { status: 400 });
  } catch (error) {
    return handleApiError(error, "Practice operation failed", 400);
  }
}
