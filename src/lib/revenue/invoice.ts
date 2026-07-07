import type { NewRevenueInput } from "@/lib/workbook/rows";

export interface InvoiceExtraction {
  client: string;
  invoiceNumber: string;
  date: string; // ISO
  total: number;
}

/**
 * Invoice PDF parser interface (section 6.7). Real implementation calls
 * the Anthropic API with the PDF as a document content block; the fake
 * used in offline tests reads the fixture invoice's known fields with no
 * network access.
 */
export interface InvoicePdfParser {
  parse(pdfBytes: Buffer): Promise<InvoiceExtraction>;
}

/**
 * Builds a pre-filled self-employment revenue entry from a parsed
 * invoice, for confirmation with every field editable (section 6.7: "the
 * user's own template may not always parse cleanly").
 */
export function buildRevenueEntryFromInvoice(
  extraction: InvoiceExtraction,
  sourceFilename: string,
): NewRevenueInput {
  return {
    date: extraction.date,
    description: `${extraction.client}, invoice ${extraction.invoiceNumber}`,
    amount: extraction.total.toFixed(2),
    type: "self_employment",
    source: "invoice_pdf",
    source_ref: sourceFilename,
    reference: extraction.invoiceNumber,
  };
}
