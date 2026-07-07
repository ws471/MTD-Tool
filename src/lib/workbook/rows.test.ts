import { describe, it, expect } from "vitest";
import {
  gridToTransactions,
  transactionToRow,
  buildTransactionRow,
  dedupeBySourceRef,
  gridToObjects,
} from "./rows";
import { TRANSACTIONS_HEADERS } from "./types";

describe("gridToObjects", () => {
  it("maps by header name, not position (section 5.1)", () => {
    // Columns deliberately reordered vs. TRANSACTIONS_HEADERS to prove the
    // mapper does not assume canonical order.
    const grid = [
      ["vendor", "id", "date", "amount"],
      ["Adobe", "t001", "2026-06-01", "59.00"],
    ];
    const rows = gridToObjects<{ vendor: string; id: string; date: string; amount: string }>(
      grid,
      ["id", "date", "vendor", "amount"],
    );
    expect(rows).toEqual([{ vendor: "Adobe", id: "t001", date: "2026-06-01", amount: "59.00" }]);
  });

  it("throws when a required column is missing or renamed", () => {
    const grid = [["id", "date"], ["t001", "2026-06-01"]];
    expect(() => gridToObjects(grid, ["id", "date", "vendor"])).toThrow(/missing expected columns/);
  });

  it("returns an empty array for a header-only sheet", () => {
    const headerOnly = [TRANSACTIONS_HEADERS as unknown as string[]];
    expect(gridToObjects(headerOnly, TRANSACTIONS_HEADERS)).toEqual([]);
  });

  it("returns an empty array for a completely empty grid", () => {
    expect(gridToObjects([], TRANSACTIONS_HEADERS)).toEqual([]);
  });
});

describe("buildTransactionRow", () => {
  it("derives tax_year and mtd_quarter from the date, matching the workbook", () => {
    const row = buildTransactionRow({
      date: "2026-06-15",
      description: "Test",
      vendor: "Test Vendor",
      amount: "10.00",
      currency: "GBP",
      source: "statement",
      source_ref: "test.csv:1",
      status: "unprocessed",
      sa103_box: "",
      needs_review: "FALSE",
      review_notes: "",
      dup_group: "",
      dup_primary: "",
      classifier: "",
    });
    expect(row.tax_year).toBe("2026-27");
    expect(row.mtd_quarter).toBe("Q1");
    expect(row.id).toMatch(/^t_/);
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("round-trips through transactionToRow / gridToTransactions", () => {
    const built = buildTransactionRow({
      date: "2026-01-01",
      description: "Round trip",
      vendor: "Vendor",
      amount: "5.50",
      currency: "GBP",
      source: "email",
      source_ref: "msg_1",
      status: "business",
      sa103_box: "16",
      needs_review: "FALSE",
      review_notes: "",
      dup_group: "",
      dup_primary: "",
      classifier: "rules",
    });
    const grid = [TRANSACTIONS_HEADERS as unknown as string[], transactionToRow(built)];
    const [roundTripped] = gridToTransactions(grid);
    expect(roundTripped).toEqual(built);
  });
});

describe("dedupeBySourceRef", () => {
  const existing = [{ source_ref: "msg_1" }, { source_ref: "Amex_Jun25.csv:41" }];

  it("filters out candidates whose source_ref already exists", () => {
    const candidates = [
      { source_ref: "msg_1", note: "dup" },
      { source_ref: "msg_2", note: "new" },
    ];
    const { toWrite, skipped } = dedupeBySourceRef(candidates, existing);
    expect(toWrite).toEqual([{ source_ref: "msg_2", note: "new" }]);
    expect(skipped).toEqual([{ source_ref: "msg_1", note: "dup" }]);
  });

  it("also dedupes within the same incoming batch", () => {
    const candidates = [
      { source_ref: "msg_new" },
      { source_ref: "msg_new" }, // same batch, same ref — a second scan pass over identical mail
    ];
    const { toWrite, skipped } = dedupeBySourceRef(candidates, []);
    expect(toWrite).toHaveLength(1);
    expect(skipped).toHaveLength(1);
  });

  it("re-running an identical batch against itself produces zero new writes", () => {
    const batch = [
      { source_ref: "a" },
      { source_ref: "b" },
      { source_ref: "c" },
    ];
    const first = dedupeBySourceRef(batch, []);
    expect(first.toWrite).toHaveLength(3);

    // Second "run" against a store that now contains the first run's rows.
    const second = dedupeBySourceRef(batch, first.toWrite);
    expect(second.toWrite).toHaveLength(0);
    expect(second.skipped).toHaveLength(3);
  });
});
