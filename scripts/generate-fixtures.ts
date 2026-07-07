/**
 * Generates the fixture set (brief section 13): deterministic, committed
 * to the repo. No randomness anywhere in this file — every array below is
 * fixed, so re-running this script produces byte-identical output.
 *
 * Run with: npm run fixtures:generate
 */
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const ROOT = path.resolve(import.meta.dirname, "..");
const FIXTURES = path.join(ROOT, "fixtures");

// ---------------------------------------------------------------------------
// Shared vendor data. Reused across CSV rows, email fixtures, and the
// expected-outcome tables so every cross-reference (duplicates, aggregator
// joins, vendor rules) is deterministic and internally consistent.

interface Line {
  date: string; // ISO yyyy-mm-dd
  description: string;
  amount: number | null; // null = the deliberate no-amount case
  personal: boolean;
}

// Six fixed months of recurring business software subscriptions.
const MONTHS_2526 = ["2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01"];
const MONTHS_2627 = ["2026-05", "2026-06"];

function monthly(day: string, desc: string, amount: number, months: string[]): Line[] {
  return months.map((m) => ({ date: `${m}-${day}`, description: desc, amount, personal: false }));
}

// --- Amex-like (business card): recurring software + one-off business spend ---
const amexLines: Line[] = [
  ...monthly("18", "ADOBE SYSTEMS", 59.0, MONTHS_2526),
  ...monthly("18", "ADOBE SYSTEMS", 59.0, MONTHS_2627),
  ...monthly("22", "CLAUDE.AI SUBSCRIPTION", 18.0, MONTHS_2526),
  ...monthly("22", "CLAUDE.AI SUBSCRIPTION", 18.0, MONTHS_2627),
  ...monthly("27", "VERCEL INC", 16.0, MONTHS_2526),
  ...monthly("27", "VERCEL INC", 16.0, MONTHS_2627),
  { date: "2025-08-05", description: "AMAZON.CO.UK", amount: 37.99, personal: false }, // HDMI cable + stand, order 204-556
  { date: "2025-09-14", description: "AMAZON.CO.UK", amount: 34.3, personal: false }, // multi-item order 204-777
  { date: "2025-10-02", description: "AMAZON.CO.UK", amount: 64.99, personal: true }, // Lego Technic set, order 204-401
  { date: "2025-08-19", description: "OSH CUT LLC", amount: 148.8, personal: false },
  { date: "2025-09-03", description: "SHELL NOVA GORICA", amount: 71.4, personal: false },
  { date: "2025-11-06", description: "SHELL SERVICE STATION", amount: 58.2, personal: false },
  { date: "2025-08-08", description: "PAYPAL *MIDJOURNEY", amount: 23.5, personal: false }, // duplicate pair with email
  { date: "2025-09-08", description: "PAYPAL *MIDJOURNEY", amount: 23.5, personal: false },
  { date: "2025-10-08", description: "PAYPAL *MIDJOURNEY", amount: 23.5, personal: false },
  { date: "2025-08-25", description: "FOSHAN HOMELIVE", amount: 186.0, personal: false },
  { date: "2025-12-11", description: "AMAZON.CO.UK", amount: 12.8, personal: false }, // M3 fasteners, order 204-322
  { date: "2026-01-15", description: "AMAZON PRIME MEMBERSHIP", amount: 8.99, personal: true },
  { date: "2025-11-20", description: "SCREWFIX DIRECT", amount: 42.1, personal: false },
  { date: "2025-12-19", description: "SCREWFIX DIRECT", amount: 67.35, personal: false },
  { date: "2026-01-09", description: "TESCO STORES", amount: 41.6, personal: true },
  ...monthly("30", "NETFLIX.COM", 10.99, [...MONTHS_2526, ...MONTHS_2627]),
  ...monthly("13", "AMAZON PRIME MEMBERSHIP", 8.99, MONTHS_2627),
  { date: "2025-08-28", description: "M AND S FOOD", amount: 18.4, personal: true },
  { date: "2025-09-28", description: "M AND S FOOD", amount: 22.1, personal: true },
  { date: "2025-10-28", description: "M AND S FOOD", amount: 15.75, personal: true },
  { date: "2025-08-16", description: "TRAINLINE.COM", amount: 64.5, personal: false },
  { date: "2025-10-16", description: "TRAINLINE.COM", amount: 58.2, personal: false },
  { date: "2025-12-16", description: "TRAINLINE.COM", amount: 71.0, personal: false },
  { date: "2025-09-24", description: "OSH CUT LLC", amount: 55.6, personal: false },
  { date: "2025-11-24", description: "OSH CUT LLC", amount: 118.9, personal: false },
  { date: "2026-01-24", description: "OSH CUT LLC", amount: 44.2, personal: false },
  { date: "2025-08-06", description: "WWW.RS-ONLINE.COM", amount: 33.6, personal: false },
  { date: "2025-10-06", description: "WWW.RS-ONLINE.COM", amount: 27.1, personal: false },
  { date: "2025-12-06", description: "WWW.RS-ONLINE.COM", amount: 41.85, personal: false },
];

