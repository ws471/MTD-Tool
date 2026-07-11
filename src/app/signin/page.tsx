import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { authConfigured } from "@/lib/auth/config";
import { currentUserId } from "@/lib/auth/request";

/**
 * Sign-in screen. Not in the mockup, so it extends the mockup's existing
 * patterns (card, btn hot, type scale) per hard rule 2. British English,
 * no em dashes (hard rule 7).
 */
export default async function SignInPage() {
  if (!authConfigured()) redirect("/plan"); // offline dev mode has no sign-in
  if (await currentUserId()) redirect("/plan");

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div className="card" style={{ width: 380, textAlign: "center", padding: "36px 32px" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}>
          <Logo size={44} />
        </div>
        <h2 style={{ marginBottom: 6 }}>MTD Tool</h2>
        <div className="one" style={{ marginBottom: 22 }}>
          Rebuild your tax year from the records you already have
        </div>
        <a className="btn hot" href="/api/auth/signin" style={{ display: "inline-block" }}>
          Sign in with Google
        </a>
        <div className="one" style={{ marginTop: 18, fontSize: 12 }}>
          Identity plus permission to create one spreadsheet in your Drive. Nothing else is
          requested and your password is never seen.
        </div>
      </div>
    </div>
  );
}
