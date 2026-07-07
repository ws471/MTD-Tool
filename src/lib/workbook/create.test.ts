import { describe, it, expect, beforeEach } from "vitest";
import { InMemoryWorkbookStore } from "./memory-store";
import { createUserWorkbook, SEEDED_TAX_YEARS } from "./create";
import { WORKBOOK_TABS, TRANSACTIONS_HEADERS, SA103_BOXES_HEADERS } from "./types";
import { gridToSa103Boxes } from "./rows";

describe("createUserWorkbook", () => {
  let store: InMemoryWorkbookStore;

  beforeEach(() => {
    store = new InMemoryWorkbookStore();
  });

  it("creates all six canonical tabs (section 5.1)", async () => {
    const id = await createUserWorkbook(store, {
      title: "MTD Tool - Test User",
      serviceAccountEmail: "svc@example.iam.gserviceaccount.com",
    });

    for (const tab of WORKBOOK_TABS) {
      const grid = await store.readTab(id, tab);
      expect(grid.length).toBeGreaterThan(0);
    }
  });

  it("writes the transactions header row exactly, matching the workbook schema", async () => {
    const id = await createUserWorkbook(store, {
      title: "t",
      serviceAccountEmail: "svc@example.com",
    });
    const grid = await store.readTab(id, "transactions");
    expect(grid[0]).toEqual(TRANSACTIONS_HEADERS);
  });

  it("seeds sa103_boxes with all 14 boxes (10-23) plus the footnote row", async () => {
    const id = await createUserWorkbook(store, {
      title: "t",
      serviceAccountEmail: "svc@example.com",
    });
    const grid = await store.readTab(id, "sa103_boxes");
    expect(grid[0]).toEqual(SA103_BOXES_HEADERS);

    const boxes = gridToSa103Boxes(grid);
    expect(boxes).toHaveLength(15); // 14 boxes + footnote row
    expect(boxes.map((b) => b.box).filter(Boolean)).toEqual([
      "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23",
    ]);
    expect(boxes.at(-1)!.notes).toContain("Verify numbering");
  });

  it("seeds the README tab with content, no em dashes (hard rule 7)", async () => {
    const id = await createUserWorkbook(store, {
      title: "t",
      serviceAccountEmail: "svc@example.com",
    });
    const grid = await store.readTab(id, "README");
    expect(grid.length).toBeGreaterThan(10);
    const allText = grid.map((r) => r[0]).join("\n");
    expect(allText).not.toContain("—"); // em dash
    expect(allText).toContain("source of truth");
  });

  it("seeds the summary tab for both configured tax years", async () => {
    const id = await createUserWorkbook(store, {
      title: "t",
      serviceAccountEmail: "svc@example.com",
    });
    const grid = await store.readTab(id, "summary");
    const headerRow = grid.find((r) => r[0] === "Allowable expenses by SA103 box");
    expect(headerRow).toEqual(["Allowable expenses by SA103 box", ...SEEDED_TAX_YEARS]);

    const box25Row = grid.find((r) => r[0]?.startsWith("Box 25"));
    expect(box25Row).toBeDefined();
    // Leading "=" is required for the Sheets values API to treat the cell
    // as a formula rather than literal text (see schema.ts / DECISIONS.md
    // "Milestone 6").
    expect(box25Row![1]).toMatch(/^=SUM\(B\d+:B\d+\)$/);

    const profitRow = grid.find((r) => r[0]?.startsWith("Trade profit"));
    expect(profitRow).toBeDefined();
  });

  it("shares the workbook with the service account as editor", async () => {
    const id = await createUserWorkbook(store, {
      title: "t",
      serviceAccountEmail: "svc@example.iam.gserviceaccount.com",
    });
    expect(store.sharedWith(id)).toContain("svc@example.iam.gserviceaccount.com");
  });

  it("isolates two users' workbooks completely (foundation milestone acceptance test)", async () => {
    const id1 = await createUserWorkbook(store, { title: "User One", serviceAccountEmail: "svc@example.com" });
    const id2 = await createUserWorkbook(store, { title: "User Two", serviceAccountEmail: "svc@example.com" });

    expect(id1).not.toBe(id2);

    // Writing to one workbook must never appear in the other.
    await store.appendRows(id1, "vendor_rules", [["Amazon", "contains", "business", "12", "2026-01-01"]]);
    const rulesForUser2 = await store.readTab(id2, "vendor_rules");
    expect(rulesForUser2.length).toBe(1); // header row only
  });
});