// --- Barclaycard-like (mixed card): different header layout, includes the no-amount row ---
const barclaycardLines: Line[] = [
  ...monthly("11", "OSH CUT", 96.2, ["2025-09", "2025-10"]),
  { date: "2025-08-14", description: "SCREWFIX", amount: 12.4, personal: false },
  { date: "2025-09-21", description: "AMAZON UK MARKETPLACE", amount: 21.5, personal: false }, // digital calipers, part of multi-item order 204-777 email
  { date: "2025-08-30", description: "SAINSBURYS S/MKT", amount: 54.12, personal: true },
  { date: "2025-09-30", description: "SAINSBURYS S/MKT", amount: 61.03, personal: true },
  { date: "2025-10-30", description: "SAINSBURYS S/MKT", amount: 48.9, personal: true },
  { date: "2025-08-02", description: "SPOTIFY", amount: 11.99, personal: true },
  { date: "2025-09-02", description: "SPOTIFY", amount: 11.99, personal: true },
  { date: "2025-10-02", description: "SPOTIFY", amount: 11.99, personal: true },
  { date: "2025-11-02", description: "SPOTIFY", amount: 11.99, personal: true },
  { date: "2025-08-17", description: "COSTA COFFEE", amount: 4.65, personal: true },
  { date: "2025-09-05", description: "COSTA COFFEE", amount: 3.85, personal: true },
  { date: "2025-08-21", description: "TFL TRAVEL CHARGE", amount: 8.9, personal: true },
  { date: "2025-09-21", description: "TFL TRAVEL CHARGE", amount: 6.6, personal: true },
  { date: "2025-10-21", description: "TFL TRAVEL CHARGE", amount: 7.4, personal: true },
  { date: "2025-11-18", description: "SHELL", amount: 66.5, personal: false },
  { date: "2025-12-02", description: "PENDING AUTH - CARD VERIFICATION", amount: null, personal: false }, // deliberate no-amount case
  { date: "2025-10-14", description: "OSH CUT", amount: 210.0, personal: false },
  { date: "2025-11-14", description: "OSH CUT", amount: 88.4, personal: false },
  { date: "2026-01-06", description: "AMAZON UK MARKETPLACE", amount: 15.25, personal: true },
  { date: "2026-02-11", description: "SCREWFIX", amount: 29.99, personal: false },
  ...monthly("23", "AMAZON PRIME VIDEO", 5.99, MONTHS_2526),
  { date: "2025-08-28", description: "BOOTS PHARMACY", amount: 11.4, personal: true },
  { date: "2025-09-28", description: "BOOTS PHARMACY", amount: 8.6, personal: true },
  { date: "2025-08-09", description: "WAITROSE", amount: 44.3, personal: true },
  { date: "2025-09-09", description: "WAITROSE", amount: 51.9, personal: true },
  { date: "2025-10-09", description: "WAITROSE", amount: 38.15, personal: true },
  { date: "2025-11-09", description: "WAITROSE", amount: 47.6, personal: true },
  { date: "2025-08-24", description: "SCREWFIX", amount: 19.8, personal: false },
  { date: "2025-09-24", description: "SCREWFIX", amount: 33.2, personal: false },
  { date: "2025-10-24", description: "SCREWFIX", amount: 27.5, personal: false },
  ...monthly("19", "COSTA COFFEE", 4.2, MONTHS_2526),
  ...monthly("26", "PRET A MANGER", 7.85, MONTHS_2526),
  { date: "2025-08-12", description: "OSH CUT", amount: 63.4, personal: false },
  { date: "2025-10-12", description: "OSH CUT", amount: 91.2, personal: false },
];

