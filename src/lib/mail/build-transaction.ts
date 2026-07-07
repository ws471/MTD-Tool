import type { ScanResultItem } from "./pipeline";
import type { NewTransactionInput } from "@/lib/workbook/rows";
import { parsePayPalReceipt, vendorWithPayPalTag } from "@/lib/aggregator/paypal";
import { formatIsoDate } from "@/lib/tax/engine";

/**
 * Converts one kept scan result into a NewTransactionInput, ready for
 * dedupeBySourceRef + buildTransactionRow (section 6.2). Applies PayPal
 * merchant resolution (section 6.2) whenever the sender is PayPal, since
 * that's the only reliable signal that a message needs it — the AI/
 * template extraction stages don't know about the "via PayPal" tag.
 */
export function buildTransactionFromScanResult(item: ScanResultItem): NewTransactionInput {
  const { message, extracted } = item;
  const isPayPal = /paypal/i.test(message.from);

  let vendor = extracted.vendor ?? message.from;
  let description = extracted.description || message.subject;

  if (isPayPal) {
    const { merchant } = parsePayPalReceipt(message.subject, message.bodyText);
    const tagged = vendorWithPayPalTag(merchant);
    vendor = tagged.vendor;
    if (tagged.tag) description = `${description} (${tagged.tag})`;
  }

  const date = extracted.date ?? formatIsoDate(message.date);

  return {
    date,
    description,
    vendor,
    amount: extracted.amount === null ? "" : extracted.amount.toFixed(2),
    currency: extracted.currency || "GBP",
    source: "email",
    source_ref: message.id,
    status: "unprocessed",
    sa103_box: "",
    needs_review: extracted.amount === null ? "TRUE" : "FALSE",
    review_notes: extracted.amount === null ? "Amount not stated in email" : "",
    dup_group: "",
    dup_primary: "",
    classifier: item.stage === "ai" ? "ai" : "",
  };
}
