import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { assertActiveOrganizationForMutation } from "@/lib/auth/session";
import { recordEditLog } from "@/lib/governance/edit-log";

export type ZohoDataCenter = "in" | "com" | "eu" | "com.au" | "jp" | "sa" | "ca";

export interface ZohoRegionEndpoints {
  code: ZohoDataCenter;
  label: string;
  accountsBase: string;
  apiBase: string;
}

export const ZOHO_DATA_CENTERS: Record<ZohoDataCenter, ZohoRegionEndpoints> = {
  in: {
    code: "in",
    label: "India (zoho.in)",
    accountsBase: "https://accounts.zoho.in",
    apiBase: "https://www.zohoapis.in",
  },
  com: {
    code: "com",
    label: "United States / Global (zoho.com)",
    accountsBase: "https://accounts.zoho.com",
    apiBase: "https://www.zohoapis.com",
  },
  eu: {
    code: "eu",
    label: "Europe (zoho.eu)",
    accountsBase: "https://accounts.zoho.eu",
    apiBase: "https://www.zohoapis.eu",
  },
  "com.au": {
    code: "com.au",
    label: "Australia (zoho.com.au)",
    accountsBase: "https://accounts.zoho.com.au",
    apiBase: "https://www.zohoapis.com.au",
  },
  jp: {
    code: "jp",
    label: "Japan (zoho.jp)",
    accountsBase: "https://accounts.zoho.jp",
    apiBase: "https://www.zohoapis.jp",
  },
  sa: {
    code: "sa",
    label: "Saudi Arabia (zoho.sa)",
    accountsBase: "https://accounts.zoho.sa",
    apiBase: "https://www.zohoapis.sa",
  },
  ca: {
    code: "ca",
    label: "Canada (zohocloud.ca)",
    accountsBase: "https://accounts.zohocloud.ca",
    apiBase: "https://www.zohoapis.ca",
  },
};

export const ZOHO_BOOKS_PROVIDER = "ZOHO_BOOKS" as const;
// Strictly READ-ONLY OAuth scope enforcing one-way pull (PrimeCore never writes back to Zoho)
export const ZOHO_READONLY_SCOPES = "ZohoBooks.fullaccess.READ";
export const ZOHO_OAUTH_NONCE_COOKIE = "primecore_zoho_oauth_nonce";

const AES_GCM_ALGO = "aes-256-gcm";
const OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
const ZOHO_HTTP_TIMEOUT_MS = 15_000;
const ZOHO_REVOKE_TIMEOUT_MS = 5_000;

export class ZohoOAuthError extends Error {
  readonly status: number;
  readonly errorCode: string;
  constructor(message: string, status = 400, errorCode = "connection_failed") {
    super(message);
    this.name = "ZohoOAuthError";
    this.status = status;
    this.errorCode = errorCode;
  }
}

export function resolveZohoEndpoints(rawDataCenter: string): ZohoRegionEndpoints {
  const dc = rawDataCenter.trim().toLowerCase();
  if (!Object.hasOwn(ZOHO_DATA_CENTERS, dc)) {
    throw new ZohoOAuthError(
      `Unsupported Zoho data center "${rawDataCenter}". Allowed: ${Object.keys(ZOHO_DATA_CENTERS).join(", ")}.`,
      400,
      "invalid_region"
    );
  }
  return ZOHO_DATA_CENTERS[dc as ZohoDataCenter];
}

/**
 * Resolves the canonical public origin for Zoho OAuth redirect_uri & callback redirects.
 * Guards against `.env.example` localhost values copied to Vercel Production and avoids
 * ephemeral per-deployment `VERCEL_URL` hashes that would mismatch Zoho's registered URI
 * and browser domain-scoped session/nonce cookies.
 */