// --- Starling-like (current account): sign is negative for spend, positive
// for incoming. Includes credits and an internal transfer, both of which
// must be excluded on import (section 6.3, test 12.2).
interface StarlingLine {
  date: string;
  counterParty: string;
  reference: string;
  type: "TRANSACTION" | "TRANSFER";
  amount: number; // negative = spend, positive = incoming
  personal: boolean;
}
const starlingLines: StarlingLine[] = [
  ...MONTHS_2526.map((m) => ({
    date: `${m}-05`,
    counterParty: "TESCO STORES",
    reference: "Weekly shop",
    type: "TRANSACTION" as const,
    amount: -78.44,
    personal: true,
  })),
  ...MONTHS_2526.map((m) => ({
    date: `${m}-12`,
    counterParty: "TESCO STORES",
    reference: "Weekly shop",
    type: "TRANSACTION" as const,
    amount: -62.1,
    personal: true,
  })),
  { date: "2025-08-08", counterParty: "SCREWFIX", reference: "Workshop fixings", type: "TRANSACTION", amount: -42.1, personal: false },
  { date: "2025-09-15", counterParty: "SHELL", reference: "Fuel", type: "TRANSACTION", amount: -71.4, personal: false },
  { date: "2025-10-22", counterParty: "SHELL", reference: "Fuel", type: "TRANSACTION", amount: -84.2, personal: false },
  { date: "2025-08-11", counterParty: "NETFLIX.COM", reference: "Subscription", type: "TRANSACTION", amount: -10.99, personal: true },
  { date: "2025-09-11", counterParty: "NETFLIX.COM", reference: "Subscription", type: "TRANSACTION", amount: -10.99, personal: true },
  { date: "2025-08-19", counterParty: "PICKLETILE LTD", reference: "PB-2025-011", type: "TRANSACTION", amount: 3800.0, personal: false }, // incoming — invoice payment, still excluded from CSV import (revenue comes from the invoice flow, not statements)
  { date: "2025-09-01", counterParty: "SAVINGS POT", reference: "Transfer to savings", type: "TRANSFER", amount: -500.0, personal: false }, // internal transfer — must be excluded
  { date: "2025-10-01", counterParty: "SAVINGS POT", reference: "Transfer to savings", type: "TRANSFER", amount: -500.0, personal: false },
  { date: "2025-11-01", counterParty: "SAVINGS POT", reference: "Transfer from savings", type: "TRANSFER", amount: 500.0, personal: false },
  { date: "2025-11-25", counterParty: "HMRC", reference: "Savings interest", type: "TRANSACTION", amount: 34.9, personal: false }, // incoming, excluded from statement import (interest is entered via Revenue)
  ...MONTHS_2526.map((m) => ({
    date: `${m}-27`,
    counterParty: "SCREWFIX",
    reference: "Materials",
    type: "TRANSACTION" as const,
    amount: -18.6,
    personal: false,
  })),
  { date: "2025-08-04", counterParty: "COSTA COFFEE", reference: "", type: "TRANSACTION", amount: -4.1, personal: true },
  { date: "2025-09-04", counterParty: "COSTA COFFEE", reference: "", type: "TRANSACTION", amount: -3.6, personal: true },
  { date: "2025-08-14", counterParty: "SPOTIFY", reference: "", type: "TRANSACTION", amount: -11.99, personal: true },
  { date: "2025-09-14", counterParty: "SPOTIFY", reference: "", type: "TRANSACTION", amount: -11.99, personal: true },
  { date: "2025-08-28", counterParty: "TFL TRAVEL", reference: "", type: "TRANSACTION", amount: -9.2, personal: true },
  { date: "2025-09-28", counterParty: "TFL TRAVEL", reference: "", type: "TRANSACTION", amount: -6.4, personal: true },
  ...MONTHS_2526.map((m) => ({
    date: `${m}-18`,
    counterParty: "TFL TRAVEL",
    reference: "",
    type: "TRANSACTION" as const,
    amount: -8.1,
    personal: true,
  })),
  ...MONTHS_2526.map((m) => ({
    date: `${m}-21`,
    counterParty: "BOOTS PHARMACY",
    reference: "",
    type: "TRANSACTION" as const,
    amount: -6.5,
    personal: true,
  })),
  { date: "2025-08-13", counterParty: "OSH CUT", reference: "Materials", type: "TRANSACTION", amount: -74.2, personal: false },
  { date: "2025-09-13", counterParty: "OSH CUT", reference: "Materials", type: "TRANSACTION", amount: -39.6, personal: false },
  { date: "2025-10-13", counterParty: "OSH CUT", reference: "Materials", type: "TRANSACTION", amount: -112.4, personal: false },
  ...MONTHS_2526.map((m) => ({
    date: `${m}-16`,
    counterParty: "SPOTIFY",
    reference: "",
    type: "TRANSACTION" as const,
    amount: -11.99,
    personal: true,
  })),
  ...MONTHS_2526.map((m) => ({
    date: `${m}-23`,
    counterParty: "WAITROSE",
    reference: "",
    type: "TRANSACTION" as const,
    amount: -46.2,
    personal: true,
  })),
];

