import { describe, it, expect } from "vitest";
import { findDuplicateGroups, vendorsSimilar, type DuplicateCandidate } from "./match";

describe("vendorsSimilar", () => {
  it("matches a PayPal-tagged card line against the underlying merchant", () => {
    expect(vendorsSimilar("PAYPAL *MIDJOURNEY", "Midjourney")).toBe(true);
  });

  it("matches identical vendor names", () => {
    expect(vendorsSimilar("Adobe", "Adobe")).toBe(true);
  });

  it("does not match unrelated vendors", () => {
    expect(vendorsSimilar("Tesco", "Adobe Systems")).toBe(false);
  });
});

describe("findDuplicateGroups", () => {
  it("groups a card line and email receipt for the same purchase (section 6.5)", () => {
    const candidates: DuplicateCandidate[] = [
      { sourceRef: "amex.csv:1", vendor: "ADOBE SYSTEMS", amount: 59.0, date: new Date(2025, 7, 18), source: "statement" },
      { sourceRef: "msg_adobe_1", vendor: "Adobe", amount: 59.0, date: new Date(2025, 7, 18), source: "email" },
      { sourceRef: "amex.csv:2", vendor: "TESCO", amount: 41.6, date: new Date(2026, 0, 9), source: "statement" },
    ];
    const groups = findDuplicateGroups(candidates);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.memberSourceRefs.sort()).toEqual(["amex.csv:1", "msg_adobe_1"]);
    expect(groups[0]!.primarySourceRef).toBe("amex.csv:1"); // the card line proves payment
  });

  it("groups the mockup's Midjourney via-PayPal pair exactly (£23.50, same day)", () => {
    const candidates: DuplicateCandidate[] = [
      {
        sourceRef: "amex.csv:13",
        vendor: "PAYPAL *MIDJOURNEY",
        amount: 23.5,
        date: new Date(2025, 7, 8),
        source: "statement",
      },
      {
        sourceRef: "msg_midjourney_paypal_1",
        vendor: "Midjourney",
        amount: 23.5,
        date: new Date(2025, 7, 8),
        source: "email",
      },
    ];
    const groups = findDuplicateGroups(candidates);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.primarySourceRef).toBe("amex.csv:13");
  });

  it("does not group amounts that differ", () => {
    const candidates: DuplicateCandidate[] = [
      { sourceRef: "a", vendor: "Adobe", amount: 59.0, date: new Date(2025, 7, 18), source: "statement" },
      { sourceRef: "b", vendor: "Adobe", amount: 60.0, date: new Date(2025, 7, 18), source: "email" },
    ];
    expect(findDuplicateGroups(candidates)).toHaveLength(0);
  });

  it("does not group dates more than 3 days apart", () => {
    const candidates: DuplicateCandidate[] = [
      { sourceRef: "a", vendor: "Adobe", amount: 59.0, date: new Date(2025, 7, 1), source: "statement" },
      { sourceRef: "b", vendor: "Adobe", amount: 59.0, date: new Date(2025, 7, 10), source: "email" },
    ];
    expect(findDuplicateGroups(candidates)).toHaveLength(0);
  });

  it("does not group same amount/date but dissimilar vendors (coincidental match)", () => {
    const candidates: DuplicateCandidate[] = [
      { sourceRef: "a", vendor: "Tesco", amount: 20.0, date: new Date(2025, 7, 1), source: "statement" },
      { sourceRef: "b", vendor: "Screwfix", amount: 20.0, date: new Date(2025, 7, 1), source: "email" },
    ];
    expect(findDuplicateGroups(candidates)).toHaveLength(0);
  });

  it("leaves isolated (non-duplicate) transactions out of any group", () => {
    const candidates: DuplicateCandidate[] = [
      { sourceRef: "a", vendor: "Adobe", amount: 59.0, date: new Date(2025, 7, 18), source: "statement" },
    ];
    expect(findDuplicateGroups(candidates)).toHaveLength(0);
  });
});