export function resolveCanonicalAppBase(reqUrl: string): string {
  const isProdOrVercel =
    process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "");
  if (configured) {
    try {
      const parsed = new URL(configured);
      const isLocal =
        parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      if (!isProdOrVercel || (!isLocal && parsed.protocol === "https:")) {
        return parsed.origin;
      }
    } catch {
      // Fall through to Vercel production domain / request origin
    }
  }

  if (process.env.VERCEL_ENV === "production") {
    const prodDomain = (process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "")
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    if (prodDomain) {
      return `https://${prodDomain}`;
    }
  }

  return new URL(reqUrl).origin;
}

export function assertAllowedZohoApiUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ZohoOAuthError("Invalid Zoho API request URL.", 400, "invalid_url");
  }
  if (parsed.protocol !== "https:") {
    throw new ZohoOAuthError("Zoho API URL must use HTTPS.", 400, "invalid_url");
  }
  const allowedOrigins = new Set(Object.values(ZOHO_DATA_CENTERS).map((dc) => dc.apiBase));
  if (!allowedOrigins.has(parsed.origin)) {
    throw new ZohoOAuthError(
      `Blocked outbound request to non-allowlisted host "${parsed.origin}".`,
      403,
      "blocked_host"
    );
  }
  return parsed;
}

export function assertReadOnlyZohoScopes(scopeString: string): void {
  const tokens = scopeString
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new ZohoOAuthError("Zoho did not grant any OAuth scope.", 403, "scope_rejected");
  }
  for (const token of tokens) {
    if (!token.toUpperCase().endsWith(".READ")) {
      throw new ZohoOAuthError(
        "Non-read-only Zoho OAuth scope detected and rejected. PrimeCore only permits strictly read-only pull scopes.",
        403,
        "scope_rejected"
      );
    }
  }
}

export interface ZohoOAuthConfigStatus {
  configured: boolean;
  missingKeys: string[];
  clientId: string;
  clientSecret: string;
  encryptionKey: string;
}

/**
 * Reads optional Zoho OAuth & encryption keys dynamically from process.env.
 * If missing, PrimeCore stays 100% functional using the free Zoho CSV upload importer.
 */
export function getZohoOAuthConfig(): ZohoOAuthConfigStatus {
  const clientId = (process.env.ZOHO_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.ZOHO_CLIENT_SECRET ?? "").trim();
  const encryptionKey = (process.env.INTEGRATION_ENCRYPTION_KEY ?? "").trim();

  const missingKeys: string[] = [];
  if (!clientId) missingKeys.push("ZOHO_CLIENT_ID");
  if (!clientSecret) missingKeys.push("ZOHO_CLIENT_SECRET");
  if (encryptionKey.length < 16) missingKeys.push("INTEGRATION_ENCRYPTION_KEY");

  return {
    configured: missingKeys.length === 0,
    missingKeys,
    clientId,
    clientSecret,
    encryptionKey,
  };
}

function deriveKey(secret: string): Buffer {
  if (!secret || secret.trim().length < 16) {
    throw new ZohoOAuthError(
      "INTEGRATION_ENCRYPTION_KEY must be configured (>= 16 characters) to encrypt/decrypt integration tokens.",
      503,
      "not_configured"
    );
  }
  return crypto.createHash("sha256").update(secret.trim(), "utf8").digest();
}

export interface EncryptedTokenEnvelope {
  v: 1;
  alg: "aes-256-gcm";
  iv: string;
  authTag: string;
  ciphertext: string;
  hasAad?: boolean;
}

export function buildIntegrationTokenAad(organizationId: string, provider = ZOHO_BOOKS_PROVIDER): string {
  return `${organizationId}:${provider}`;
}

/**
 * Encrypts a sensitive OAuth refresh token using AES-256-GCM with a random 96-bit IV
 * and optional tenant-bound AAD (`organizationId:provider`) preventing cross-tenant ciphertext transplant.
 */
