import { createHash } from "node:crypto";
import type { MailMessage } from "./types";
import { formatIsoDate } from "@/lib/tax/engine";

export type IsTransactional = "transactional" | "not_transactional" | "unknown";

export interface SenderFingerprint {
  senderDomainOrAddress: string;
  vendor?: string;
  isTransactional: IsTransactional;
}

export type ScanDirection = "expense" | "revenue";

export interface ExtractionTemplate {
  sender: string;
  amountLocation: string;
  dateLocation: string;
  vendorLocation: string;
  /** The resolved vendor name from the first successful (AI) parse, reused directly on repeat senders. */
  vendor: string | null;
  /** Cached from the first successful (AI) parse — see ExtractedField.direction. */
  direction: ScanDirection;
}

export interface ExtractedField {
  id: string;
  isTransactional: boolean;
  vendor: string | null;
  amount: number | null;
  currency: string;
  date: string | null; // ISO
  description: string;
  confidence: number;
  /**
   * "expense" (money the trader paid out) or "revenue" (an invoice-sent or
   * payment-received notice). Section 6.7: revenue is deliberately sourced
   * only from invoice PDFs and manual entry, never from scanned email — a
   * notice is not reliable evidence of income received on cash basis.
   * "revenue"-direction results are filtered out of `kept` by
   * runScanPipeline below and never become a transaction row (per Will,
   * 2026-07-07 — see DECISIONS.md "Email pipeline").
   */
  direction: ScanDirection;
}

/**
 * Batched AI email extraction (section 6.2 step 4, section 8: "AI always
 * batched many items per call"). Real implementation calls the Anthropic
 * API; the fake used in offline tests returns fixture-driven expected
 * results with zero network access.
 */
export interface AiEmailExtractor {
  extractBatch(
    messages: Array<{
      id: string;
      from: string;
      subject: string;
      bodyText: string;
      hasAttachment: boolean;
      /** The message's own date (ISO yyyy-mm-dd), as a fallback when the body doesn't restate it. */
      date: string;
    }>,
  ): Promise<ExtractedField[]>;
}

export type ScanAction = "kept" | "discarded";

export interface ScanLogEntry {
  messageRef: string;
  sender: string;
  /**
   * SHA-256 of the subject, never the subject itself (section 9: "the
   * body of discarded mail is never stored"). The hash is computed here,
   * at the point of the keep/discard decision, so the raw subject never
   * propagates past the pipeline into the persisted transparency log
   * (scan_log.subject_hash). Enough to spot-check "was this specific
   * message seen and why", not enough to reconstruct content.
   */
  subjectHash: string;
  action: ScanAction;
  reason: string;
}

/** section 9 privacy: only the hash of a subject is ever persisted. */
export function hashSubject(subject: string): string {
  return createHash("sha256").update(subject).digest("hex");
}

/** Builds a transparency-log entry, always hashing the subject (never storing it raw). */
function logEntry(message: MailMessage, action: ScanAction, reason: string): ScanLogEntry {
  return {
    messageRef: message.id,
    sender: message.from,
    subjectHash: hashSubject(message.subject),
    action,
    reason,
  };
}

export interface ScanResultItem {
  message: MailMessage;
  extracted: ExtractedField;
  /** Which pipeline stage produced the result, cheapest first (section 6.2). */
  stage: "sender_fingerprint_known" | "extraction_template" | "ai";
}

export interface ScanOutcome {
  kept: ScanResultItem[];
  log: ScanLogEntry[];
  newExtractionTemplates: ExtractionTemplate[];
  aiCallCount: number;
}

/**
 * Cheap heuristic bulk-mail detector (section 6.2 step 2): discards
 * obvious marketing/newsletter/social traffic before any AI call. Not
 * exhaustive by design — it only needs to catch the clear cases; anything
 * ambiguous falls through to the AI stage.
 */
