import { execSync } from "node:child_process";

if (process.env.VERCEL === "1") {
  console.log("[PrimeCore] Detected Vercel build — syncing Prisma schema to Neon Postgres...");
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
} else {
  console.log("[PrimeCore] Local/offline build — skipping automatic prisma db push.");
}