export function encryptIntegrationSecret(
  plaintext: string,
  encryptionKey: string,
  aad?: string
): string {
  if (!plaintext) {
    throw new ZohoOAuthError("Cannot encrypt an empty integration token.", 400);
  }
  const key = deriveKey(encryptionKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(AES_GCM_ALGO, key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope: EncryptedTokenEnvelope = {
    v: 1,
    alg: AES_GCM_ALGO,
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
    ...(aad ? { hasAad: true } : {}),
  };
  return JSON.stringify(envelope);
}

/**
 * Decrypts an AES-256-GCM encrypted integration token envelope in memory.
 * Fails closed on any payload tampering, invalid tag, AAD mismatch, or key mismatch.
 */
export function decryptIntegrationSecret(
  serializedEnvelope: string,
  encryptionKey: string,
  aad?: string
): string {
  const key = deriveKey(encryptionKey);
  let parsed: Partial<EncryptedTokenEnvelope>;
  try {
    parsed = JSON.parse(serializedEnvelope) as Partial<EncryptedTokenEnvelope>;
  } catch {
    throw new ZohoOAuthError("Corrupted encrypted integration token envelope.", 500);
  }

  if (
    parsed.v !== 1 ||
    parsed.alg !== AES_GCM_ALGO ||
    typeof parsed.iv !== "string" ||
    typeof parsed.authTag !== "string" ||
    typeof parsed.ciphertext !== "string"
  ) {
    throw new ZohoOAuthError("Invalid encrypted integration token envelope structure.", 500);
  }

  const iv = Buffer.from(parsed.iv, "base64");
  const authTag = Buffer.from(parsed.authTag, "base64");
  const ciphertext = Buffer.from(parsed.ciphertext, "base64");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new ZohoOAuthError("Invalid AES-GCM IV or authentication tag length.", 500);
  }

  try {
    const decipher = crypto.createDecipheriv(AES_GCM_ALGO, key, iv);
    if (parsed.hasAad || aad) {
      if (!aad) {
        throw new Error("Missing required tenant AAD");
      }
      decipher.setAAD(Buffer.from(aad, "utf8"));
    }
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString("utf8");
  } catch {
    throw new ZohoOAuthError(
      "Failed to decrypt Zoho integration token. Verify INTEGRATION_ENCRYPTION_KEY or reconnect Zoho.",
      500
    );
  }
}

export interface ZohoOAuthStatePayload {
  organizationId: string;
  userId: string;
  dataCenter: ZohoDataCenter;
  nonce: string;
  iat: number;
  exp: number;
}

function deriveStateSigningKey(baseSecret?: string): Buffer {
  const raw = (baseSecret ?? process.env.JWT_SECRET ?? process.env.AUTH_SECRET ?? env.JWT_SECRET).trim();
  return crypto.createHmac("sha256", raw).update("zoho-oauth-state-v1", "utf8").digest();
}

/**
 * Signs an OAuth CSRF state parameter with a domain-separated HMAC-SHA256 subkey
 * bound to (organizationId, userId, dataCenter, nonce, exp).
 */
export function signZohoOAuthState(
  params: {
    organizationId: string;
    userId: string;
    dataCenter: ZohoDataCenter;
    nonce?: string;
    ttlSeconds?: number;
    nowSeconds?: number;
  },
  signingSecret?: string
): string {
  resolveZohoEndpoints(params.dataCenter);
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: ZohoOAuthStatePayload = {
    organizationId: params.organizationId,
    userId: params.userId,
    dataCenter: params.dataCenter,
    nonce: params.nonce ?? crypto.randomBytes(16).toString("hex"),
    iat: now,
    exp: now + (params.ttlSeconds ?? OAUTH_STATE_TTL_SECONDS),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const key = deriveStateSigningKey(signingSecret);
  const sig = crypto.createHmac("sha256", key).update(encodedPayload, "utf8").digest("base64url");
  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies an OAuth state token using constant-time HMAC comparison, TTL check,
 * optional HttpOnly cookie nonce check, and strict tenant + actor binding.
 */
export function verifyZohoOAuthState(
  stateToken: string,
  expected: {
    organizationId: string;
    userId: string;
    expectedNonce?: string | null;
    nowSeconds?: number;
  },
  signingSecret?: string
): ZohoOAuthStatePayload {
  if (!stateToken || !stateToken.includes(".")) {
    throw new ZohoOAuthError("Invalid OAuth state parameter.", 400, "invalid_state");
  }
  const parts = stateToken.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ZohoOAuthError("Malformed OAuth state parameter.", 400, "invalid_state");
  }

  const [encodedPayload, receivedSig] = parts;
  const key = deriveStateSigningKey(signingSecret);
  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(encodedPayload, "utf8")
    .digest("base64url");

  const a = Buffer.from(receivedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new ZohoOAuthError(
      "OAuth state signature verification failed (CSRF check rejected).",
      403,
      "invalid_state"
    );
  }

  let payload: ZohoOAuthStatePayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as ZohoOAuthStatePayload;
  } catch {
    throw new ZohoOAuthError("Corrupted OAuth state payload.", 400, "invalid_state");
  }

  const now = expected.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || now > payload.exp) {
    throw new ZohoOAuthError(
      "OAuth state has expired. Please start Zoho Connect again.",
      400,
      "invalid_state"
    );
  }

  if (
    payload.organizationId !== expected.organizationId ||
    payload.userId !== expected.userId
  ) {
    throw new ZohoOAuthError(
      "OAuth state tenant or user mismatch. Cross-company OAuth callback blocked.",
      403,
      "invalid_state"
    );
  }

  if (expected.expectedNonce !== undefined) {
    const cookieNonce = expected.expectedNonce ?? "";
    const nA = Buffer.from(payload.nonce ?? "", "utf8");
    const nB = Buffer.from(cookieNonce, "utf8");
    if (!cookieNonce || nA.length !== nB.length || !crypto.timingSafeEqual(nA, nB)) {
      throw new ZohoOAuthError(
        "OAuth nonce verification failed (replay or missing browser cookie).",
        403,
        "invalid_state"
      );
    }
  }

  resolveZohoEndpoints(payload.dataCenter);
  return payload;
}