export function isLikelyMarketing(message: MailMessage): boolean {
  const text = `${message.subject}\n${message.bodyText}`.toLowerCase();
  if (/unsubscribe|view (this|in browser)/i.test(text)) return true;

  // Standalone (no unsubscribe text needed) only for prefixes that
  // specifically imply promotional content. "no-reply"/"hello" were
  // dropped from this list — found live: no-reply@ is an extremely common
  // *transactional* sender pattern too (e.g. no-reply@spotify.com sending
  // a genuine payment receipt), so using it as a standalone marketing
  // signal produced false positives on real receipts. Every fixture
  // marketing message already has "unsubscribe" text and is still caught
  // by the check above; this list only needs to catch marketing that
  // lacks that text.
  const localPart = (message.from.split("@")[0] ?? "").toLowerCase();
  return /^(newsletter|updates?|digest|offers?|news|deals|marketing|promo)/.test(localPart);
}

function domainOf(address: string): string {
  return address.split("@")[1]?.toLowerCase() ?? address.toLowerCase();
}

/**
 * Runs the four-stage pipeline (section 6.2) over one batch of messages
 * (a single month for one account, per the scan mechanics). Never lets
 * one message's AI failure abort the batch (section 8): if the AI
 * extractor throws, every message that reached that stage is logged as
 * discarded with reason "ai_extraction_failed" rather than kept with
 * fabricated data.
 */
export async function runScanPipeline(
  messages: MailMessage[],
  fingerprints: SenderFingerprint[],
  templates: ExtractionTemplate[],
  ai: AiEmailExtractor,
): Promise<ScanOutcome> {
  const fingerprintByAddr = new Map(fingerprints.map((f) => [f.senderDomainOrAddress.toLowerCase(), f]));
  const templateBySender = new Map(templates.map((t) => [t.sender.toLowerCase(), t]));

  const kept: ScanResultItem[] = [];
  const log: ScanLogEntry[] = [];
  const newExtractionTemplates: ExtractionTemplate[] = [];
  const forAi: MailMessage[] = [];

  for (const message of messages) {
    const fromLower = message.from.toLowerCase();
    const domain = domainOf(message.from);

    // Stage 1: known non-transactional sender — skip without AI.
    const fp = fingerprintByAddr.get(fromLower) ?? fingerprintByAddr.get(domain);
    if (fp && fp.isTransactional === "not_transactional") {
      log.push(logEntry(message, "discarded", "known_non_transactional_sender"));
      continue;
    }

    // Stage 2: cheap bulk-mail heuristics.
    if (isLikelyMarketing(message)) {
      log.push(logEntry(message, "discarded", "marketing"));
      continue;
    }

    // Stage 3: known sender with an extraction template — parse locally.
    const template = templateBySender.get(fromLower) ?? templateBySender.get(domain);
    if (template) {
      const extracted = extractWithTemplate(message, template);
      if (extracted.direction === "revenue") {
        log.push(logEntry(message, "discarded", "revenue notice, excluded"));
        continue;
      }
      kept.push({ message, extracted, stage: "extraction_template" });
      log.push(logEntry(message, "kept", "extraction_template"));
      continue;
    }

    // Stage 4: unresolved — batch to AI.
    forAi.push(message);
  }

  let aiCallCount = 0;
  if (forAi.length > 0) {
    aiCallCount = 1; // one batched call regardless of forAi.length (section 8)

    // Only the network call itself is wrapped for failure-tolerance
    // (section 8: "if the AI extractor throws, every message ... falls
    // back to manual with a flag"). Result processing below is pure and
    // synchronous, so a bug there should surface as a real error, not be
    // silently absorbed as an "AI failure".
    let results: Awaited<ReturnType<AiEmailExtractor["extractBatch"]>> | null = null;
    try {
      results = await ai.extractBatch(
        forAi.map((m) => ({
          id: m.id,
          from: m.from,
          subject: m.subject,
          bodyText: m.bodyText,
          hasAttachment: m.attachments.length > 0,
          date: formatIsoDate(m.date),
        })),
      );
    } catch {
      for (const message of forAi) {
        log.push(logEntry(message, "discarded", "ai_extraction_failed"));
      }
    }

    if (results) {
      const byId = new Map(results.map((r) => [r.id, r]));

      for (const message of forAi) {
        const fromLower = message.from.toLowerCase();
        const extracted = byId.get(message.id);
        if (!extracted) {
          log.push(logEntry(message, "discarded", "ai_no_result"));
          continue;
        }
        if (!extracted.isTransactional) {
          log.push(logEntry(message, "discarded", "ai_not_transactional"));
          continue;
        }

        // A successful parse of a new sender writes an extraction template
        // (section 6.2 step 4) — first-parse fields become the template's
        // field locations, so a repeat message from this sender skips AI.
        // Learned regardless of direction below: a revenue-notice sender
        // (e.g. our own invoicing address) should also be cheaply filtered
        // on repeat, not re-sent to AI every time.
        if (!templateBySender.has(fromLower)) {
          const newTemplate: ExtractionTemplate = {
            sender: fromLower,
            amountLocation: "body",
            dateLocation: "header",
            vendorLocation: extracted.vendor ? "ai_extracted" : "subject",
            vendor: extracted.vendor,
            direction: extracted.direction,
          };
          newExtractionTemplates.push(newTemplate);
          templateBySender.set(fromLower, newTemplate);
        }

        // Revenue-direction results are never kept as expense transactions
        // (section 6.7 — revenue comes only from invoice PDFs and manual
        // entry; a scanned notice is not reliable evidence of income
        // received on cash basis). Logged so there's a record it was seen
        // (section 9), per Will, 2026-07-07 — see DECISIONS.md.
        if (extracted.direction === "revenue") {
          log.push(logEntry(message, "discarded", "revenue notice, excluded"));
          continue;
        }

        kept.push({ message, extracted, stage: "ai" });
        log.push(logEntry(message, "kept", "ai"));
      }
    }
  }

  return { kept, log, newExtractionTemplates, aiCallCount };
}

