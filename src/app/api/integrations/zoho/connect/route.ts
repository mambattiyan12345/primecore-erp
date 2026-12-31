import { NextResponse } from "next/server";
import { z } from "zod";
import {
  assertActiveOrganizationForMutation,
  requireSession,
} from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  ZOHO_OAUTH_NONCE_COOKIE,
  ZohoOAuthError,
  buildZohoAuthorizeUrl,
  resolveCanonicalAppBase,
  type ZohoDataCenter,
} from "@/lib/integrations/zoho-oauth";

const connectSchema = z.object({
  dataCenter: z.enum(["in", "com", "eu", "com.au", "jp", "sa", "ca"]).default("in"),
});

export async function POST(req: Request) {
  try {
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(
      session.organizationStatus,
      "connect Zoho Books"
    );

    const body = await req.json().catch(() => ({}));
    const input = connectSchema.parse(body);

    const baseUrl = resolveCanonicalAppBase(req.url);
    const redirectUri = `${baseUrl}/api/integrations/zoho/callback`;

    const { authorizeUrl, nonce } = buildZohoAuthorizeUrl({
      organizationId: session.organizationId,
      userId: session.userId,
      dataCenter: input.dataCenter as ZohoDataCenter,
      redirectUri,
    });

    const response = NextResponse.json({ authorizeUrl, redirectUri });
    response.cookies.set(ZOHO_OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/integrations/zoho/callback",
      maxAge: 600,
    });
    return response;
  } catch (error) {
    if (error instanceof ZohoOAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return handleApiError(error, "Failed to initiate Zoho OAuth flow", 500);
  }
}
