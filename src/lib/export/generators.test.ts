import { describe, it, expect } from "vitest";
import { generateGenericMtdCsv } from "./generators";
import { SA103_BOXES_SEED } from "@/lib/workbook/schema";
import type { PeriodFigures } from "./figures";

// generateQuickBooksCsv has its own test file (quickbooks.test.ts),
// alongside its own isolated source file (quickbooks.ts) — see that
// file's header comment for why (amber status, single-file correction).

const figures: PeriodFigures = {
  tradeIncome: 4250,
  expensesByBox: { "12": 161.6, "14": 71.4, "16": 152 },
  totalExpenses: 385,
  profit: 3865,
};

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
