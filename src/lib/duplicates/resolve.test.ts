import { describe, it, expect } from "vitest";
import { confirmDuplicateGroup, rejectDuplicateGroup, isCountedTowardTotals } from "./resolve";
import type { DuplicateGroup } from "./match";

const group: DuplicateGroup = {
  groupId: "dup_1",
  primarySourceRef: "amex.csv:1",
  memberSourceRefs: ["amex.csv:1", "msg_1"],
};

describe("confirmDuplicateGroup", () => {
  it("sets dup_primary TRUE on the card line and FALSE on the rest (section 6.5)", () => {
    const patches = confirmDuplicateGroup(group);
    expect(patches).toEqual([
      { source_ref: "amex.csv:1", dup_group: "dup_1", dup_primary: "TRUE" },
      { source_ref: "msg_1", dup_group: "dup_1", dup_primary: "FALSE" },
    ]);
  });
});

describe("rejectDuplicateGroup", () => {
  it("clears dup_group and dup_primary for every member", () => {
    const patches = rejectDuplicateGroup(group);
    expect(patches).toEqual([
      { source_ref: "amex.csv:1", dup_group: "", dup_primary: "" },
      { source_ref: "msg_1", dup_group: "", dup_primary: "" },
    ]);
  });
});

describe("isCountedTowardTotals", () => {
  it("counts primaries and non-duplicates, excludes suppressed duplicates", () => {
    expect(isCountedTowardTotals({ dup_primary: "TRUE" })).toBe(true);
    expect(isCountedTowardTotals({ dup_primary: "" })).toBe(true);
    expect(isCountedTowardTotals({ dup_primary: "FALSE" })).toBe(false);
  });
});
