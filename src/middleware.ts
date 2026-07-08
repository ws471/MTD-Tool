import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionCookieValue } from "@/lib/auth/session";

/**
 * Guards every (app) route (section 4.1: signing in creates or opens a
 * workspace — nothing under the app shell is visible without one). Checks
 * the session cookie's signature only (cheap, no DB round-trip on every
 * navigation); requireWorkbookContext() does the full user-row lookup
 * server-side. A forged/expired cookie fails the signature check here and
 * is redirected the same as no cookie at all.
 *
 * /api/auth/* and /settings are reachable either way — settings needs to
 * render "not signed in" gracefully rather than bounce, but in practice
 * every (app) route requires a session, so this matcher covers all of them
 * uniformly; settings has no unauthenticated content to show regardless.
 */
export function middleware(request: NextRequest): NextResponse {
  const cookieValue = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const userId = verifySessionCookieValue(cookieValue);

  if (!userId) {
    return NextResponse.redirect(new URL("/api/auth/google", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/plan", "/import", "/duplicates", "/triage", "/revenue", "/data", "/export", "/settings"],
  // Edge runtime (the default for middleware) doesn't bundle node:crypto,
  // which verifySessionCookieValue's createHmac/timingSafeEqual need —
  // found live: the dev server 500'd with "node:crypto ... Unhandled
  // scheme" the first time middleware actually ran. Node.js middleware
  // runtime is stable as of Next.js 15.2+ (this project is on 15.5).
  runtime: "nodejs",
};
