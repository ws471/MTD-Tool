import { readFileSync } from "node:fs";
import path from "node:path";
import type { AiLineClassifier, ClassifiableLine } from "@/lib/csv/classify";
import type { VendorDecision } from "@/lib/workbook/types";

interface ExpectedCsvRow {
  source_ref: string;
  vendor_contains: string;
  amount: number | null;
  expectedPersonal: boolean;
  excluded: boolean;
}
interface ExpectedCsvImport {
  [file: string]: { signConvention: string; rows: ExpectedCsvRow[] };
}

const BUSINESS_BOX_BY_KEYWORD: Array<{ re: RegExp; box: string }> = [
  { re: /shell/i, box: "14" },
  { re: /screwfix|osh cut|foshan/i, box: "12" },
];

function guessBox(description: string): string {
  return BUSINESS_BOX_BY_KEYWORD.find((b) => b.re.test(description))?.box ?? "16";
}

/**
 * Deterministic, fixture-driven fake of AiLineClassifier (section 13:
 * "exercising the real pipeline" without any network access). Looks up
 * the expected decision for each source_ref from
 * fixtures/expected/csv-import.json, so tests assert against ground truth
 * the fixtures themselves declare, not against classifier guesswork.
 */
export class FixtureAiClassifier implements AiLineClassifier {
  calls = 0;
  lastBatchSize = 0;
  private expectedBySourceRef = new Map<string, ExpectedCsvRow>();

  constructor(fixturesRoot: string) {
    const data = JSON.parse(
      readFileSync(path.join(fixturesRoot, "expected", "csv-import.json"), "utf8"),
    ) as ExpectedCsvImport;
    for (const file of Object.values(data)) {
      for (const row of file.rows) {
        this.expectedBySourceRef.set(row.source_ref, row);
      }
    }
  }

  async classifyBatch(lines: ClassifiableLine[]) {
    this.calls++;
    this.lastBatchSize = lines.length;
    return lines.map((line) => {
      const expected = this.expectedBySourceRef.get(line.sourceRef);
      const decision: VendorDecision | "not_sure" = expected
        ? expected.expectedPersonal
          ? "personal"
          : "business"
        : "not_sure";
      return {
        sourceRef: line.sourceRef,
        vendor: line.rawDescription,
        decision,
        sa103Box: decision === "business" ? guessBox(line.rawDescription) : "",
      };
    });
  }
}
