import { readFileSync } from "node:fs";
import path from "node:path";
import type { FetchRange, MailAccount, MailMessage } from "./types";

interface MailFixtureJson {
  id: string;
  account: "productandbrands" | "personal";
  from: string;
  subject: string;
  date: string;
  bodyText: string;
  attachmentFile?: string;
  category: string;
  expected: {
    kept: boolean;
    isTransactional: boolean;
    vendor?: string;
    amount?: number | null;
    reason?: string;
  };
}

/**
 * Fixture-backed MailAccount (section 13): "a local IMAP test server or a
 * mocked mail layer behind the module interface, exercising the real
 * pipeline." This is the mocked-mail-layer option — every scan-pipeline
 * test in this build runs against it, never a live mailbox.
 */
export class FixtureMailAccount implements MailAccount {
  readonly label: string;
  private messages: MailMessage[];
  /** Exposed for tests that need the fixture's own expectation data. */
  readonly expectations: Map<string, MailFixtureJson["expected"] & { category: string }>;

  constructor(account: "productandbrands" | "personal", fixturesRoot: string) {
    this.label =
      account === "productandbrands" ? "will@productandbrands.com" : "will.personal@gmail.com";

    const mailboxPath = path.join(fixturesRoot, "mail", "mailbox.json");
    const all = JSON.parse(readFileSync(mailboxPath, "utf8")) as MailFixtureJson[];
    const mine = all.filter((m) => m.account === account);

    this.expectations = new Map(
      mine.map((m) => [m.id, { ...m.expected, category: m.category }]),
    );

    this.messages = mine.map((m) => ({
      id: m.id,
      from: m.from,
      subject: m.subject,
      date: new Date(m.date),
      bodyText: m.bodyText,
      attachments: m.attachmentFile
        ? [
            {
              filename: m.attachmentFile,
              contentType: "application/pdf",
              data: readFileSync(path.join(fixturesRoot, "mail", "attachments", m.attachmentFile)),
            },
          ]
        : [],
    }));
  }

  async fetchMessages(range: FetchRange): Promise<MailMessage[]> {
    return this.messages.filter((m) => m.date >= range.from && m.date <= range.to);
  }
}
