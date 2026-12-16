import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  JWT_SECRET: z
    .string()
    .min(16)
    .default("primecore-dev-only-secret-change-in-production"),
  JWT_ISSUER: z.string().default("primecore-erp"),
  SESSION_COOKIE_NAME: z.string().default("primecore_session"),
  SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(28800),
  DEFAULT_BASE_CURRENCY: z.string().default("INR"),
  DEFAULT_TAX_REGIME: z
    .enum(["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"])
    .default("INDIA_GST"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
});

export const env = envSchema.parse({
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  JWT_SECRET: process.env.JWT_SECRET ?? process.env.AUTH_SECRET,
  JWT_ISSUER: process.env.JWT_ISSUER,
  SESSION_COOKIE_NAME: process.env.SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS: process.env.SESSION_TTL_SECONDS,
  DEFAULT_BASE_CURRENCY: process.env.DEFAULT_BASE_CURRENCY,
  DEFAULT_TAX_REGIME: process.env.DEFAULT_TAX_REGIME,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL,
});
