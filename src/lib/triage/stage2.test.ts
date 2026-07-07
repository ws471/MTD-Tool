import { describe, it, expect } from "vitest";
import { categoriseItems } from "./stage2";

describe("categoriseItems", () => {
  it("applies one SA103 box to multiple selected items in a single batch (section 6.6)", () => {
    const patches = categoriseItems(["t1", "t2", "t3"], "16", false);
    expect(patches).toEqual([
      { source_ref: "t1", sa103_box: "16", needs_review: "FALSE" },
      { source_ref: "t2", sa103_box: "16", needs_review: "FALSE" },
      { source_ref: "t3", sa103_box: "16", needs_review: "FALSE" },
    ]);
  });

  it("flags for review when the category is uncertain", () => {
    const [patch] = categoriseItems(["t1"], "14", true);
    expect(patch!.needs_review).toBe("TRUE");
  });
});
