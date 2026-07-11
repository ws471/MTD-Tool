import { describe, it, expect } from "vitest";
import { InMemoryWorkbookStore } from "@/lib/workbook/memory-store";
import { WORKBOOK_TABS } from "@/lib/workbook/types";
import { provisionWorkbook } from "./onboarding";

const SA_EMAIL = "sa@project.iam.gserviceaccount.com";

describe("provisionWorkbook (section 4.2 first run)", () => {
  it("creates the canonical workbook, titled for the user, shared with the service account", async () => {
    const store = new InMemoryWorkbookStore();
    const result = await provisionWorkbook(
      { email: "will@example.com", workbookId: null },
      store,
      SA_EMAIL,
    );

    expect(result.created).toBe(true);
    expect(store.titleOf(result.workbookId)).toBe("MTD Tool - will@example.com");
    expect(store.sharedWith(result.workbookId)).toEqual([SA_EMAIL]);
    for (const tab of WORKBOOK_TABS) {
      const grid = await store.readTab(result.workbookId, tab);
      expect(grid.length, `tab ${tab} should be non-empty`).toBeGreaterThan(0);
    }
  });

  it("is idempotent: an onboarded user passes through and the store is never touched", async () => {
    const store = new InMemoryWorkbookStore();
    const result = await provisionWorkbook(
      { email: "will@example.com", workbookId: "wb_existing" },
      store,
      SA_EMAIL,
    );
    expect(result).toEqual({ workbookId: "wb_existing", created: false });
    expect(store.spreadsheetCount()).toBe(0);
  });
});
