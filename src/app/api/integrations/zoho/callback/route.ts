import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  AuthError,
  assertActiveOrganizationForMutation,
  requireSession,
} from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import {
  ZOHO_OAUTH_NONCE_COOKIE,
  ZohoOAuthError,
  assertReadOnlyZohoScopes,
  exchangeZohoAuthCode,
  fetchZohoOrganizations,
  resolveCanonicalAppBase,
  revokeZohoRefreshToken,
  saveZohoConnection,
  verifyZohoOAuthState,
} from "@/lib/integrations/zoho-oauth";

function buildIntegrationsRedirect(reqUrl: string, params: Record<string, string>) {
  const base = resolveCanonicalAppBase(reqUrl);
  const target = new URL("/settings/integrations", base);
  for (const [k, v] of Object.entries(params)) {
    target.searchParams.set(k, v);
  }
  const response = NextResponse.redirect(target.toString(), { status: 302 });
  // Always clear single-use OAuth nonce cookie on callback completion
  response.cookies.set(ZOHO_OAUTH_NONCE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/integrations/zoho/callback",
    maxAge: 0,
  });
  return response;
}

export async function GET(req: Request) {
  try {
    // Preserve fail-closed AuthError (401/403/423) — NEVER convert auth/lock failures to 302!
    const session = await requireSession("org:manage");
    assertActiveOrganizationForMutation(
      session.organizationStatus,
      "complete Zoho Books OAuth connection"
    );

    const url = new URL(req.url);
    const oauthError = url.searchParams.get("error");
    if (oauthError) {
      return buildIntegrationsRedirect(req.url, { zoho_error_code: "cancelled" });
    }

    const code = url.searchParams.get("code")?.trim() ?? "";
    const state = url.searchParams.get("state")?.trim() ?? "";
    if (!code || !state) {
      return buildIntegrationsRedirect(req.url, { zoho_error_code: "missing_params" });
    }

    const cookieStore = await cookies();
    const expectedNonce = cookieStore.get(ZOHO_OAUTH_NONCE_COOKIE)?.value ?? null;

    const verifiedState = verifyZohoOAuthState(state, {
      organizationId: session.organizationId,
      userId: session.userId,
      expectedNonce,
    });

    const baseUrl = resolveCanonicalAppBase(req.url);
    const redirectUri = `${baseUrl}/api/integrations/zoho/callback`;

    const tokens = await exchangeZohoAuthCode({
      code,
      dataCenter: verifiedState.dataCenter,
      redirectUri,
    });

    // Reject and immediately revoke if Zoho granted any non-READ scope
    try {
      assertReadOnlyZohoScopes(tokens.scope);
    } catch (scopeErr) {
      if (tokens.refreshToken) {
        await revokeZohoRefreshToken(tokens.refreshToken, verifiedState.dataCenter);
      }
      throw scopeErr;
    }

    if (!tokens.refreshToken) {
      return buildIntegrationsRedirect(req.url, { zoho_error_code: "no_refresh_token" });
    }

    const zohoOrgs = await fetchZohoOrganizations(tokens.accessToken, verifiedState.dataCenter);
    const defaultOrg = zohoOrgs.find((o) => o.isDefault) ?? zohoOrgs[0] ?? null;

    await saveZohoConnection({
      organizationId: session.organizationId,
      actorId: session.userId,
      dataCenter: verifiedState.dataCenter,
      refreshToken: tokens.refreshToken,
      scopes: tokens.scope,
      externalOrgId: defaultOrg?.organizationId ?? null,
      externalOrgName: defaultOrg?.name ?? null,
    });

    return buildIntegrationsRedirect(req.url, { zoho: "connected" });
  } catch (error) {
    // Fail-closed: preserve 401/403/423 auth & company-lock responses directly
    if (error instanceof AuthError) {
      return handleApiError(error, "Unauthorized Zoho OAuth callback", error.status);
    }
    // Never reflect raw internal/Prisma error.message into redirect URLs!
    const errorCode =
      error instanceof ZohoOAuthError ? error.errorCode : "connection_failed";
    return buildIntegrationsRedirect(req.url, { zoho_error_code: errorCode });
  }
}
