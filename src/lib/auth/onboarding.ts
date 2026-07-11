import type { OAuth2Client } from "google-auth-library";
import { GoogleSheetsWorkbookStore } from "@/lib/workbook/google-store";
import { createUserWorkbook } from "@/lib/workbook/create";
import type { WorkbookStore } from "@/lib/workbook/store";
import { serviceAccount } from "./config";
import type { Db } from "@/lib/db/client";
import { setUserWorkbookId, type UserRow } from "@/lib/db/users";

export interface WorkbookProvisionResult {
  workbookId: string;
  created: boolean;
}

/**
 * First-run onboarding (section 4.2), pure over a WorkbookStore so it is
 * testable offline: create the canonical workbook titled for the user,
 * with the service account added as editor at creation. Idempotent: a
 * user who already has a workbook passes straight through and the store
 * is never touched.
 */
export async function provisionWorkbook(
  user: Pick<UserRow, "email" | "workbookId">,
  store: WorkbookStore,
  serviceAccountEmail: string,
): Promise<WorkbookProvisionResult> {
  if (user.workbookId) {
    return { workbookId: user.workbookId, created: false };
  }
  const workbookId = await createUserWorkbook(store, {
    title: `MTD Tool - ${user.email}`,
    serviceAccountEmail,
  });
  return { workbookId, created: true };
}

/**
 * Production glue: the store is built from the *user's* OAuth client so
 * the workbook lands in, and is owned by, their own Drive via the
 * drive.file grant (section 3). The client is used for this one flow and
 * never stored. The new workbook id is persisted to the users row.
 */
export async function ensureUserWorkbook(
  db: Db,
  user: UserRow,
  userClient: OAuth2Client,
): Promise<WorkbookProvisionResult> {
  const result = await provisionWorkbook(
    user,
    new GoogleSheetsWorkbookStore(userClient),
    serviceAccount().clientEmail,
  );
  if (result.created) {
    await setUserWorkbookId(db, user.id, result.workbookId);
  }
  return result;
}
