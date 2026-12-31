import { z } from "zod";

const DEV_FALLBACK_JWT_SECRET = "primecore-dev-only-secret-change-in-production";

const isProductionRuntime =
  process.env.NODE_ENV === "production" &&
  process.env.NEXT_PHASE !== "phase-production-build";

const rawJwtSecret = (process.env.JWT_SECRET ?? process.env.AUTH_SECRET)?.trim();

if (
  isProductionRuntime &&
  (!rawJwtSecret || rawJwtSecret.length < 16 || rawJwtSecret === DEV_FALLBACK_JWT_SECRET)
) {
  throw new Error(
    "FATAL SECURITY CONFIG: JWT_SECRET (or AUTH_SECRET) must be set to a strong secret (>= 16 chars, not the dev default) in production."
  );
}

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(16).default(DEV_FALLBACK_JWT_SECRET),
  JWT_ISSUER: z.string().default("primecore-erp"),
  SESSION_COOKIE_NAME: z.string().default("primecore_session"),
  SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(28800),
  DEFAULT_BASE_CURRENCY: z.string().default("INR"),
  DEFAULT_TAX_REGIME: z
    .enum(["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"])
    .default("INDIA_GST"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  ALLOW_PUBLIC_DEMO_SEED: z.string().optional(),
  NEXT_PUBLIC_APP_URL: z.string().optional(),
  ZOHO_CLIENT_ID: z.string().optional(),
  ZOHO_CLIENT_SECRET: z.string().optional(),
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
});

export const env = envSchema.parse({
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  JWT_SECRET: rawJwtSecret || undefined,
  JWT_ISSUER: process.env.JWT_ISSUER,
  SESSION_COOKIE_NAME: process.env.SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS: process.env.SESSION_TTL_SECONDS,
  DEFAULT_BASE_CURRENCY: process.env.DEFAULT_BASE_CURRENCY,
  DEFAULT_TAX_REGIME: process.env.DEFAULT_TAX_REGIME,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
  ALLOW_PUBLIC_DEMO_SEED: process.env.ALLOW_PUBLIC_DEMO_SEED,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  ZOHO_CLIENT_ID: process.env.ZOHO_CLIENT_ID,
  ZOHO_CLIENT_SECRET: process.env.ZOHO_CLIENT_SECRET,
  INTEGRATION_ENCRYPTION_KEY: process.env.INTEGRATION_ENCRYPTION_KEY,
});
