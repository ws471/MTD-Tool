import { describe, it, expect } from "vitest";
import { buildRevenueEntryFromInvoice, type InvoiceExtraction, type InvoicePdfParser } from "./invoice";

/**
 * Offline coverage of the invoice → revenue-entry pre-fill (section 6.7).
 * The real AnthropicInvoiceParser (src/lib/ai/anthropic-invoice-parser.ts)
 * is exercised against the live API + the fixture PDF by
 * scripts/milestone6-checks.ts; here a fixture parser stands in so the
 * pre-fill mapping is tested deterministically with no network.
 */
class FixtureInvoiceParser implements InvoicePdfParser {
  constructor(private extraction: InvoiceExtraction) {}
  async parse(): Promise<InvoiceExtraction> {
    return this.extraction;
  }
}

// Matches the fixture PDF fixtures/invoices/PB-2026-014.pdf.
const ORBITAL: InvoiceExtraction = {
  client: "Orbital Systems",
  invoiceNumber: "PB-2026-014",
  date: "2026-05-16",
  total: 4250,
};

describe("buildRevenueEntryFromInvoice (section 6.7)", () => {
  it("pre-fills a self-employment revenue entry from a parsed invoice", async () => {
    const parser = new FixtureInvoiceParser(ORBITAL);
    const extraction = await parser.parse();
    const entry = buildRevenueEntryFromInvoice(extraction, "PB-2026-014.pdf");

    expect(entry).toEqual({
      date: "2026-05-16",
      description: "Orbital Systems, invoice PB-2026-014",
      amount: "4250.00",
      type: "self_employment",
      source: "invoice_pdf",
      source_ref: "PB-2026-014.pdf",
      reference: "PB-2026-014",
    });
  });

  it("uses the filename as source_ref so a re-upload dedupes (section 5.1)", async () => {
    const entry = buildRevenueEntryFromInvoice(ORBITAL, "PB-2026-014.pdf");
    expect(entry.source_ref).toBe("PB-2026-014.pdf");
  });
});
