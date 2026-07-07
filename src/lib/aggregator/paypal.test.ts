import { describe, it, expect } from "vitest";
import { parsePayPalReceipt, vendorWithPayPalTag } from "./paypal";

describe("parsePayPalReceipt", () => {
  it("parses the underlying merchant from the fixture Midjourney receipt", () => {
    const result = parsePayPalReceipt(
      "Receipt for your payment to Midjourney Inc",
      "You sent a payment of GBP 23.50 GBP to Midjourney Inc. This transaction will appear as PAYPAL *MIDJOURNEY.",
    );
    expect(result.merchant).toBe("Midjourney");
  });

  it("falls back to null (PayPal group) when unparseable (section 6.2)", () => {
    const result = parsePayPalReceipt("Your PayPal statement is ready", "Log in to view your monthly statement.");
    expect(result.merchant).toBeNull();
  });
});

describe("vendorWithPayPalTag", () => {
  it("tags a resolved merchant with 'via PayPal'", () => {
    expect(vendorWithPayPalTag("Midjourney")).toEqual({ vendor: "Midjourney", tag: "via PayPal" });
  });

  it("falls back to a bare PayPal group with no tag when unresolved", () => {
    expect(vendorWithPayPalTag(null)).toEqual({ vendor: "PayPal", tag: null });
  });
});
