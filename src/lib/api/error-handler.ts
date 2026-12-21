import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AuthError } from "@/lib/auth/session";
import { RecordLockError } from "@/lib/governance/record-lock";
import { TenantOwnershipError } from "@/lib/bot/company-guard";

export { TenantOwnershipError };

/**
 * Standardized API error handler for all PrimeCore ERP Next.js route handlers.
 * Maps domain, validation, auth, lock, tenant-isolation, and Prisma errors
 * to clean HTTP statuses without leaking stack traces or internal DB details.
 */
export function handleApiError(
  error: unknown,
  fallbackMessage = "Request failed",
  fallbackStatus = 500
): NextResponse {
  if (error instanceof AuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof RecordLockError || (error instanceof Error && error.name === "RecordLockError")) {
    return NextResponse.json({ error: error.message }, { status: 423 });
  }

  if (
    error instanceof TenantOwnershipError ||
    (error instanceof Error && error.name === "TenantOwnershipError")
  ) {
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  if (error instanceof z.ZodError) {
    const first = error.errors[0];
    const pathPrefix = first?.path?.length ? `${first.path.join(".")}: ` : "";
    return NextResponse.json(
      { error: `${pathPrefix}${first?.message ?? "Invalid request payload"}` },
      { status: 400 }
    );
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      const target = Array.isArray(error.meta?.target)
        ? (error.meta.target as string[]).join(", ")
        : typeof error.meta?.target === "string"
        ? error.meta.target
        : undefined;
      return NextResponse.json(
        {
          error: target
            ? `A record with this unique value (${target}) already exists.`
            : "A record with these unique fields already exists.",
        },
        { status: 409 }
      );
    }
    if (error.code === "P2025") {
      return NextResponse.json({ error: "Requested record was not found." }, { status: 404 });
    }
    if (error.code === "P2003" || error.code === "P2014") {
      return NextResponse.json(
        { error: "Referenced record does not exist or is still in use." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: fallbackMessage }, { status: 400 });
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    return NextResponse.json({ error: "Invalid data supplied for database operation." }, { status: 400 });
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: "Malformed JSON request body." }, { status: 400 });
  }

  // Only surface explicit domain error messages for 4xx fallbacks; keep 5xx sanitized.
  if (fallbackStatus >= 400 && fallbackStatus < 500 && error instanceof Error && error.message) {
    const safeMsg =
      error.message.includes("\n") || error.message.length > 300
        ? fallbackMessage
        : error.message;
    return NextResponse.json({ error: safeMsg }, { status: fallbackStatus });
  }

  return NextResponse.json({ error: fallbackMessage }, { status: fallbackStatus });
}
