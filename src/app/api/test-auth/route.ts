import { NextRequest, NextResponse } from "next/server";
import { authConfigured } from "@/lib/auth/config";
import { checkTestAuthRequest } from "@/lib/auth/test-mode";
import { clientFromRefreshToken } from "@/lib/auth/google";
import { ensureUserWorkbook } from "@/lib/auth/onboarding";
import { createSessionToken, deriveSessionKey } from "@/lib/auth/session";
import { setSessionCookie } from "@/lib/auth/request";
import { getDb } from "@/lib/db/client";
import { findOrCreateUserByGoogleSub } from "@/lib/db/users";

/**
 * TEST_MODE headless auth (section 13). Active only when TEST_MODE and
 * TEST_MODE_SECRET are both set; answers 404 otherwise so production
 * reveals nothing. Exchanges a stored test-account refresh token for a
 * session and the drive.file grant, running the exact same
 * user-creation and workbook-onboarding path as the interactive
 * callback, so milestone 1 and the E2E gate exercise the real flow
 * unattended.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { secret?: unknown; account?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const check = checkTestAuthRequest(
    process.env as Parameters<typeof checkTestAuthRequest>[0],
    body.secret,
    body.account,
  );
  if (!check.ok) {
    return NextResponse.json({ error: check.reason }, { status: check.status });
  }
  if (!authConfigured()) {
    return NextResponse.json({ error: "auth is not configured" }, { status: 500 });
  }

  const { client, identity } = await clientFromRefreshToken(check.refreshToken);
  const db = getDb();
  const user = await findOrCreateUserByGoogleSub(db, identity);
  const { workbookId, created } = await ensureUserWorkbook(db, user, client);

  const res = NextResponse.json({
    userId: user.id,
    email: user.email,
    workbookId,
    workbookCreated: created,
  });
  setSessionCookie(res, createSessionToken(user.id, deriveSessionKey(process.env.ENCRYPTION_KEY!)));
  return res;
}
