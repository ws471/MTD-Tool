import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { previewCsvImport, runCsvImport } from "./import";
import { headerFingerprint, parseCsv } from "./parse";
import { FixtureAiClassifier } from "./fixture-classifier";
import type { VendorRuleRow } from "@/lib/workbook/types";

const FIXTURES_ROOT = path.resolve(__dirname, "../../../fixtures");

function readFixture(name: string): string {
  return readFileSync(path.join(FIXTURES_ROOT, "csv", name), "utf8");
}

// The workbook's seeded vendor_rules (section 5.1 / ledger-workbook-draft.xlsx).
const SEEDED_VENDOR_RULES: VendorRuleRow[] = [
  { match: "Anthropic", match_type: "contains", decision: "business", default_sa103_box: "16", added: "2026-06-01" },
  { match: "Adobe", match_type: "contains", decision: "business", default_sa103_box: "16", added: "2026-06-01" },
  { match: "Vercel", match_type: "contains", decision: "business", default_sa103_box: "16", added: "2026-06-01" },
  { match: "Midjourney", match_type: "contains", decision: "business", default_sa103_box: "16", added: "2026-06-01" },
  { match: "Tesco", match_type: "contains", decision: "personal", default_sa103_box: "", added: "2026-06-01" },
  { match: "Netflix", match_type: "contains", decision: "personal", default_sa103_box: "", added: "2026-06-01" },
];

describe("CSV import — fixture files (section 13, milestone 2)", () => {
  it("infers the Amex-like layout (debits positive, credit card)", () => {
    const content = readFixture("amex-like.csv");
    const preview = previewCsvImport(content);
    expect(preview.suggestedMapping.accountType).toBe("credit_card");
    expect(preview.suggestedMapping.signConvention).toBe("debits_positive");
    expect(preview.previewRows).toHaveLength(5);
    expect(preview.previewRows[0]!.description).toBe("ADOBE SYSTEMS");
  });

  it("infers the Barclaycard-like layout with a different header naming", () => {
    const content = readFixture("barclaycard-like.csv");
    const preview = previewCsvImport(content);
    expect(preview.suggestedMapping.accountType).toBe("credit_card");
    expect(preview.previewRows[0]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("infers the Starling-like layout as a current account (debits negative)", () => {
    const content = readFixture("starling-like.csv");
    const preview = previewCsvImport(content);
    expect(preview.suggestedMapping.accountType).toBe("current");
    expect(preview.suggestedMapping.signConvention).toBe("debits_negative");
    expect(preview.suggestedMapping.transactionType).toBeDefined();
  });

  it("saved mappings load a second file of the same layout silently (header fingerprint reused)", () => {
    const content = readFixture("amex-like.csv");
    const preview1 = previewCsvImport(content);
    // A "second file of the same layout" — identical headers, different rows.
    const secondFile = "Date,Description,Amount\n01/01/2026,TEST MERCHANT,10.00\n";
    const fp2 = headerFingerprint(parseCsv(secondFile).headers);
    expect(fp2).toBe(preview1.headerFingerprint);

    const preview2 = previewCsvImport(secondFile, preview1.suggestedMapping);
    expect(preview2.suggestedMapping).toEqual(preview1.suggestedMapping); // reused, not re-inferred
  });

  it("imports every debit row from the Amex-like CSV, none excluded (credit card, not filtered)", async () => {
    const content = readFixture("amex-like.csv");
    const { suggestedMapping } = previewCsvImport(content);
    const ai = new FixtureAiClassifier(FIXTURES_ROOT);

    const result = await runCsvImport({
      filename: "amex-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: [],
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });

    expect(result.excludedCredits).toBe(0);
    expect(result.excludedTransfers).toBe(0);
    expect(result.imported.length).toBeGreaterThan(0);
  });

  it("excludes Starling credits and internal transfers on import (milestone 2 acceptance test)", async () => {
    const content = readFixture("starling-like.csv");
    const { suggestedMapping } = previewCsvImport(content);
    const ai = new FixtureAiClassifier(FIXTURES_ROOT);

    const result = await runCsvImport({
      filename: "starling-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: [],
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });

    expect(result.excludedTransfers).toBeGreaterThan(0);
    expect(result.excludedCredits).toBeGreaterThan(0);
    // No imported row should be a transfer or a credit — spot check via amounts (all positive, all debits).
    expect(result.imported.every((t) => Number(t.amount) > 0)).toBe(true);
  });

  it("re-uploading the same file produces zero new rows (dedupe on source_ref)", async () => {
    const content = readFixture("amex-like.csv");
    const { suggestedMapping } = previewCsvImport(content);
    const ai = new FixtureAiClassifier(FIXTURES_ROOT);

    const first = await runCsvImport({
      filename: "amex-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: [],
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });
    expect(first.imported.length).toBeGreaterThan(0);

    const second = await runCsvImport({
      filename: "amex-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: first.imported.map((t) => t.source_ref),
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });
    expect(second.imported).toHaveLength(0);
    expect(second.skippedDuplicateCount).toBe(first.imported.length);
  });

  it("classifies known vendors (Adobe, Anthropic) via rules with zero AI calls, unknowns via AI", async () => {
    const content = readFixture("amex-like.csv");
    const { suggestedMapping } = previewCsvImport(content);
    const ai = new FixtureAiClassifier(FIXTURES_ROOT);

    const result = await runCsvImport({
      filename: "amex-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: [],
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });

    const adobeRows = result.imported.filter((t) => t.vendor === "Adobe");
    expect(adobeRows.length).toBeGreaterThan(0);
    expect(adobeRows.every((t) => t.classifier === "rules" && t.status === "business")).toBe(true);

    // Vendors not in vendor_rules (Screwfix, Shell, OSH Cut, ...) go to AI.
    expect(ai.calls).toBeGreaterThan(0);
    const aiClassified = result.imported.filter((t) => t.classifier === "ai");
    expect(aiClassified.length).toBeGreaterThan(0);
  });

  it("flags the deliberate no-amount row (Barclaycard fixture) for review instead of dropping it", async () => {
    const content = readFixture("barclaycard-like.csv");
    const { suggestedMapping } = previewCsvImport(content);
    const ai = new FixtureAiClassifier(FIXTURES_ROOT);

    const result = await runCsvImport({
      filename: "barclaycard-like.csv",
      content,
      mapping: suggestedMapping,
      existingSourceRefs: [],
      vendorRules: SEEDED_VENDOR_RULES,
      classificationCache: [],
      ai,
    });

    expect(result.malformedAmountCount).toBe(1);
    const flagged = result.imported.find((t) => t.amount === "");
    expect(flagged).toBeDefined();
    expect(flagged!.needs_review).toBe("TRUE");
  });
});
