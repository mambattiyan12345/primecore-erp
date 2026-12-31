import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySessionToken } from "@/lib/auth/jwt";
import { env } from "@/lib/env";

const BASE_PUBLIC_PATHS = [
  "/login",
  "/register",
  "/portal/customer",
  "/portal/vendor",
  "/p",
  "/api/auth/login",
  "/api/auth/register",
  "/api/health",
  "/api/portal/customer",
  "/api/portal/vendor",
  "/api/public",
  "/api/webhooks/leadchain",
];

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon.ico") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/icon" ||
    pathname.startsWith("/icon/")
  ) {
    return NextResponse.next();
  }

  const publicPaths =
    env.ALLOW_PUBLIC_DEMO_SEED === "false"
      ? BASE_PUBLIC_PATHS
      : [...BASE_PUBLIC_PATHS, "/api/system/demo-seed"];

  if (publicPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return applySecurityHeaders(NextResponse.next());
  }

  // Track B MCP endpoint supports scoped Bearer ApiToken authentication handled inside /api/mcp
  if (pathname === "/api/mcp" && request.headers.get("authorization")?.startsWith("Bearer ")) {
    return applySecurityHeaders(NextResponse.next());
  }

  const token = request.cookies.get(env.SESSION_COOKIE_NAME)?.value;
  if (!token) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    }
    return applySecurityHeaders(NextResponse.redirect(new URL("/login", request.url)));
  }

  const session = await verifySessionToken(token);
  if (!session) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(NextResponse.json({ error: "Invalid session" }, { status: 401 }));
    }
    return applySecurityHeaders(NextResponse.redirect(new URL("/login", request.url)));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
