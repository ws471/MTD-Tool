import type { ColumnMap } from "@/lib/csv/types";

/**
 * Serializable result types shared between the Server Actions
 * (src/lib/app/actions.ts) and the Client Components that call them.
 * Kept in this plain module (not the "use server" actions file) so there's
 * no ambiguity about a "use server" file exporting anything other than
 * async functions — types live here, the async functions live there.
 */

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface CsvPreviewResult {
  /** "saved" when a stored mapping matched the header fingerprint — import can run silently (section 6.3). */
  mode: "saved" | "needs_confirmation";
  headerFingerprint: string;
  mapping: ColumnMap;
  previewRows: Array<{ date: string; description: string; amount: number }>;
  headers: string[];
}

export interface CsvImportSummary {
  imported: number;
  excludedCredits: number;
  excludedTransfers: number;
  skippedDuplicates: number;
}
