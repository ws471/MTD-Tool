import { eq } from "drizzle-orm";
import { users } from "./schema";
import type { Db } from "./client";

export interface UserRow {
  id: string;
  googleSub: string;
  email: string;
  name: string;
  workbookId: string | null;
}

/**
 * Signing in with Google creates or opens a workspace (section 4.1),
 * keyed on the stable google_sub claim. Email is refreshed on every
 * sign-in (it can change on a Google account; sub cannot). Name is the
 * email since the app deliberately doesn't request the profile scope
 * (DECISIONS.md "Google OAuth scopes").
 */
export async function findOrCreateUserByGoogleSub(
  db: Db,
  identity: { sub: string; email: string },
): Promise<UserRow> {
  const existing = await db.select().from(users).where(eq(users.googleSub, identity.sub));
  if (existing[0]) {
    if (existing[0].email !== identity.email) {
      await db.update(users).set({ email: identity.email }).where(eq(users.id, existing[0].id));
      existing[0].email = identity.email;
    }
    return existing[0];
  }
  const inserted = await db
    .insert(users)
    .values({ googleSub: identity.sub, email: identity.email, name: identity.email })
    .returning();
  if (!inserted[0]) throw new Error("insert into users returned no row");
  return inserted[0];
}

export async function getUserById(db: Db, id: string): Promise<UserRow | null> {
  const rows = await db.select().from(users).where(eq(users.id, id));
  return rows[0] ?? null;
}

export async function setUserWorkbookId(db: Db, userId: string, workbookId: string): Promise<void> {
  await db.update(users).set({ workbookId }).where(eq(users.id, userId));
}
