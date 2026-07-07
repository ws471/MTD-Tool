import { describe, it, expect } from "vitest";
import { generateQuickBooksCsv, generateGenericMtdCsv } from "./generators";
import { SA103_BOXES_SEED } from "@/lib/workbook/schema";
import type { PeriodFigures } from "./figures";

const figures: PeriodFigures = {
  tradeIncome: 4250,
  expensesByBox: { "12": 161.6, "14": 71.4, "16": 152 },
  totalExpenses: 385,
  profit: 3865,
};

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

describe("generateGenericMtdCsv", () => {
  it("produces category totals per period (section 6.9)", () => {
    const csv = generateGenericMtdCsv(figures, SA103_BOXES_SEED, "2026-27", "Q1");
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("Tax Year,Period,Category,Amount");
    expect(csv).toContain("2026-27,Q1,Trade income,4250.00");
    expect(csv).toContain("Total allowable expenses,385.00");
    expect(csv).toContain("Profit,3865.00");
  });
});
