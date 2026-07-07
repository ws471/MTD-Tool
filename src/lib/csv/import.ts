import { parseCsv, headerFingerprint } from "./parse";
import { inferColumnMapping, statementDateToIso, parseAmount } from "./infer";
import { classifyStatementLines, type AiLineClassifier, type ClassificationCacheEntry } from "./classify";
import { dedupeBySourceRef, buildTransactionRow } from "@/lib/workbook/rows";
import type { TransactionRow, VendorRuleRow } from "@/lib/workbook/types";
import type { ColumnMap, CsvPreview } from "./types";

/**
 * Builds the section-6.3 preview: the inferred (or saved) mapping plus
 * the first five mapped rows, for the user to confirm before import.
 */
export function previewCsvImport(content: string, savedMapping?: ColumnMap): CsvPreview {
  const parsed = parseCsv(content);
  const fingerprint = headerFingerprint(parsed.headers);
  const mapping = savedMapping ?? inferColumnMapping(parsed);

  const previewRows = parsed.rows.slice(0, 5).map((row) => ({
    date: statementDateToIso(row[mapping.date] ?? "") ?? "",
    description: row[mapping.description] ?? "",
    amount: parseAmount(row[mapping.amount] ?? "") ?? 0,
  }));

  return { headerFingerprint: fingerprint, suggestedMapping: mapping, previewRows };
}

export interface RunCsvImportParams {
  filename: string;
  content: string;
  mapping: ColumnMap;
  existingSourceRefs: string[];
  vendorRules: VendorRuleRow[];
  classificationCache: ClassificationCacheEntry[];
  ai: AiLineClassifier;
  now?: Date;
}

export interface RunCsvImportResult {
  imported: TransactionRow[];
  excludedCredits: number;
  excludedTransfers: number;
  skippedDuplicateCount: number;
  malformedAmountCount: number;
  newCacheEntries: ClassificationCacheEntry[];
}

interface Candidate {
  sourceRef: string;
  date: string;
  rawDescription: string;
  amount: number | null; // null = malformed/blank
}

/**
 * Runs a full CSV import: applies the confirmed mapping, filters current
 * accounts to debits and drops internal transfers, dedupes on
 * source_ref, and two-stage classifies every remaining row (section 6.3).
 */
export async function runCsvImport(params: RunCsvImportParams): Promise<RunCsvImportResult> {
  const { filename, content, mapping, existingSourceRefs, vendorRules, classificationCache, ai } = params;
  const now = params.now ?? new Date();
  const parsed = parseCsv(content);

  const candidates: Candidate[] = [];
  let excludedCredits = 0;
  let excludedTransfers = 0;

  parsed.rows.forEach((row, i) => {
    const sourceRef = `${filename}:${i + 1}`;
    const rawAmount = parseAmount(row[mapping.amount] ?? "");
    const dateIso = statementDateToIso(row[mapping.date] ?? "") ?? "";
    const rawDescription = row[mapping.description] ?? "";

    if (mapping.accountType === "current") {
      if (mapping.transactionType !== undefined) {
        const typeValue = (row[mapping.transactionType] ?? "").toUpperCase();
        if (typeValue === "TRANSFER") {
          excludedTransfers++;
          return;
        }
      }
      if (rawAmount !== null) {
        const isDebit =
          mapping.signConvention === "debits_negative" ? rawAmount < 0 : rawAmount > 0;
        if (!isDebit) {
          excludedCredits++;
          return;
        }
      }
    }

    candidates.push({
      sourceRef,
      date: dateIso,
      rawDescription,
      amount: rawAmount === null ? null : Math.abs(rawAmount),
    });
  });

  const { toWrite, skipped } = dedupeBySourceRef(
    candidates.map((c) => ({ ...c, source_ref: c.sourceRef })),
    existingSourceRefs.map((source_ref) => ({ source_ref })),
  );

  const malformedAmountCount = toWrite.filter((c) => c.amount === null).length;

  const { results, newCacheEntries } = await classifyStatementLines(
    toWrite.map((c) => ({ sourceRef: c.sourceRef, rawDescription: c.rawDescription })),
    vendorRules,
    classificationCache,
    ai,
  );
  const resultBySourceRef = new Map(results.map((r) => [r.sourceRef, r]));

  const imported: TransactionRow[] = toWrite.map((c) => {
    const classification = resultBySourceRef.get(c.sourceRef);
    const decision = classification?.decision ?? "not_sure";
    const status = decision === "not_sure" ? "not_sure" : decision;
    const needsReview = decision === "not_sure" || c.amount === null;

    return buildTransactionRow(
      {
        date: c.date,
        description: c.rawDescription,
        vendor: classification?.vendor ?? c.rawDescription,
        amount: c.amount === null ? "" : c.amount.toFixed(2),
        currency: "GBP",
        source: "statement",
        source_ref: c.sourceRef,
        status,
        sa103_box: status === "business" ? (classification?.sa103Box ?? "") : "",
        needs_review: needsReview ? "TRUE" : "FALSE",
        review_notes: c.amount === null ? "Amount could not be read from statement" : "",
        dup_group: "",
        dup_primary: "",
        classifier: classification?.classifier ?? "",
      },
      now,
    );
  });

  return {
    imported,
    excludedCredits,
    excludedTransfers,
    skippedDuplicateCount: skipped.length,
    malformedAmountCount,
    newCacheEntries,
  };
}
