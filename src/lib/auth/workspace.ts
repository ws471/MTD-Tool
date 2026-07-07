import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { OAuth2Client } from "google-auth-library";
import { db } from "@/lib/db/client";
import { users, taxYears } from "@/lib/db/schema";
import { GoogleSheetsWorkbookStore } from "@/lib/workbook/google-store";
import { createUserWorkbook, SEEDED_TAX_YEARS } from "@/lib/workbook/create";
import { serviceAccountEmail, type GoogleIdentity } from "./google";

export interface Workspace {
  userId: string;
  email: string;
  name: string;
  workbookId: string;
}

/**
 * Section 4.1: "Signing in with Google creates or opens a workspace. A
 * workspace owns one workbook... No data is shared between workspaces."
 * Section 4.2 (first run): create the workbook in the user's own Drive
 * via their just-obtained drive.file grant, share it with the service
 * account, seed sa103_boxes (inside createUserWorkbook) and the two
 * tax_years rows, persist workbookId. A returning user (workbookId
 * already set) is a pure lookup — `userClient` is only ever used if a
 * workbook still needs creating, and per section 3 is never stored.
 *
 * Deliberately scoped to just this: the section 4.2 "walk through adding
 * at least one search account before Import unlocks" step and the
 * section 11 onboarding questionnaire are UI-flow concerns, not part of
 * milestone 1's own acceptance test (auth + isolated workbook creation)
 * — left for whichever later milestone actually wires that UI, so this
 * doesn't gold-plate beyond what milestone 1 needs (section 14.2).
 */
export async function ensureWorkspace(identity: GoogleIdentity, userClient: OAuth2Client): Promise<Workspace> {
  const [existing] = await db.select().from(users).where(eq(users.googleSub, identity.sub)).limit(1);

  if (existing?.workbookId) {
    return { userId: existing.id, email: existing.email, name: existing.name, workbookId: existing.workbookId };
  }

  const userId = existing?.id ?? randomUUID();
  if (!existing) {
    await db.insert(users).values({ id: userId, googleSub: identity.sub, email: identity.email, name: identity.name });
  }

  const store = new GoogleSheetsWorkbookStore(userClient);
  const workbookId = await createUserWorkbook(store, {
    title: `MTD Tool - ${identity.name}`,
    serviceAccountEmail: serviceAccountEmail(),
  });

  await db.update(users).set({ workbookId }).where(eq(users.id, userId));

  // "seed sa103_boxes and the constants" (section 4.2) — sa103_boxes is
  // seeded inside createUserWorkbook (the workbook tab itself); "the
  // constants" read here as the two tax_years rows. Basis default:
  // brief doesn't specify one, so "quarterly" is chosen as MTD's
  // headline filing cadence (section 1) — editable in Settings. See
  // DECISIONS.md "Milestone 1".
  await db.insert(taxYears).values(
    SEEDED_TAX_YEARS.map((year) => ({ userId, year, basis: "quarterly" as const })),
  );

  return { userId, email: identity.email, name: identity.name, workbookId };
}
