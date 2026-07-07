/**
 * PayPal handling (section 6.2): "PayPal receipt emails are parsed for
 * the underlying merchant and filed under that merchant with a
 * `via PayPal` tag; unparseable ones fall back to a PayPal group."
 */
export interface PayPalParseResult {
  merchant: string | null;
}

const SUBJECT_PATTERNS = [/payment to (.+?)\s*$/i, /receipt from (.+?)\s*$/i];
const BODY_PATTERNS = [/(?:sent a payment of[\s\S]*?to|paid)\s+([A-Za-z0-9&.,' -]+?)\./i];

export function parsePayPalReceipt(subject: string, bodyText: string): PayPalParseResult {
  for (const re of SUBJECT_PATTERNS) {
    const m = re.exec(subject);
    if (m?.[1]) return { merchant: cleanMerchantName(m[1]) };
  }
  for (const re of BODY_PATTERNS) {
    const m = re.exec(bodyText);
    if (m?.[1]) return { merchant: cleanMerchantName(m[1]) };
  }
  return { merchant: null };
}

function cleanMerchantName(raw: string): string {
  return raw.replace(/\b(inc|ltd|llc|limited)\.?$/i, "").trim();
}

/** Formats a vendor + PayPal tag for display, matching the mockup's "via PayPal" badge. */
export function vendorWithPayPalTag(merchant: string | null): { vendor: string; tag: string | null } {
  if (merchant) return { vendor: merchant, tag: "via PayPal" };
  return { vendor: "PayPal", tag: null };
}
