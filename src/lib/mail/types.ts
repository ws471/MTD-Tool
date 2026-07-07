/**
 * Mail-layer interface (section 3): "swappable module with a documented
 * interface, because Google may tighten app-password access, and the
 * Gmail API behind OAuth is the named fallback implementation." This file
 * is that documented interface. Implementations:
 *   - ImapMailAccount (real, section 3's primary implementation)
 *   - FixtureMailAccount (offline tests, section 13)
 * A Gmail-API-behind-OAuth implementation is not built now (no live use
 * case yet, section 14.2: do not gold-plate) but would satisfy the same
 * interface.
 */

export interface MailAttachment {
  filename: string;
  contentType: string;
  data: Buffer;
}

export interface MailMessage {
  /** Stable message reference, used as transactions.source_ref (section 5.1). */
  id: string;
  from: string;
  subject: string;
  date: Date;
  bodyText: string;
  attachments: MailAttachment[];
}

export interface FetchRange {
  from: Date;
  /** Inclusive. */
  to: Date;
}

export interface MailAccount {
  /** A human-readable label for logging/UI (e.g. "will@productandbrands.com"). */
  readonly label: string;

  /**
   * Fetches every message in the given date range. The scan orchestrator
   * (section 6.2) calls this one month at a time so it can checkpoint
   * between calls; this method itself does not page or checkpoint.
   */
  fetchMessages(range: FetchRange): Promise<MailMessage[]>;
}
