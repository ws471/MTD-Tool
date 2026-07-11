import { NextResponse } from "next/server";
import { authConfigured } from "@/lib/auth/config";
import { currentUserId } from "@/lib/auth/request";
import { getDb } from "@/lib/db/client";
import { getUserById } from "@/lib/db/users";

/**
 * Session introspection, scoped strictly to the cookie's own user: the
 * isolation test asserts each account sees only its own workspace here.
 */
export async function GET(): Promise<NextResponse> {
  if (!authConfigured()) {
    return NextResponse.json({ error: "auth is not configured" }, { status: 404 });
  }
  const userId = await currentUserId();
  if (!userId) {
    return NextResponse.json({ error: "not signed in" }, { status: 401 });
  }
  const user = await getUserById(getDb(), userId);
  if (!user) {
    return NextResponse.json({ error: "not signed in" }, { status: 401 });
  }
  return NextResponse.json({ userId: user.id, email: user.email, workbookId: user.workbookId });
}