export function buildZohoAuthorizeUrl(params: {
  organizationId: string;
  userId: string;
  dataCenter: ZohoDataCenter;
  redirectUri: string;
}): { authorizeUrl: string; state: string; nonce: string } {
  const config = getZohoOAuthConfig();
  if (!config.configured) {
    throw new ZohoOAuthError(
      `Zoho OAuth is not configured on this server (missing: ${config.missingKeys.join(", ")}). Use the Zoho CSV upload importer instead, or configure these environment variables.`,
      503,
      "not_configured"
    );
  }

  const endpoints = resolveZohoEndpoints(params.dataCenter);
  const nonce = crypto.randomBytes(16).toString("hex");
  const state = signZohoOAuthState({
    organizationId: params.organizationId,
    userId: params.userId,
    dataCenter: endpoints.code,
    nonce,
  });

  const url = new URL(`${endpoints.accountsBase}/oauth/v2/auth`);
  url.searchParams.set("scope", ZOHO_READONLY_SCOPES);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);

  return { authorizeUrl: url.toString(), state, nonce };
}

export interface ZohoTokenExchangeResult {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  scope: string;
}

export async function exchangeZohoAuthCode(
  params: {
    code: string;
    dataCenter: ZohoDataCenter;
    redirectUri: string;
  },
  fetchFn: typeof fetch = fetch
): Promise<ZohoTokenExchangeResult> {
  const config = getZohoOAuthConfig();
  if (!config.configured) {
    throw new ZohoOAuthError(
      `Zoho OAuth is not configured (missing: ${config.missingKeys.join(", ")}).`,
      503,
      "not_configured"
    );
  }
  const endpoints = resolveZohoEndpoints(params.dataCenter);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: params.redirectUri,
    code: params.code,
  });

  const res = await fetchFn(`${endpoints.accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(ZOHO_HTTP_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== "string") {
    const errMsg = typeof json.error === "string" ? json.error : `HTTP ${res.status}`;
    throw new ZohoOAuthError(`Zoho token exchange failed: ${errMsg}`, 400, "token_exchange_failed");
  }

  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresIn: Number(json.expires_in ?? 3600),
    scope: typeof json.scope === "string" ? json.scope : ZOHO_READONLY_SCOPES,
  };
}

export async function revokeZohoRefreshToken(
  refreshToken: string,
  dataCenter: string,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  try {
    const endpoints = resolveZohoEndpoints(dataCenter);
    const body = new URLSearchParams({ token: refreshToken });
    await fetchFn(`${endpoints.accountsBase}/oauth/v2/token/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(ZOHO_REVOKE_TIMEOUT_MS),
    });
  } catch {
    // Best-effort remote revoke; never block local erasure
  }
}

