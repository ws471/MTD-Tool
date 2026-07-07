import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { buildOAuth2Client, exchangeCodeForIdentity } from "@/lib/auth/google";
import { ensureWorkspace } from "@/lib/auth/workspace";
import { createSessionCookieValue, SESSION_COOKIE_NAME, SESSION_COOKIE_MAX_AGE_SECONDS } from "@/lib/auth/session";
import { OAUTH_STATE_COOKIE_NAME } from "@/lib/auth/state-cookie";

/** Completes the interactive sign-in flow (section 3/4.1). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");

  const jar = await cookies();
  const expectedState = jar.get(OAUTH_STATE_COOKIE_NAME)?.value;
  jar.delete(OAUTH_STATE_COOKIE_NAME);

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.json({ error: "Invalid or missing OAuth state/code" }, { status: 400 });
  }

  const redirectUri = new URL("/api/auth/google/callback", request.nextUrl.origin).toString();
  const client = buildOAuth2Client(redirectUri);
  const { identity, authedClient } = await exchangeCodeForIdentity(client, code);
  const workspace = await ensureWorkspace(identity, authedClient);

  const response = NextResponse.redirect(new URL("/plan", request.nextUrl.origin));
  response.cookies.set(SESSION_COOKIE_NAME, createSessionCookieValue(workspace.userId), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    path: "/",
  });
  return response;
}