/**
 * Local (no-AI) extraction for a message whose sender already has an
 * extraction template. Vendor comes straight from the template (cached
 * from the sender's first AI parse — section 6.2 step 4). Amount uses a
 * simple pattern scan sufficient for the fixture set; a real
 * implementation would apply the template's other field-location hints
 * to the message body (see DECISIONS.md).
 *
 * Prefers an amount on the same line as "total" (e.g. "Order total: GBP
 * 34.30") over the first GBP/£ amount anywhere in the body — found live:
 * a multi-line-item order confirmation lists each line item's price
 * before the total, and the naive first-match picked the first line
 * item's amount instead of the order's actual total (msg_amazon_order_
 * 204777: matched £21.50, the digital calipers, not the £34.30 total).
 * Falls back to the first amount anywhere when no "total" line exists
 * (single-amount receipts, e.g. Anthropic's "payment of GBP 18.00").
 */
function extractAmount(bodyText: string): number | null {
  const totalMatch = /total[^\n]*?(?:GBP|£)\s?([\d,]+\.\d{2})/i.exec(bodyText);
  const amountMatch = totalMatch ?? /(?:GBP|£)\s?([\d,]+\.\d{2})/i.exec(bodyText);
  return amountMatch?.[1] ? Number(amountMatch[1].replace(/,/g, "")) : null;
}

function extractWithTemplate(message: MailMessage, template: ExtractionTemplate): ExtractedField {
  const amount = extractAmount(message.bodyText);
  return {
    id: message.id,
    isTransactional: true,
    vendor: template.vendor,
    amount,
    currency: "GBP",
    date: formatIsoDate(message.date),
    description: message.subject,
    confidence: 0.9,
    direction: template.direction,
  };
}
