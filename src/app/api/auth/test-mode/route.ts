import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeRefreshTokenForIdentity } from "@/lib/auth/google";
import { ensureWorkspace } from "@/lib/auth/workspace";
import { createSessionCookieValue, SESSION_COOKIE_NAME, SESSION_COOKIE_MAX_AGE_SECONDS } from "@/lib/auth/session";

/**
 * Headless test-auth path (section 13): "compiled in only when a
 * TEST_MODE flag and its secret are set and refusing to run otherwise".
 * This build has no separate compile-time entrypoint split, so the
 * equivalent enforced here is a runtime guard that 404s (not 403 — don't
 * reveal the route exists) unless TEST_MODE is enabled, checked on every
 * request, not cached. Powers milestone 1's isolation test and the
 * section 13 E2E gate; never used by the interactive production flow.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (process.env.TEST_MODE !== "true") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const expectedSecret = process.env.TEST_MODE_SECRET;
  if (!expectedSecret) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const providedSecret = request.headers.get("x-test-mode-secret") ?? "";
  const a = Buffer.from(providedSecret);
  const b = Buffer.from(expectedSecret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as { refreshToken?: string } | null;
  if (!body?.refreshToken) {
    return NextResponse.json({ error: "Missing refreshToken" }, { status: 400 });
  }

  const { identity, authedClient } = await exchangeRefreshTokenForIdentity(body.refreshToken);
  const workspace = await ensureWorkspace(identity, authedClient);

  const jar = await cookies();
  jar.set(SESSION_COOKIE_NAME, createSessionCookieValue(workspace.userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    path: "/",
  });

  return NextResponse.json({ workspace });
}
