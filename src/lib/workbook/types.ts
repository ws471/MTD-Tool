/**
 * Row shapes matching ledger-workbook-draft.xlsx exactly (brief section
 * 5.1). Column order here is documentation only — the workbook itself is
 * addressed by header name, never position (section 5.1: "the app ...
 * treats the header row as schema").
 */

// "superseded" marks the parent row of a per-item split: retained for
// audit, excluded from all totals and pre-flight counts because it is
// neither "business" (totals/SUMIFS) nor "unprocessed"/"not_sure"
// (pre-flight). See DECISIONS.md "Aggregator splits".
export type TransactionStatus = "unprocessed" | "business" | "personal" | "not_sure" | "superseded";
export type TransactionSource = "email" | "statement" | "manual";
export type Classifier = "rules" | "ai" | "manual" | "";

export interface TransactionRow {
  id: string;
  date: string; // ISO yyyy-mm-dd
  description: string;
  vendor: string;
  amount: string; // decimal as string to avoid float drift; parse at use sites
  currency: string;
  source: TransactionSource;
  source_ref: string;
  status: TransactionStatus;
  sa103_box: string; // numeric box as string, or "" if not a business expense
  needs_review: "TRUE" | "FALSE";
  review_notes: string;
  dup_group: string;
  dup_primary: "TRUE" | "FALSE" | "";
  classifier: Classifier;
  created_at: string; // ISO date
  tax_year: string; // formula column — computed, see src/lib/tax/engine.ts
  mtd_quarter: string; // formula column — computed, see src/lib/tax/engine.ts
}

export const TRANSACTIONS_HEADERS: (keyof TransactionRow)[] = [
  "id", "date", "description", "vendor", "amount", "currency", "source",
  "source_ref", "status", "sa103_box", "needs_review", "review_notes",
  "dup_group", "dup_primary", "classifier", "created_at", "tax_year", "mtd_quarter",
];

export type RevenueType =
  | "self_employment"
  | "uk_dividends"
  | "uk_savings_interest"
  | "other_taxable";
export type RevenueSource = "invoice_pdf" | "manual";

export interface RevenueRow {
  id: string;
  date: string;
  description: string;
  amount: string;
  type: RevenueType;
  source: RevenueSource;
  source_ref: string;
  reference: string;
  created_at: string;
  tax_year: string;
  mtd_quarter: string;
}

export const REVENUE_HEADERS: (keyof RevenueRow)[] = [
  "id", "date", "description", "amount", "type", "source", "source_ref",
  "reference", "created_at", "tax_year", "mtd_quarter",
];

export type VendorMatchType = "contains" | "exact";
export type VendorDecision = "business" | "personal";

export interface VendorRuleRow {
  match: string;
  match_type: VendorMatchType;
  decision: VendorDecision;
  default_sa103_box: string;
  added: string; // ISO date
}

export const VENDOR_RULES_HEADERS: (keyof VendorRuleRow)[] = [
  "match", "match_type", "decision", "default_sa103_box", "added",
];

export interface Sa103BoxRow {
  box: string;
  name: string;
  notes: string;
}

export const SA103_BOXES_HEADERS: (keyof Sa103BoxRow)[] = ["box", "name", "notes"];

export type WorkbookTab =
  | "README"
  | "transactions"
  | "revenue"
  | "vendor_rules"
  | "sa103_boxes"
  | "summary";

export const WORKBOOK_TABS: WorkbookTab[] = [
  "README", "transactions", "revenue", "vendor_rules", "sa103_boxes", "summary",
];
