import { describe, it, expect } from "vitest";
import { generateQuickBooksCsv, QUICKBOOKS_FORMAT_STATUS } from "./quickbooks";
import { SA103_BOXES_SEED } from "@/lib/workbook/schema";
import type { PeriodFigures } from "./figures";

// These tests assert internal self-consistency (the code does what it
// intends), NOT conformance to QuickBooks' real import spec — see this
// file's header comment and DECISIONS.md "Export". Status stays amber
// until Will confirms the format against a real QuickBooks Sole Trader
// import; do not treat a passing suite here as milestone-6 green for the
// QuickBooks path.

const figures: PeriodFigures = {
  tradeIncome: 4250,
  expensesByBox: { "12": 161.6, "14": 71.4, "16": 152 },
  totalExpenses: 385,
  profit: 3865,
};

describe("QUICKBOOKS_FORMAT_STATUS", () => {
  it("stays amber until independently verified against a real QuickBooks import", () => {
    expect(QUICKBOOKS_FORMAT_STATUS).toBe("amber_unverified");
  });
});

describe("generateQuickBooksCsv", () => {
  it("produces a Date,Description,Amount header (section 6.9)", () => {
    const csv = generateQuickBooksCsv(figures, SA103_BOXES_SEED, "2026-07-05");
    expect(csv.split("\n")[0]).toBe("Date,Description,Amount");
  });

  it("writes one row per non-zero box, expenses negative, income positive", () => {
    const csv = generateQuickBooksCsv(figures, SA103_BOXES_SEED, "2026-07-05");
    expect(csv).toContain("07/05/2026,SA103 Box 12: Other direct costs,-161.60");
    expect(csv).toContain("Trade income,4250.00");
  });

  it("omits zero-amount boxes", () => {
    const csv = generateQuickBooksCsv(
      { ...figures, expensesByBox: { "12": 0, "14": 71.4 } },
      SA103_BOXES_SEED,
      "2026-07-05",
    );
    expect(csv).not.toContain("Box 12");
    expect(csv).toContain("Box 14");
  });
});
