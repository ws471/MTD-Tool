"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { addSearchAccountAction, removeSearchAccountAction } from "@/lib/app/actions";

interface Account {
  id: string;
  email: string;
  status: "active" | "error" | "disabled";
}

/**
 * Search-accounts card (section 4.2, 6.10): connect an email + app
 * password, with on-screen instructions for generating a Google app
 * password, and remove connected accounts. Adding the first one is what
 * unlocks the email scan on Import.
 */
export function SettingsSearchAccounts({ accounts }: { accounts: Account[] }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      const result = await addSearchAccountAction(email, appPassword);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setEmail("");
      setAppPassword("");
      setAdding(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    try {
      await removeSearchAccountAction(id);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>Search accounts</h2>
      <div className="one">Email accounts scanned for expenses, added with app passwords</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 13 }}>
        {accounts.length === 0 && !adding && (
          <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>No search accounts connected yet.</div>
        )}
        {accounts.map((a) => (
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
            <button
              className="btn2"
              style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 11.5 }}
              onClick={() => remove(a.id)}
              disabled={busy}
            >
              Remove
            </button>
          </div>
        ))}

        {adding ? (
          <div
            style={{
              marginTop: 4,
              padding: 14,
              borderRadius: 12,
              background: "var(--card-2)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div>
              <label className="f">Email address</label>
              <input
                className="inp"
                type="email"
                placeholder="you@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="f">App password</label>
              <input
                className="inp"
                type="password"
                placeholder="16-character app password"
                value={appPassword}
                onChange={(e) => setAppPassword(e.target.value)}
              />
            </div>
            <div style={{ fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.6 }}>
              This is <b>not</b> your normal password. In your Google Account, go to Security &rarr; 2-Step
              Verification &rarr; App passwords, create one for &ldquo;Mail&rdquo;, and paste the 16-character code
              here. It is stored encrypted and used only to read mail.{" "}
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "var(--sage-ink)", textDecoration: "underline" }}
              >
                Open Google App passwords
              </a>
            </div>
            {error && <div style={{ color: "var(--err)", fontSize: 12.5 }}>{error}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" onClick={submit} disabled={busy || !email || !appPassword}>
                {busy ? "Connecting…" : "Connect"}
              </button>
              <button
                className="btn2"
                onClick={() => {
                  setAdding(false);
                  setError(null);
                }}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button className="btn2" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={() => setAdding(true)}>
            Add account
          </button>
        )}
      </div>
    </div>
  );
}
