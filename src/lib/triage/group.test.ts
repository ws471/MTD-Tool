import { describe, it, expect } from "vitest";
import { groupBySupplier } from "./group";
import { buildTransactionRow } from "@/lib/workbook/rows";
import type { TransactionRow } from "@/lib/workbook/types";

function tx(overrides: Partial<Parameters<typeof buildTransactionRow>[0]>): TransactionRow {
  return buildTransactionRow({
    date: "2026-06-01",
    description: "x",
    vendor: "Amazon",
    amount: "10.00",
    currency: "GBP",
    source: "statement",
    source_ref: `ref_${Math.random()}`,
    status: "unprocessed",
    sa103_box: "",
    needs_review: "FALSE",
    review_notes: "",
    dup_group: "",
    dup_primary: "",
    classifier: "",
    ...overrides,
  });
}

describe("groupBySupplier", () => {
  it("groups only unprocessed and not_sure items, excluding decided ones", () => {
    const rows = [
      tx({ vendor: "Amazon", status: "unprocessed", source_ref: "a1" }),
      tx({ vendor: "Amazon", status: "business", source_ref: "a2" }), // already decided
      tx({ vendor: "Tesco", status: "not_sure", source_ref: "t1" }),
    ];
    const groups = groupBySupplier(rows);
    expect(groups.map((g) => g.vendor).sort()).toEqual(["Amazon", "Tesco"]);
    expect(groups.find((g) => g.vendor === "Amazon")!.count).toBe(1);
  });

  it("marks a supplier as mixed when item amounts vary (Amazon-style)", () => {
    const rows = [
      tx({ vendor: "Amazon", amount: "37.99", source_ref: "a1" }),
      tx({ vendor: "Amazon", amount: "64.99", source_ref: "a2" }),
    ];
    const groups = groupBySupplier(rows);
    expect(groups[0]!.mixed).toBe(true);
  });

  it("marks a supplier as not mixed when every item has the same amount (recurring subscription)", () => {
    const rows = [
      tx({ vendor: "Netflix", amount: "10.99", source_ref: "n1" }),
      tx({ vendor: "Netflix", amount: "10.99", source_ref: "n2" }),
    ];
    const groups = groupBySupplier(rows);
    expect(groups[0]!.mixed).toBe(false);
  });

  it("computes the correct running total per supplier", () => {
    const rows = [
      tx({ vendor: "Screwfix", amount: "12.40", source_ref: "s1" }),
      tx({ vendor: "Screwfix", amount: "42.10", source_ref: "s2" }),
    ];
    const groups = groupBySupplier(rows);
    expect(groups[0]!.total).toBeCloseTo(54.5, 2);
  });
});
