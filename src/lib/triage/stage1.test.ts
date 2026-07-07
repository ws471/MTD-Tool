import { describe, it, expect } from "vitest";
import { decideSupplier } from "./stage1";
import type { SupplierGroup } from "./group";

const group: SupplierGroup = {
  vendor: "Screwfix",
  sourceRefs: ["s1", "s2", "s3"],
  count: 3,
  total: 108.6,
  mixed: false,
};

describe("decideSupplier", () => {
  it("patches every item in the group with the decision (section 6.6)", () => {
    const { patches } = decideSupplier(group, "business");
    expect(patches).toHaveLength(3);
    expect(patches.every((p) => p.status === "business" && p.needs_review === "FALSE")).toBe(true);
  });

  it("writes a vendor_rules entry so future imports auto-sort", () => {
    const { newVendorRule } = decideSupplier(group, "business", new Date(2026, 5, 1));
    expect(newVendorRule).toEqual({
      match: "Screwfix",
      match_type: "contains",
      decision: "business",
      default_sa103_box: "",
      added: "2026-06-01",
    });
  });

  it("supports a personal decision the same way", () => {
    const { patches, newVendorRule } = decideSupplier(group, "personal");
    expect(patches.every((p) => p.status === "personal")).toBe(true);
    expect(newVendorRule.decision).toBe("personal");
  });
});
