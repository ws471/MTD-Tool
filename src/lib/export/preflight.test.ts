import { describe, it, expect } from "vitest";
import { runPreflight } from "./preflight";
import { buildTransactionRow } from "@/lib/workbook/rows";
import type { TransactionRow } from "@/lib/workbook/types";

function tx(overrides: Partial<Parameters<typeof buildTransactionRow>[0]>): TransactionRow {
  return buildTransactionRow({
    date: "2026-05-01",
    description: "",
    vendor: "",
    amount: "10",
    currency: "GBP",
    source: "statement",
    source_ref: `ref_${Math.random()}`,
    status: "business",
    sa103_box: "16",
    needs_review: "FALSE",
    review_notes: "",
    dup_group: "",
    dup_primary: "",
    classifier: "",
    ...overrides,
  });
}

describe("runPreflight", () => {
  it("passes when everything is sorted and there are no open duplicates (section 6.9)", () => {
    const result = runPreflight([tx({ status: "business" }), tx({ status: "personal" })], "2026-27", "Q1", false);
    expect(result.unsortedCount).toBe(0);
    expect(result.openDuplicatesCount).toBe(0);
    expect(result.readyToFile).toBe(true);
  });

  it("counts unprocessed and not_sure items as unsorted", () => {
    const result = runPreflight(
      [tx({ status: "unprocessed" }), tx({ status: "not_sure" }), tx({ status: "business" })],
      "2026-27",
      "Q1",
      false,
    );
    expect(result.unsortedCount).toBe(2);
    expect(result.readyToFile).toBe(false);
  });

  it("counts an open (unconfirmed) duplicate group and blocks filing", () => {
    const result = runPreflight(
      [
        tx({ status: "business", dup_group: "dup_1", dup_primary: "" }),
        tx({ status: "business", dup_group: "dup_1", dup_primary: "" }),
      ],
      "2026-27",
      "Q1",
      false,
    );
    expect(result.openDuplicatesCount).toBe(1);
    expect(result.readyToFile).toBe(false);
  });

  it("does not count a confirmed duplicate group as open", () => {
    const result = runPreflight(
      [
        tx({ status: "business", dup_group: "dup_1", dup_primary: "TRUE" }),
        tx({ status: "business", dup_group: "dup_1", dup_primary: "FALSE" }),
      ],
      "2026-27",
      "Q1",
      false,
    );
    expect(result.openDuplicatesCount).toBe(0);
    expect(result.readyToFile).toBe(true);
  });

  it("counts flagged items without blocking filing on their own", () => {
    const result = runPreflight([tx({ status: "business", needs_review: "TRUE" })], "2026-27", "Q1", false);
    expect(result.flaggedCount).toBe(1);
    expect(result.readyToFile).toBe(true); // flagged items don't block filing, only unsorted/open-dup do (section 6.9)
  });

  it("only considers items within the requested period", () => {
    const result = runPreflight(
      [tx({ status: "unprocessed", date: "2025-05-01" })], // 2025-26, not 2026-27
      "2026-27",
      "Q1",
      false,
    );
    expect(result.unsortedCount).toBe(0);
  });

  it("a superseded split parent never blocks filing: not unsorted, not flagged, not an open duplicate", () => {
    const result = runPreflight(
      [
        tx({ status: "superseded", review_notes: "Superseded by 2 split rows" }),
        tx({ status: "business" }),
      ],
      "2026-27",
      "Q1",
      false,
    );
    expect(result.unsortedCount).toBe(0);
    expect(result.flaggedCount).toBe(0);
    expect(result.openDuplicatesCount).toBe(0);
    expect(result.readyToFile).toBe(true);
  });
});
