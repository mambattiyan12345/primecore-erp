import { execSync } from "node:child_process";

const isVercel = process.env.VERCEL === "1";
const vercelEnv = process.env.VERCEL_ENV ?? "";
const allowPreviewPush = process.env.ALLOW_PREVIEW_DB_PUSH === "true";

if (!isVercel) {
  console.log("[PrimeCore] Local/CI build — skipping automatic prisma db push.");
} else if (vercelEnv === "preview" && !allowPreviewPush) {
  console.log(
    "[PrimeCore] Vercel Preview deployment detected — skipping prisma db push to protect shared database (set ALLOW_PREVIEW_DB_PUSH=true with an isolated Neon branch to opt in)."
  );
} else {
  console.log(
    `[PrimeCore] Detected Vercel ${vercelEnv || "production"} build — syncing Prisma schema to Neon Postgres...`
  );
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
}
