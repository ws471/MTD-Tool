import { describe, it, expect } from "vitest";
import { resolveFlagged } from "./stage3";

describe("resolveFlagged", () => {
  it("clears the flag (section 6.6)", () => {
    expect(resolveFlagged("t1")).toEqual({ source_ref: "t1", needs_review: "FALSE", review_notes: "" });
  });

  it("can update the note when resolving", () => {
    expect(resolveFlagged("t1", "Confirmed business, receipt on file")).toEqual({
      source_ref: "t1",
      needs_review: "FALSE",
      review_notes: "Confirmed business, receipt on file",
    });
  });
});
