import { describe, it, expect } from "vitest";
import { computePeriodFigures, expensesByBoxForYear, incomeForYear } from "./figures";
import { buildTransactionRow, buildRevenueRow } from "@/lib/workbook/rows";
import { SA103_BOXES_SEED } from "@/lib/workbook/schema";
import type { TransactionRow, RevenueRow } from "@/lib/workbook/types";

/**
 * Reconstructs the exact 13 transactions and 5 revenue rows seeded in
 * ledger-workbook-draft.xlsx (transactions t001-t013, revenue r001-r005),
 * with Excel serial dates converted to ISO. Every expected figure below
 * is copied verbatim from the workbook's own summary tab (rows 5-35),
 * computed independently by hand against the workbook's SUMIFS formulas
 * before this test was written — this is the section 5.1 / 12.6 "app
 * totals equal the workbook summary formulas to the penny" check, run
 * against the canonical source rather than a live sheet.
 */
function tx(overrides: Partial<Parameters<typeof buildTransactionRow>[0]>): TransactionRow {
  const built = buildTransactionRow({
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
  return built;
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

const transactions: TransactionRow[] = [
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

const revenue: RevenueRow[] = [
  rev({ date: "2025-05-22", description: "Orbital Systems, concept phase", amount: "4250", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2025-006.pdf", reference: "PB-2025-006" }),
  rev({ date: "2025-09-30", description: "PickleTile, sourcing deck", amount: "3800", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2025-011.pdf", reference: "PB-2025-011" }),
  rev({ date: "2026-01-15", description: "PickleTile, hardware programme", amount: "5150", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2026-002.pdf", reference: "PB-2026-002" }),
  rev({ date: "2026-04-06", description: "Savings interest 25-26", amount: "418.66", type: "uk_savings_interest", source: "manual", reference: "Starling saver" }),
  rev({ date: "2026-05-22", description: "Orbital Systems, phase 2", amount: "4250", type: "self_employment", source: "invoice_pdf", source_ref: "PB-2026-014.pdf", reference: "PB-2026-014" }),
];

describe("figures — regression against ledger-workbook-draft.xlsx summary tab", () => {
  it("box 12 (other direct costs), 2025-26: workbook shows 161.6", () => {
    expect(expensesByBoxForYear(transactions, "12", "2025-26")).toBeCloseTo(161.6, 2);
  });

  it("box 14 (motor/travel), 2025-26: workbook shows 71.4 (needs_review does not affect totals)", () => {
    expect(expensesByBoxForYear(transactions, "14", "2025-26")).toBeCloseTo(71.4, 2);
  });

  it("box 16 (office/software), 2025-26: workbook shows 152 (excludes the suppressed Adobe duplicate)", () => {
    expect(expensesByBoxForYear(transactions, "16", "2025-26")).toBeCloseTo(152, 2);
  });

  it("box 16, 2026-27: workbook shows 23.5", () => {
    expect(expensesByBoxForYear(transactions, "16", "2026-27")).toBeCloseTo(23.5, 2);
  });

  it("self-employment income, 2025-26: workbook shows 13200", () => {
    expect(incomeForYear(revenue, "2025-26")).toBeCloseTo(13200, 2);
  });

  it("full year figures, 2025-26: Box 25 total 385, profit 12815 (workbook summary!B19/B35)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "year");
    expect(figures.totalExpenses).toBeCloseTo(385, 2);
    expect(figures.tradeIncome).toBeCloseTo(13200, 2);
    expect(figures.profit).toBeCloseTo(12815, 2);
  });

  it("full year figures, 2026-27: Box 25 total 23.5, income 4250 (only Q1 seeded), profit 4226.5", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2026-27", "year");
    expect(figures.totalExpenses).toBeCloseTo(23.5, 2);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.profit).toBeCloseTo(4226.5, 2);
  });

  it("Q1 2025-26 (non-cumulative): income 4250, expenses 136 (workbook summary!B23/C23)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q1", false);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.totalExpenses).toBeCloseTo(136, 2);
  });

  it("Q2 2025-26 (non-cumulative): income 3800, expenses 148.8 (workbook summary!B24/C24)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q2", false);
    expect(figures.tradeIncome).toBeCloseTo(3800, 2);
    expect(figures.totalExpenses).toBeCloseTo(148.8, 2);
  });

  it("Q3 2025-26 (non-cumulative): income 0, expenses 84.2 (workbook summary!B25/C25)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q3", false);
    expect(figures.tradeIncome).toBeCloseTo(0, 2);
    expect(figures.totalExpenses).toBeCloseTo(84.2, 2);
  });

  it("Q4 2025-26 (non-cumulative): income 5150, expenses 16 (workbook summary!B26/C26)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q4", false);
    expect(figures.tradeIncome).toBeCloseTo(5150, 2);
    expect(figures.totalExpenses).toBeCloseTo(16, 2);
  });

  it("Q4 2025-26 cumulative equals the full year total (workbook summary!B27/C27)", () => {
    const cumulative = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2025-26", "Q4", true);
    expect(cumulative.tradeIncome).toBeCloseTo(13200, 2);
    expect(cumulative.totalExpenses).toBeCloseTo(385, 2);
  });

  it("Q1 2026-27 (non-cumulative): income 4250, expenses 23.5 (workbook summary!E23/F23)", () => {
    const figures = computePeriodFigures(transactions, revenue, SA103_BOXES_SEED, "2026-27", "Q1", false);
    expect(figures.tradeIncome).toBeCloseTo(4250, 2);
    expect(figures.totalExpenses).toBeCloseTo(23.5, 2);
  });
});

