export type SignConvention = "debits_positive" | "debits_negative";
export type AccountType = "current" | "credit_card";

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export interface ColumnMap {
  date: number;
  description: number;
  amount: number;
  /** Present only for current-account layouts that carry a transaction-type
   *  column (e.g. Starling's "Type" with TRANSFER values) — used to drop
   *  internal transfers (section 6.3). */
  transactionType?: number;
  accountType: AccountType;
  signConvention: SignConvention;
}

export interface CsvPreviewRow {
  date: string;
  description: string;
  amount: number;
}

export interface CsvPreview {
  headerFingerprint: string;
  suggestedMapping: ColumnMap;
  previewRows: CsvPreviewRow[]; // first 5 rows, mapped (section 6.3)
}
