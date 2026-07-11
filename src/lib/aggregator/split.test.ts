import { describe, it, expect } from "vitest";
import {
  buildSplitRows,
  validateSplitSum,
  supersedeSplitParent,
  parentSourceRefOf,
  type ItemSplitDecision,
} from "./split";

describe("validateSplitSum", () => {
  it("accepts a split that sums exactly to the charge", () => {
    const decisions: ItemSplitDecision[] = [
      { description: "Digital calipers", amount: 21.5, decision: "business" },
      { description: "M3 fastener assortment", amount: 12.8, decision: "business" },
    ];
    expect(validateSplitSum(decisions, 34.3)).toBe(true);
  });

  it("rejects a split that does not sum to the charge", () => {
    const decisions: ItemSplitDecision[] = [
      { description: "Digital calipers", amount: 21.5, decision: "business" },
      { description: "M3 fastener assortment", amount: 12.0, decision: "business" }, // wrong
    ];
    expect(validateSplitSum(decisions, 34.3)).toBe(false);
  });
});

describe("buildSplitRows", () => {
  const original = {
    source_ref: "amex-like.csv:8",
    date: "2025-09-14",
    vendor: "Amazon",
    currency: "GBP",
    source: "statement" as const,
    classifier: "ai" as const,
  };

  it("writes split rows whose amounts sum exactly to the charge (section 6.4)", () => {
    const decisions: ItemSplitDecision[] = [
      { description: "Digital calipers", amount: 21.5, decision: "business", sa103Box: "12" },
      { description: "M3 fastener assortment", amount: 12.8, decision: "business", sa103Box: "12" },
    ];
    expect(validateSplitSum(decisions, 34.3)).toBe(true);

    const rows = buildSplitRows(original, decisions);
    expect(rows).toHaveLength(2);
    const sum = rows.reduce((s, r) => s + Number(r.amount), 0);
    expect(sum).toBeCloseTo(34.3, 2);
  });

  it("gives each split row a distinct, derived source_ref", () => {
    const rows = buildSplitRows(original, [
      { description: "A", amount: 10, decision: "business" },
      { description: "B", amount: 10, decision: "personal" },
    ]);
    expect(rows[0]!.source_ref).toBe("amex-like.csv:8::item1");
    expect(rows[1]!.source_ref).toBe("amex-like.csv:8::item2");
  });

  it("flags not_sure items for review and leaves personal items with no SA103 box", () => {
    const rows = buildSplitRows(original, [
      { description: "Maybe business", amount: 5, decision: "not_sure" },
      { description: "Personal item", amount: 5, decision: "personal", sa103Box: "16" },
    ]);
    expect(rows[0]!.needs_review).toBe("TRUE");
    expect(rows[0]!.sa103_box).toBe("");
    expect(rows[1]!.sa103_box).toBe(""); // personal never carries a box even if one was passed
  });

  it("throws when given zero decisions", () => {
    expect(() => buildSplitRows(original, [])).toThrow();
  });
});

describe("supersedeSplitParent", () => {
  it("produces the patch that removes the parent from totals and pre-flight while retaining it", () => {
    expect(supersedeSplitParent("amex-like.csv:8", 2)).toEqual({
      source_ref: "amex-like.csv:8",
      status: "superseded",
      needs_review: "FALSE",
      review_notes: "Superseded by 2 split rows",
    });
  });

  it("uses the singular for a one-item split", () => {
    expect(supersedeSplitParent("amex-like.csv:8", 1).review_notes).toBe("Superseded by 1 split row");
  });
});

describe("parentSourceRefOf", () => {
  const original = {
    source_ref: "amex-like.csv:8",
    date: "2025-09-14",
    vendor: "Amazon",
    currency: "GBP",
    source: "statement" as const,
    classifier: "ai" as const,
  };

  it("recovers the parent reference from every row buildSplitRows produces", () => {
    const rows = buildSplitRows(original, [
      { description: "A", amount: 5, decision: "business", sa103Box: "12" },
      { description: "B", amount: 5, decision: "personal" },
    ]);
    for (const row of rows) {
      expect(parentSourceRefOf(row.source_ref)).toBe(original.source_ref);
    }
  });

  it("returns null for rows that are not split items", () => {
    expect(parentSourceRefOf("amex-like.csv:8")).toBeNull();
    expect(parentSourceRefOf("msg_18f2a")).toBeNull();
    expect(parentSourceRefOf("weird::itemx")).toBeNull(); // non-numeric suffix is not a split ref
    expect(parentSourceRefOf("")).toBeNull();
  });
});
