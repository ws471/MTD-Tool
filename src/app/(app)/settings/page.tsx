import { eq } from "drizzle-orm";
import { requireWorkbookContext } from "@/lib/app/context";
import { signOutAction } from "@/lib/app/actions";
import { db } from "@/lib/db/client";
import { taxYears, searchAccounts } from "@/lib/db/schema";

export default async function SettingsPage() {
  const { userId, email, name, spreadsheetId } = await requireWorkbookContext();
  const years = await db.select().from(taxYears).where(eq(taxYears.userId, userId));
  const accounts = await db.select().from(searchAccounts).where(eq(searchAccounts.userId, userId));
  const initial = (name.trim()[0] ?? email[0] ?? "?").toUpperCase();
  const sheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;

  return (
    <>
      <div className="phead">
        <h1>Settings</h1>
        <div className="k">Profile, tax years, accounts and keys</div>
      </div>
      <div className="duo">
        <div className="card">
          <h2>Profile</h2>
          <div className="one">Signed in with Google, identity only</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span
              style={{
                width: 38,
                height: 38,
                borderRadius: "50%",
                background: "var(--card-2)",
                display: "grid",
                placeItems: "center",
                fontWeight: 600,
              }}
            >
              {initial}
            </span>
            <span>
              <b style={{ fontWeight: 500 }}>{name}</b>
              <br />
              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{email}</span>
            </span>
            <form action={signOutAction} style={{ marginLeft: "auto" }}>
              <button className="btn2" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </div>
        <div className="card">
          <h2>Anthropic key</h2>
          <div className="one">
            Single platform key (section 3, 6.10) &mdash; not user-editable here
          </div>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
            Powers email reading and invoice extraction, stored as a Vercel environment variable.
          </div>
        </div>
      </div>
      <div className="duo">
        <div className="card">
          <h2>Tax years</h2>
          <div className="one">Basis is set per year and can be changed any time</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {years.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>No tax years yet.</div>
            ) : (
              years.map((y) => (
                <div key={y.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <b style={{ fontWeight: 500, minWidth: 74 }} className="num">
                    {y.year}
                  </b>
                  <span style={{ display: "flex", gap: 6 }}>
                    <button className={`chip${y.basis === "annual" ? " sel" : ""}`} disabled>
                      Annual
                    </button>
                    <button className={`chip${y.basis === "quarterly" ? " sel" : ""}`} disabled>
                      Quarterly MTD
                    </button>
                  </span>
                </div>
              ))
            )}
            <button
              className="btn2"
              style={{ alignSelf: "flex-start", marginTop: 4 }}
              disabled
              title="Add-tax-year UI not built yet"
            >
              Add tax year
            </button>
          </div>
        </div>
        <div className="card">
          <h2>Search accounts</h2>
          <div className="one">Email accounts scanned for expenses, added with app passwords</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 13 }}>
            {accounts.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                No search accounts connected yet.
              </div>
            ) : (
              accounts.map((a) => (
                <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background: a.status === "active" ? "var(--sage-deep)" : "var(--amber)",
                    }}
                  />
                  {a.email}
                  <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--ink-3)" }}>{a.status}</span>
                </div>
              ))
            )}
            <button
              className="btn2"
              style={{ alignSelf: "flex-start", marginTop: 4 }}
              disabled
              title="Add-account UI not built yet — see DECISIONS.md"
            >
              Add account
            </button>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Workbook</h2>
        <div className="one">Your Google Sheet, the live database behind everything</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          MTD Tool &middot; {name}
          <span style={{ marginLeft: "auto" }} />
          <a className="btn2" href={sheetUrl} target="_blank" rel="noopener noreferrer">
            Open in Google Sheets
          </a>
        </div>
      </div>
    </>
  );
}
