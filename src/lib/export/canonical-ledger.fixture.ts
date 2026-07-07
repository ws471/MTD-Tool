import { buildTransactionRow, buildRevenueRow } from "@/lib/workbook/rows";
import type { TransactionRow, RevenueRow } from "@/lib/workbook/types";

/**
 * The exact 13 transactions and 5 revenue rows seeded in
 * ledger-workbook-draft.xlsx (transactions t001-t013, revenue r001-r005),
 * Excel serial dates converted to ISO. This is the canonical dataset the
 * app-vs-sheet "to the penny" check (section 5.1 / 12.6) runs against —
 * shared by the offline regression test (figures.test.ts) and the live
 * milestone-6 script (scripts/milestone6-checks.ts) so there is one copy,
 * not two that can drift.
 *
 * Includes the deliberate features those checks exercise: the d01 Adobe
 * duplicate group (one card line dup_primary TRUE, one email copy
 * dup_primary FALSE → suppressed from totals), a flagged-but-counted row
 * (Shell, needs_review TRUE), a not_sure flagged row (Foshan), and an
 * unprocessed row (Screwfix).
 */

function tx(overrides: Partial<Parameters<typeof buildTransactionRow>[0]>): TransactionRow {
  return buildTransactionRow({
    date: "2025-01-01",
    description: "",
    vendor: "",
    amount: "0",
    currency: "GBP",
    source: "statement",
    source_ref: "",
    status: "unprocessed",
    sa103_box: "",
    needs_review: "FALSE",
    review_notes: "",
    dup_group: "",
    dup_primary: "",
    classifier: "",
    ...overrides,
  });
}

function rev(overrides: Partial<Parameters<typeof buildRevenueRow>[0]>): RevenueRow {
  return buildRevenueRow({
    date: "2025-01-01",
    description: "",
    amount: "0",
    type: "self_employment",
    source: "manual",
    source_ref: "",
    reference: "",
    ...overrides,
  });
}

export function canonicalTransactions(): TransactionRow[] {
  return [
    tx({ date: "2025-06-12", description: "Creative Cloud subscription", vendor: "Adobe", amount: "59", source: "email", source_ref: "msg_18f2a", status: "business", sa103_box: "16", classifier: "rules" }),
    tx({ date: "2025-06-13", description: "ADOBE SYSTEMS", vendor: "Adobe", amount: "59", source: "statement", source_ref: "Amex_Jun25.csv:41", status: "business", sa103_box: "16", dup_group: "d01", dup_primary: "TRUE", classifier: "rules" }),
    tx({ date: "2025-06-12", description: "Creative Cloud receipt (email copy)", vendor: "Adobe", amount: "59", source: "email", source_ref: "msg_18f2b", status: "business", sa103_box: "16", dup_group: "d01", dup_primary: "FALSE", classifier: "rules" }),
    tx({ date: "2025-07-02", description: "Claude Pro subscription", vendor: "Anthropic", amount: "18", source: "statement", source_ref: "Amex_Jul25.csv:12", status: "business", sa103_box: "16", classifier: "rules" }),
    tx({ date: "2025-08-19", description: "Weekly shop", vendor: "Tesco", amount: "84.2", source: "statement", source_ref: "Starling_Aug25.csv:88", status: "personal", classifier: "rules" }),
    tx({ date: "2025-09-04", description: "Laser-cut parts order 4821", vendor: "OSH Cut", amount: "148.8", source: "email", source_ref: "msg_1a01c", status: "business", sa103_box: "12", classifier: "ai" }),
    tx({ date: "2025-11-21", description: "Diesel, T5", vendor: "Shell", amount: "71.4", source: "statement", source_ref: "Bcard_Nov25.csv:19", status: "business", sa103_box: "14", needs_review: "TRUE", review_notes: "Slovenia trip, part business?", classifier: "manual" }),
    tx({ date: "2026-01-05", description: "M3 fastener assortment", vendor: "Amazon", amount: "12.8", source: "statement", source_ref: "Amex_Jan26.csv:7", status: "business", sa103_box: "12", classifier: "manual" }),
    tx({ date: "2026-01-08", description: "Lego Technic set", vendor: "Amazon", amount: "64.99", source: "statement", source_ref: "Bcard_Jan26.csv:3", status: "personal", classifier: "manual" }),
    tx({ date: "2026-02-24", description: "Vercel Pro plan", vendor: "Vercel", amount: "16", source: "statement", source_ref: "Amex_Feb26.csv:22", status: "business", sa103_box: "16", classifier: "rules" }),
    tx({ date: "2026-04-10", description: "Midjourney standard plan (via PayPal)", vendor: "Midjourney", amount: "23.5", source: "email", source_ref: "msg_1c44d", status: "business", sa103_box: "16", classifier: "rules" }),
    tx({ date: "2026-05-16", description: "Sample freight, balustrade", vendor: "Foshan Homelive", amount: "186", source: "email", source_ref: "msg_1d02e", status: "not_sure", needs_review: "TRUE", review_notes: "Freight quote, check final invoice", classifier: "ai" }),
    tx({ date: "2026-06-02", description: "Workshop fixings", vendor: "Screwfix", amount: "42.1", source: "statement", source_ref: "Starling_Jun26.csv:31", status: "unprocessed" }),
  ];
}

export function canonicalRevenue(): RevenueRow[] {
  return [
    rev({ date: "2025-05-22", description: "Orbital Systems, concept phase", amount: "4250", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2025-006.pdf", reference: "PB-2025-006" }),
    rev({ date: "2025-09-30", description: "PickleTile, sourcing deck", amount: "3800", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2025-011.pdf", reference: "PB-2025-011" }),
    rev({ date: "2026-01-15", description: "PickleTile, hardware programme", amount: "5150", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2026-002.pdf", reference: "PB-2026-002" }),
    rev({ date: "2026-04-06", description: "Savings interest 25-26", amount: "418.66", type: "uk_savings_interest", source: "manual", reference: "Starling saver" }),
    rev({ date: "2026-05-22", description: "Orbital Systems, phase 2", amount: "4250", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2026-014.pdf", reference: "PB-2026-014" }),
  ];
}
