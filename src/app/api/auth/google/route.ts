import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { buildOAuth2Client, buildAuthUrl } from "@/lib/auth/google";
import { OAUTH_STATE_COOKIE_NAME } from "@/lib/auth/state-cookie";

/**
 * Starts the interactive sign-in flow (section 3/4.1, production path).
 * TEST_MODE's headless equivalent is /api/auth/test-mode — see
 * DECISIONS.md "Milestone 1".
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const state = randomBytes(16).toString("hex");
  const redirectUri = new URL("/api/auth/google/callback", request.nextUrl.origin).toString();
  const client = buildOAuth2Client(redirectUri);
  const authUrl = buildAuthUrl(client, state);

  const jar = await cookies();
  jar.set(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600, // 10 minutes — just long enough to complete the consent screen
    path: "/",
  });

  return NextResponse.redirect(authUrl);
}
