import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authConfigured } from "@/lib/auth/config";
import { newOAuthClient, buildSignInUrl } from "@/lib/auth/google";
import { OAUTH_STATE_COOKIE } from "@/lib/auth/request";

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!authConfigured()) {
    return NextResponse.json({ error: "auth is not configured" }, { status: 404 });
  }
  const redirectUri = new URL("/api/auth/callback", req.nextUrl.origin).toString();
  const state = randomBytes(16).toString("base64url");
  const url = buildSignInUrl(newOAuthClient(redirectUri), state);

  const res = NextResponse.redirect(url);
  // Anti-CSRF: the state round-trips through Google and must match this
  // short-lived cookie in the callback.
  res.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 600,
  });
  return res;
}
