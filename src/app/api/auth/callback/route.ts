import { NextRequest, NextResponse } from "next/server";
import { authConfigured } from "@/lib/auth/config";
import { newOAuthClient, exchangeCode } from "@/lib/auth/google";
import { ensureUserWorkbook } from "@/lib/auth/onboarding";
import { createSessionToken, deriveSessionKey } from "@/lib/auth/session";
import { setSessionCookie, OAUTH_STATE_COOKIE } from "@/lib/auth/request";
import { getDb } from "@/lib/db/client";
import { findOrCreateUserByGoogleSub } from "@/lib/db/users";

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!authConfigured()) {
    return NextResponse.json({ error: "auth is not configured" }, { status: 404 });
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expectedState = req.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.json({ error: "invalid oauth state" }, { status: 400 });
  }

  const redirectUri = new URL("/api/auth/callback", req.nextUrl.origin).toString();
  const { client, identity } = await exchangeCode(newOAuthClient(redirectUri), code);

  const db = getDb();
  const user = await findOrCreateUserByGoogleSub(db, identity);
  // First run: create the workbook in the user's own Drive with their
  // drive.file grant, service account as editor (section 4.2). The
  // user's token is used here once and never stored (section 3).
  await ensureUserWorkbook(db, user, client);

  const res = NextResponse.redirect(new URL("/plan", req.nextUrl.origin));
  setSessionCookie(res, createSessionToken(user.id, deriveSessionKey(process.env.ENCRYPTION_KEY!)));
  res.cookies.set(OAUTH_STATE_COOKIE, "", { path: "/api/auth", maxAge: 0 });
  return res;
}