describe("figures — split supersession regression (a split charge is counted exactly once)", () => {
  // The fixture multi-item order: one £34.30 Amazon card line split into
  // £21.50 + £12.80 item rows. Before the supersession fix, a parent left
  // (or later decided) "business" was double-counted: £68.60 instead of
  // £34.30. The superseded parent must drop out of totals entirely.
  const parent = tx({
    date: "2025-09-14",
    description: "AMAZON.CO.UK",
    vendor: "Amazon",
    amount: "34.3",
    source_ref: "amex-like.csv:26",
    status: "superseded",
    review_notes: "Superseded by 2 split rows",
    classifier: "ai",
  });
  const splits = [
    tx({ date: "2025-09-14", description: "Digital calipers", vendor: "Amazon", amount: "21.5", source_ref: "amex-like.csv:26::item1", status: "business", sa103_box: "12", classifier: "ai" }),
    tx({ date: "2025-09-14", description: "M3 fastener assortment", vendor: "Amazon", amount: "12.8", source_ref: "amex-like.csv:26::item2", status: "business", sa103_box: "12", classifier: "ai" }),
  ];

  it("box total includes only the split rows, never the superseded parent", () => {
    expect(expensesByBoxForYear([parent, ...splits], "12", "2025-26")).toBeCloseTo(34.3, 2);
  });

  it("the same holds inside period figures (quarterly and annual)", () => {
    const year = computePeriodFigures([parent, ...splits], [], SA103_BOXES_SEED, "2025-26", "year");
    expect(year.totalExpenses).toBeCloseTo(34.3, 2);
    const q2 = computePeriodFigures([parent, ...splits], [], SA103_BOXES_SEED, "2025-26", "Q2", false);
    expect(q2.totalExpenses).toBeCloseTo(34.3, 2);
  });

  it("documents the defect being guarded against: a business parent alongside its splits double-counts", () => {
    const unsupersededParent = tx({ ...parent, status: "business", sa103_box: "12" } as Parameters<typeof tx>[0]);
    expect(expensesByBoxForYear([unsupersededParent, ...splits], "12", "2025-26")).toBeCloseTo(68.6, 2);
  });

  it("a personal split item is excluded while its business siblings count", () => {
    const mixedSplits = [
      splits[0]!,
      tx({ date: "2025-09-14", description: "M3 fastener assortment", vendor: "Amazon", amount: "12.8", source_ref: "amex-like.csv:26::item2", status: "personal", classifier: "ai" }),
    ];
    expect(expensesByBoxForYear([parent, ...mixedSplits], "12", "2025-26")).toBeCloseTo(21.5, 2);
  });
});
