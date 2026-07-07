export default function SettingsPage() {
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
              W
            </span>
            <span>
              <b style={{ fontWeight: 500 }}>Will Soper</b>
              <br />
              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>will@productandbrands.com</span>
            </span>
            <button className="btn2" style={{ marginLeft: "auto" }} disabled title="Needs live Google OAuth">
              Sign out
            </button>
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
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <b style={{ fontWeight: 500, minWidth: 74 }} className="num">
                2025&ndash;26
              </b>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="chip sel">Annual</button>
                <button className="chip">Quarterly MTD</button>
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <b style={{ fontWeight: 500, minWidth: 74 }} className="num">
                2026&ndash;27
              </b>
              <span style={{ display: "flex", gap: 6 }}>
                <button className="chip">Annual</button>
                <button className="chip sel">Quarterly MTD</button>
              </span>
            </div>
            <button className="btn2" style={{ alignSelf: "flex-start", marginTop: 4 }} disabled>
              Add tax year
            </button>
          </div>
        </div>
        <div className="card">
          <h2>Search accounts</h2>
          <div className="one">Email accounts scanned for expenses, added with app passwords</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 13 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--sage-deep)" }} />
              will@productandbrands.com
              <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--ink-3)" }}>fixture</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--sage-deep)" }} />
              will.personal@gmail.com
              <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--ink-3)" }}>fixture</span>
            </div>
            <button className="btn2" style={{ alignSelf: "flex-start", marginTop: 4 }} disabled title="Needs live IMAP credentials">
              Add account
            </button>
          </div>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Workbook</h2>
        <div className="one">Your Google Sheet, the live database behind everything</div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          MTD Tool &middot; Will &middot; 2025&ndash;27 (in-memory dev workbook &mdash; see DECISIONS.md)
          <span style={{ marginLeft: "auto" }} />
          <button className="btn2" disabled title="Needs live Google Sheets credentials">
            Open in Google Sheets
          </button>
        </div>
      </div>
    </>
  );
}
