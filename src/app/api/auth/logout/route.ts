import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";

export async function POST() {
  try {
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error, "Failed to sign out");
  }
}
