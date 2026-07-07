import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { FetchRange, MailAccount, MailMessage } from "./types";

export interface ImapCredentials {
  host: string;
  port: number;
  user: string;
  /** Decrypted app password (section 3: stored encrypted in Postgres, decrypted at use). */
  appPassword: string;
}

/**
 * Real MailAccount implementation over IMAP with a Google app password
 * (section 3). Not exercised in the offline build phase — see
 * DECISIONS.md. Read-only (section 9: "Mail access is read-only").
 */
export class ImapMailAccount implements MailAccount {
  readonly label: string;

  constructor(private credentials: ImapCredentials) {
    this.label = credentials.user;
  }

  async fetchMessages(range: FetchRange): Promise<MailMessage[]> {
    const client = new ImapFlow({
      host: this.credentials.host,
      port: this.credentials.port,
      secure: true,
      auth: { user: this.credentials.user, pass: this.credentials.appPassword },
      logger: false,
    });

    await client.connect();
    const messages: MailMessage[] = [];
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        for await (const msg of client.fetch(
          { since: range.from, before: addDay(range.to) },
          { source: true, uid: true },
        )) {
          if (!msg.source) continue;
          const parsed = await simpleParser(msg.source);
          messages.push({
            id: `imap_${this.credentials.user}_${msg.uid}`,
            from: parsed.from?.text ?? "",
            subject: parsed.subject ?? "",
            date: parsed.date ?? new Date(),
            bodyText: parsed.text ?? "",
            attachments: (parsed.attachments ?? [])
              .filter((a) => a.contentType === "application/pdf")
              .map((a) => ({ filename: a.filename ?? "attachment.pdf", contentType: a.contentType, data: a.content })),
          });
        }
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
    return messages;
  }
}

function addDay(d: Date): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  return next;
}