export async function refreshZohoAccessToken(
  params: {
    organizationId?: string;
    encryptedRefreshToken: string;
    dataCenter: ZohoDataCenter;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ accessToken: string; expiresIn: number }> {
  const config = getZohoOAuthConfig();
  if (!config.configured) {
    throw new ZohoOAuthError(
      `Zoho OAuth is not configured (missing: ${config.missingKeys.join(", ")}).`,
      503,
      "not_configured"
    );
  }
  const endpoints = resolveZohoEndpoints(params.dataCenter);
  const aad = params.organizationId ? buildIntegrationTokenAad(params.organizationId) : undefined;
  const refreshToken = decryptIntegrationSecret(
    params.encryptedRefreshToken,
    config.encryptionKey,
    aad
  );

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
  });

  const res = await fetchFn(`${endpoints.accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(ZOHO_HTTP_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== "string") {
    const errMsg = typeof json.error === "string" ? json.error : `HTTP ${res.status}`;
    throw new ZohoOAuthError(
      `Failed to refresh Zoho access token (${errMsg}). Please reconnect Zoho.`,
      401,
      "token_refresh_failed"
    );
  }

  return {
    accessToken: json.access_token,
    expiresIn: Number(json.expires_in ?? 3600),
  };
}

export interface ZohoExternalOrganization {
  organizationId: string;
  name: string;
  currencyCode: string;
  isDefault: boolean;
}

export async function fetchZohoOrganizations(
  accessToken: string,
  dataCenter: ZohoDataCenter,
  fetchFn: typeof fetch = fetch
): Promise<ZohoExternalOrganization[]> {
  const endpoints = resolveZohoEndpoints(dataCenter);
  const res = await fetchFn(`${endpoints.apiBase}/books/v3/organizations`, {
    method: "GET",
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(ZOHO_HTTP_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as {
    organizations?: Array<{
      organization_id?: string;
      name?: string;
      currency_code?: string;
      is_default_org?: boolean;
    }>;
    message?: string;
  };
  if (!res.ok) {
    throw new ZohoOAuthError(
      `Unable to list Zoho Books organizations: ${json.message ?? `HTTP ${res.status}`}`,
      res.status >= 400 && res.status < 500 ? res.status : 502,
      "org_list_failed"
    );
  }

  return (json.organizations ?? [])
    .filter((o) => Boolean(o.organization_id))
    .map((o) => ({
      organizationId: String(o.organization_id),
      name: String(o.name ?? "Zoho Organization"),
      currencyCode: String(o.currency_code ?? "INR"),
      isDefault: Boolean(o.is_default_org),
    }));
}

export async function saveZohoConnection(params: {
  organizationId: string;
  actorId: string;
  dataCenter: ZohoDataCenter;
  refreshToken: string;
  scopes: string;
  externalOrgId: string | null;
  externalOrgName: string | null;
}) {
  assertReadOnlyZohoScopes(params.scopes);
  const config = getZohoOAuthConfig();
  const aad = buildIntegrationTokenAad(params.organizationId);
  const encryptedRefreshToken = encryptIntegrationSecret(
    params.refreshToken,
    config.encryptionKey,
    aad
  );

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: params.organizationId },
      select: { status: true },
    });
    assertActiveOrganizationForMutation(org.status, "connect Zoho Books");

    const conn = await tx.integrationConnection.upsert({
      where: {
        organizationId_provider: {
          organizationId: params.organizationId,
          provider: ZOHO_BOOKS_PROVIDER,
        },
      },
      create: {
        organizationId: params.organizationId,
        provider: ZOHO_BOOKS_PROVIDER,
        dataCenter: params.dataCenter,
        externalOrgId: params.externalOrgId,
        externalOrgName: params.externalOrgName,
        encryptedRefreshToken,
        scopes: params.scopes,
        status: "CONNECTED",
        lastError: null,
      },
      update: {
        dataCenter: params.dataCenter,
        externalOrgId: params.externalOrgId,
        externalOrgName: params.externalOrgName,
        encryptedRefreshToken,
        scopes: params.scopes,
        status: "CONNECTED",
        lastError: null,
      },
      select: {
        id: true,
        provider: true,
        dataCenter: true,
        externalOrgId: true,
        externalOrgName: true,
        scopes: true,
        status: true,
        lastSyncedAt: true,
        lastError: true,
        updatedAt: true,
      },
    });

    await recordEditLog(
      {
        organizationId: params.organizationId,
        entityType: "IntegrationConnection",
        entityId: conn.id,
        action: "UPDATE",
        nextJson: {
          provider: ZOHO_BOOKS_PROVIDER,
          dataCenter: params.dataCenter,
          externalOrgId: params.externalOrgId,
          externalOrgName: params.externalOrgName,
          status: "CONNECTED",
        },
        reason: "Connected Zoho Books OAuth (read-only one-way import)",
        actorId: params.actorId,
      },
      tx
    );

    return conn;
  });
}

export async function disconnectZohoConnection(
  organizationId: string,
  actorId: string,
  fetchFn: typeof fetch = fetch
) {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { status: true },
  });
  assertActiveOrganizationForMutation(org.status, "disconnect Zoho Books");

  const existing = await prisma.integrationConnection.findUnique({
    where: {
      organizationId_provider: {
        organizationId,
        provider: ZOHO_BOOKS_PROVIDER,
      },
    },
  });

  if (!existing) return null;

  // Best-effort token revocation at Zoho before wiping local encrypted token
  const config = getZohoOAuthConfig();
  if (existing.encryptedRefreshToken && config.encryptionKey.length >= 16) {
    try {
      const aad = buildIntegrationTokenAad(organizationId);
      const refreshToken = decryptIntegrationSecret(
        existing.encryptedRefreshToken,
        config.encryptionKey,
        aad
      );
      await revokeZohoRefreshToken(refreshToken, existing.dataCenter, fetchFn);
    } catch {
      // Never block local disconnect if remote revoke fails
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.integrationConnection.update({
      where: {
        organizationId_provider: {
          organizationId,
          provider: ZOHO_BOOKS_PROVIDER,
        },
      },
      data: {
        encryptedRefreshToken: null,
        status: "DISCONNECTED",
        lastError: null,
      },
      select: {
        id: true,
        provider: true,
        dataCenter: true,
        externalOrgId: true,
        externalOrgName: true,
        status: true,
        lastSyncedAt: true,
      },
    });

    await recordEditLog(
      {
        organizationId,
        entityType: "IntegrationConnection",
        entityId: existing.id,
        action: "CANCEL",
        previousJson: { status: existing.status, externalOrgId: existing.externalOrgId },
        nextJson: { status: "DISCONNECTED" },
        reason: "Disconnected Zoho Books integration and wiped stored OAuth token",
        actorId,
      },
      tx
    );

    return updated;
  });
}