// ---------------------------------------------------------------------------
// CSV writers

function csvEscape(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function ddMonYyyy(iso: string): string {
  const [y, m, d] = iso.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[Number(m) - 1]} ${y}`;
}

function writeAmexCsv(): void {
  const rows = ["Date,Description,Amount"];
  for (const l of amexLines) {
    rows.push([ddmmyyyy(l.date), csvEscape(l.description), l.amount === null ? "" : l.amount.toFixed(2)].join(","));
  }
  writeFileSync(path.join(FIXTURES, "csv", "amex-like.csv"), rows.join("\n") + "\n", "utf8");
}

function writeBarclaycardCsv(): void {
  const rows = ["Transaction Date,Merchant,Amount (GBP)"];
  for (const l of barclaycardLines) {
    rows.push([ddMonYyyy(l.date), csvEscape(l.description), l.amount === null ? "" : l.amount.toFixed(2)].join(","));
  }
  writeFileSync(path.join(FIXTURES, "csv", "barclaycard-like.csv"), rows.join("\n") + "\n", "utf8");
}

function writeStarlingCsv(): void {
  const rows = ["Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP)"];
  let balance = 4200.0;
  for (const l of starlingLines) {
    balance += l.amount;
    rows.push(
      [l.date, csvEscape(l.counterParty), csvEscape(l.reference), l.type, l.amount.toFixed(2), balance.toFixed(2)].join(","),
    );
  }
  writeFileSync(path.join(FIXTURES, "csv", "starling-like.csv"), rows.join("\n") + "\n", "utf8");
}

// ---------------------------------------------------------------------------
// Expected-outcome table for CSV import (section 13, test 12.2)

interface ExpectedCsvRow {
  source_ref: string;
  date: string;
  vendor_contains: string;
  amount: number | null;
  expectedPersonal: boolean;
  excluded: boolean;
  excludeReason?: string;
}

function buildExpectedCsvImport() {
  const amex: ExpectedCsvRow[] = amexLines.map((l, i) => ({
    source_ref: `amex-like.csv:${i + 1}`,
    date: l.date,
    vendor_contains: l.description,
    amount: l.amount,
    expectedPersonal: l.personal,
    excluded: false,
  }));
  const barclaycard: ExpectedCsvRow[] = barclaycardLines.map((l, i) => ({
    source_ref: `barclaycard-like.csv:${i + 1}`,
    date: l.date,
    vendor_contains: l.description,
    amount: l.amount,
    expectedPersonal: l.personal,
    excluded: false,
  }));
  const starling: ExpectedCsvRow[] = starlingLines.map((l, i) => ({
    source_ref: `starling-like.csv:${i + 1}`,
    date: l.date,
    vendor_contains: l.counterParty,
    amount: l.amount < 0 ? Math.abs(l.amount) : l.amount,
    expectedPersonal: l.personal,
    excluded: l.amount > 0 || l.type === "TRANSFER",
    excludeReason: l.type === "TRANSFER" ? "internal_transfer" : l.amount > 0 ? "credit" : undefined,
  }));

  return {
    "amex-like.csv": { signConvention: "debits_positive", rows: amex },
    "barclaycard-like.csv": { signConvention: "debits_positive", rows: barclaycard },
    "starling-like.csv": {
      signConvention: "debits_negative",
      rows: starling,
      expectedImportedCount: starling.filter((r) => !r.excluded).length,
      expectedExcludedCount: starling.filter((r) => r.excluded).length,
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture mailbox (section 13, 6.2, 6.4)

interface MailFixture {
  id: string;
  account: "productandbrands" | "personal";
  from: string;
  subject: string;
  date: string; // ISO datetime
  bodyText: string;
  attachmentFile?: string; // relative path under fixtures/mail/attachments/
  category:
    | "receipt"
    | "order_confirmation"
    | "paypal_receipt"
    | "marketing"
    | "freight_no_amount"
    | "invoice_notice";
  expected: {
    kept: boolean;
    isTransactional: boolean;
    vendor?: string;
    amount?: number | null;
    reason?: string; // discard reason when kept === false
  };
}

const mailbox: MailFixture[] = [
  // --- Anthropic receipts: same sender repeats, for the "known sender
  // classifies without a second AI call" milestone-5 assertion ---
  {
    id: "msg_anthropic_2025_08",
    account: "productandbrands",
    from: "billing@anthropic.com",
    subject: "Your Claude Pro receipt",
    date: "2025-08-22T09:03:00Z",
    bodyText: "Thanks for your payment of GBP 18.00 for Claude Pro subscription, billed monthly.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Anthropic", amount: 18.0 },
  },
  {
    id: "msg_anthropic_2025_09",
    account: "productandbrands",
    from: "billing@anthropic.com",
    subject: "Your Claude Pro receipt",
    date: "2025-09-22T09:03:00Z",
    bodyText: "Thanks for your payment of GBP 18.00 for Claude Pro subscription, billed monthly.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Anthropic", amount: 18.0 },
  },
  {
    id: "msg_anthropic_2025_10",
    account: "productandbrands",
    from: "billing@anthropic.com",
    subject: "Your Claude Pro receipt",
    date: "2025-10-22T09:03:00Z",
    bodyText: "Thanks for your payment of GBP 18.00 for Claude Pro subscription, billed monthly.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Anthropic", amount: 18.0 },
  },

  // --- Adobe: duplicate pair with the Amex card line (2025-08-18) ---
  {
    id: "msg_adobe_2025_08",
    account: "productandbrands",
    from: "message@adobe.com",
    subject: "Your Creative Cloud receipt",
    date: "2025-08-18T14:00:00Z",
    bodyText: "Your Creative Cloud All Apps subscription payment of GBP 59.00 was successful.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Adobe", amount: 59.0 },
  },

  // --- Midjourney via PayPal: duplicate pair with the PayPal-funded card lines ---
  {
    id: "msg_midjourney_paypal_2025_08",
    account: "productandbrands",
    from: "service@paypal.co.uk",
    subject: "Receipt for your payment to Midjourney Inc",
    date: "2025-08-08T11:20:00Z",
    bodyText: "You sent a payment of GBP 23.50 GBP to Midjourney Inc. This transaction will appear as PAYPAL *MIDJOURNEY.",
    category: "paypal_receipt",
    expected: { kept: true, isTransactional: true, vendor: "Midjourney", amount: 23.5 },
  },
  {
    id: "msg_midjourney_paypal_2025_09",
    account: "productandbrands",
    from: "service@paypal.co.uk",
    subject: "Receipt for your payment to Midjourney Inc",
    date: "2025-09-08T11:20:00Z",
    bodyText: "You sent a payment of GBP 23.50 GBP to Midjourney Inc. This transaction will appear as PAYPAL *MIDJOURNEY.",
    category: "paypal_receipt",
    expected: { kept: true, isTransactional: true, vendor: "Midjourney", amount: 23.5 },
  },

  // --- Amazon order confirmations: aggregator module fixtures (section 6.4) ---
  {
    id: "msg_amazon_order_204556",
    account: "productandbrands",
    from: "auto-confirm@amazon.co.uk",
    subject: "Your Amazon.co.uk order #204-556 has shipped",
    date: "2025-08-05T16:45:00Z",
    bodyText: "Order #204-556\n1 x HDMI cable + stand - GBP 37.99\nOrder total: GBP 37.99",
    category: "order_confirmation",
    expected: { kept: true, isTransactional: true, vendor: "Amazon", amount: 37.99 },
  },
  {
    id: "msg_amazon_order_204777",
    account: "productandbrands",
    from: "auto-confirm@amazon.co.uk",
    subject: "Your Amazon.co.uk order #204-777 has shipped",
    date: "2025-09-14T10:12:00Z",
    bodyText:
      "Order #204-777\n1 x Digital calipers - GBP 21.50\n1 x M3 fastener assortment - GBP 12.80\nOrder total: GBP 34.30",
    category: "order_confirmation",
    expected: { kept: true, isTransactional: true, vendor: "Amazon", amount: 34.3 },
  },
  {
    id: "msg_amazon_order_204401",
    account: "productandbrands",
    from: "auto-confirm@amazon.co.uk",
    subject: "Your Amazon.co.uk order #204-401 has shipped",
    date: "2025-10-02T08:30:00Z",
    bodyText: "Order #204-401\n1 x Lego Technic set - GBP 64.99\nOrder total: GBP 64.99",
    category: "order_confirmation",
    expected: { kept: true, isTransactional: true, vendor: "Amazon", amount: 64.99 },
  },

  // --- Foshan Homelive: the no-stated-amount freight case (section 13) ---
  {
    id: "msg_foshan_freight",
    account: "productandbrands",
    from: "sales@foshan-homelive.example.com",
    subject: "Freight quote for your balustrade sample order",
    date: "2025-08-25T07:15:00Z",
    bodyText:
      "Hello, please find attached our freight quotation for your sample order. Final invoice amount will follow once the carrier confirms weight.",
    category: "freight_no_amount",
    expected: { kept: true, isTransactional: true, vendor: "Foshan Homelive", amount: null },
  },

  // --- OSH Cut: PDF-attachment receipt ---
  {
    id: "msg_oshcut_receipt",
    account: "productandbrands",
    from: "orders@oshcut.com",
    subject: "Your OSH Cut order is complete",
    date: "2025-08-19T13:00:00Z",
    bodyText: "Your parts have shipped. Invoice attached.",
    attachmentFile: "oshcut-receipt.pdf",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "OSH Cut", amount: 148.8 },
  },

  // --- Marketing / newsletters to be discarded (zero must be kept, milestone 5) ---
  ...([
    ["marketing1", "newsletter@screwfix.com", "This week's workshop deals"],
    ["marketing2", "news@amazon.co.uk", "Deals just for you, Will"],
    ["marketing3", "no-reply@netflix.com", "New this month on Netflix"],
    ["marketing4", "hello@spotify.com", "Your 2025 Wrapped is here"],
    ["marketing5", "updates@adobe.com", "New features in Creative Cloud"],
    ["marketing6", "team@vercel.com", "Vercel Ship: what's new"],
    ["marketing7", "newsletter@tesco.com", "Clubcard prices this week"],
    ["marketing8", "no-reply@linkedin.com", "5 people viewed your profile"],
    ["marketing9", "digest@anthropic.com", "What we shipped this month"],
    ["marketing10", "offers@costa.co.uk", "Free coffee with the app"],
  ] as const).map(([id, from, subject]) => ({
    id: `msg_${id}`,
    account: "productandbrands" as const,
    from,
    subject,
    date: "2025-09-10T09:00:00Z",
    bodyText: "Unsubscribe at the bottom of this email. View in browser.",
    category: "marketing" as const,
    expected: { kept: false, isTransactional: false, reason: "marketing" },
  })),

  // --- Personal account traffic: mix of receipts and marketing ---
  {
    id: "msg_personal_netflix",
    account: "personal",
    from: "info@account.netflix.com",
    subject: "Your Netflix payment confirmation",
    date: "2025-08-11T06:00:00Z",
    bodyText: "Your payment of GBP 10.99 was successful.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Netflix", amount: 10.99 },
  },
  {
    id: "msg_personal_spotify",
    account: "personal",
    from: "no-reply@spotify.com",
    subject: "Receipt from Spotify",
    date: "2025-08-14T07:00:00Z",
    bodyText: "You were charged GBP 11.99 for your Premium subscription.",
    category: "receipt",
    expected: { kept: true, isTransactional: true, vendor: "Spotify", amount: 11.99 },
  },
  ...([
    ["personal_marketing1", "deals@boots.com", "3 for 2 on selected lines"],
    ["personal_marketing2", "hello@waitrose.com", "This week's recipes"],
    ["personal_marketing3", "no-reply@bbc.co.uk", "Your weekly digest"],
    ["personal_marketing4", "news@gumtree.com", "New listings near you"],
    ["personal_marketing5", "updates@strava.com", "Your friends' activity this week"],
  ] as const).map(([id, from, subject]) => ({
    id: `msg_${id}`,
    account: "personal" as const,
    from,
    subject,
    date: "2025-09-12T09:00:00Z",
    bodyText: "Unsubscribe at the bottom of this email.",
    category: "marketing" as const,
    expected: { kept: false, isTransactional: false, reason: "marketing" },
  })),

  // --- Revenue: invoice-raised notice (the actual PDF is a separate fixture, see below) ---
  {
    id: "msg_invoice_orbital_phase2",
    account: "productandbrands",
    from: "invoicing@productandbrands.com",
    subject: "Invoice PB-2026-014 sent to Orbital Systems",
    date: "2026-05-16T10:00:00Z",
    bodyText: "A copy of invoice PB-2026-014 for GBP 4250.00 is attached.",
    attachmentFile: "PB-2026-014.pdf",
    category: "invoice_notice",
    expected: { kept: true, isTransactional: true, vendor: "Orbital Systems", amount: 4250.0 },
  },
];

// Pad the marketing set slightly so the account totals land close to the
// section-13 "about 40 emails" target across the two accounts combined.
const extraMarketing: MailFixture[] = ([
  ["marketing11", "productandbrands", "offers@screwfix.com", "Trade discount ends Friday"],
  ["marketing12", "productandbrands", "digest@producthunt.com", "Today's top launches"],
  ["marketing13", "personal", "news@money.co.uk", "Compare switch and save"],
] as const).map(([id, account, from, subject]) => ({
  id: `msg_${id}`,
  account: account as "productandbrands" | "personal",
  from,
  subject,
  date: "2025-09-15T09:00:00Z",
  bodyText: "Unsubscribe at the bottom of this email.",
  category: "marketing" as const,
  expected: { kept: false, isTransactional: false, reason: "marketing" },
}));
mailbox.push(...extraMarketing);

// ---------------------------------------------------------------------------
// PDF generation (a few real attachments, deterministic content)

async function makeReceiptPdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 260;
  for (const line of lines) {
    page.drawText(line, { x: 30, y, size: 12, font, color: rgb(0.1, 0.1, 0.1) });
    y -= 20;
  }
  return doc.save();
}

async function generatePdfs(): Promise<void> {
  const attachDir = path.join(FIXTURES, "mail", "attachments");
  mkdirSync(attachDir, { recursive: true });

  const oshcut = await makeReceiptPdf([
    "OSH Cut",
    "Order confirmation and invoice",
    "",
    "Order: 4821",
    "Laser-cut parts order 4821",
    "Total: GBP 148.80",
    "Date: 19 Aug 2025",
  ]);
  writeFileSync(path.join(attachDir, "oshcut-receipt.pdf"), oshcut);

  const invoiceDir = path.join(FIXTURES, "invoices");
  mkdirSync(invoiceDir, { recursive: true });
  const invoice = await makeReceiptPdf([
    "INVOICE",
    "Product and Brands",
    "",
    "Invoice: PB-2026-014",
    "Client: Orbital Systems",
    "Date: 16 May 2026",
    "Description: Orbital Systems, phase 2",
    "Total: GBP 4250.00",
  ]);
  writeFileSync(path.join(invoiceDir, "PB-2026-014.pdf"), invoice);
  // Also drop a copy next to the mail attachments, since the invoice_notice
  // email fixture above references it as an attachment.
  writeFileSync(path.join(attachDir, "PB-2026-014.pdf"), invoice);
}

// ---------------------------------------------------------------------------
// Write everything

async function main() {
  mkdirSync(path.join(FIXTURES, "csv"), { recursive: true });
  mkdirSync(path.join(FIXTURES, "mail"), { recursive: true });
  mkdirSync(path.join(FIXTURES, "expected"), { recursive: true });

  writeAmexCsv();
  writeBarclaycardCsv();
  writeStarlingCsv();

  writeFileSync(
    path.join(FIXTURES, "mail", "mailbox.json"),
    JSON.stringify(mailbox, null, 2) + "\n",
    "utf8",
  );

  writeFileSync(
    path.join(FIXTURES, "expected", "csv-import.json"),
    JSON.stringify(buildExpectedCsvImport(), null, 2) + "\n",
    "utf8",
  );

  const marketingCount = mailbox.filter((m) => m.category === "marketing").length;
  const transactionalCount = mailbox.filter((m) => m.expected.isTransactional).length;
  writeFileSync(
    path.join(FIXTURES, "expected", "email-scan.json"),
    JSON.stringify(
      {
        totalMessages: mailbox.length,
        expectedMarketingDiscarded: marketingCount,
        expectedTransactionalKept: transactionalCount,
        expectedZeroMarketingKept: true,
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  const amexRef = (predicate: (l: Line) => boolean): string => {
    const idx = amexLines.findIndex(predicate);
    if (idx === -1) throw new Error("Fixture cross-reference not found in amexLines — generator data is inconsistent");
    return `amex-like.csv:${idx + 1}`;
  };

  writeFileSync(
    path.join(FIXTURES, "expected", "aggregator.json"),
    JSON.stringify(
      {
        multiItemOrder: {
          cardSourceRef: amexRef((l) => l.description === "AMAZON.CO.UK" && l.amount === 34.3),
          orderMessageId: "msg_amazon_order_204777",
          expectedLineItems: [
            { description: "Digital calipers", amount: 21.5 },
            { description: "M3 fastener assortment", amount: 12.8 },
          ],
          expectedSplitSumsToCharge: 34.3,
        },
        paypalTag: {
          messageId: "msg_midjourney_paypal_2025_08",
          expectedUnderlyingMerchant: "Midjourney",
          expectedTag: "via PayPal",
        },
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  writeFileSync(
    path.join(FIXTURES, "expected", "duplicates.json"),
    JSON.stringify(
      {
        pairs: [
          {
            description: "Adobe Creative Cloud, Aug 2025",
            emailMessageId: "msg_adobe_2025_08",
            cardSourceRef: amexRef((l) => l.description === "ADOBE SYSTEMS" && l.date === "2025-08-18"),
            amount: 59.0,
          },
          {
            description: "Midjourney via PayPal, Aug 2025",
            emailMessageId: "msg_midjourney_paypal_2025_08",
            cardSourceRef: amexRef((l) => l.description === "PAYPAL *MIDJOURNEY" && l.date === "2025-08-08"),
            amount: 23.5,
          },
        ],
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  await generatePdfs();

  // eslint-disable-next-line no-console
  console.log(
    `Fixtures generated: ${amexLines.length} amex rows, ${barclaycardLines.length} barclaycard rows, ` +
      `${starlingLines.length} starling rows, ${mailbox.length} mail messages.`,
  );
}

main();
