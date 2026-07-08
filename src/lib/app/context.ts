import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { SESSION_COOKIE_NAME, verifySessionCookieValue } from "@/lib/auth/session";
import { buildServiceAccountClient } from "@/lib/auth/google";
import { GoogleSheetsWorkbookStore } from "@/lib/workbook/google-store";
import type { WorkbookStore } from "@/lib/workbook/store";

/**
 * Production, session-aware equivalent of src/lib/dev/seed.ts's
 * getDevState() — the real backend a signed-in user's data actually
 * lives behind, replacing the in-memory fixture-seeded workbook. Every
 * page under src/app/(app)/ and every Server Action in
 * src/lib/app/actions.ts calls this (or getSessionUser()) instead of
 * getDevState(); nothing here is imported from src/lib/dev.
 */
export interface WorkbookContext {
  store: WorkbookStore;
  spreadsheetId: string;
  userId: string;
  email: string;
  name: string;
}

/** The signed-in user's identity, or null if there's no valid session. Never redirects — callers decide. */
export async function getSessionUser(): Promise<{ userId: string; email: string; name: string; workbookId: string | null } | null> {
  const jar = await cookies();
  const userId = verifySessionCookieValue(jar.get(SESSION_COOKIE_NAME)?.value);
  if (!userId) return null;

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null; // signed cookie for a user row that no longer exists (e.g. torn down by the E2E gate)

  return { userId: user.id, email: user.email, name: user.name, workbookId: user.workbookId };
}

/**
 * Every (app) page and Server Action's entry point: resolves the signed-in
 * user's real workbook, authenticated as the service account (section 3 —
 * "all subsequent reads and writes go through the service account", the
 * user's own OAuth token is never stored). Redirects to sign-in if there's
 * no session or the workspace hasn't finished onboarding (workbookId unset
 * — shouldn't happen post-ensureWorkspace, but fails safe rather than
 * crashing on a null spreadsheetId).
 */
export async function requireWorkbookContext(): Promise<WorkbookContext> {
  const user = await getSessionUser();
  if (!user || !user.workbookId) {
    redirect("/api/auth/google");
  }

  const store = new GoogleSheetsWorkbookStore(buildServiceAccountClient());
  return { store, spreadsheetId: user.workbookId, userId: user.userId, email: user.email, name: user.name };
}
