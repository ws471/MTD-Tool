import Anthropic from "@anthropic-ai/sdk";
import type { InvoiceExtraction, InvoicePdfParser } from "@/lib/revenue/invoice";

/**
 * Real invoice-PDF parser (section 6.7): sends the user's invoice PDF to
 * Anthropic as a document content block and extracts the fields needed to
 * pre-fill a revenue entry. Runtime model is Sonnet-class
 * (claude-sonnet-5) — see DECISIONS.md — consistent with the email
 * extractor. The result is only ever a *pre-fill*: every field stays
 * user-editable on the confirmation screen (section 6.7: "the user's own
 * template may not always parse cleanly").
 */
export class AnthropicInvoiceParser implements InvoicePdfParser {
  private client: Anthropic;
  private model = "claude-sonnet-5";

  constructor(apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  async parse(pdfBytes: Buffer): Promise<InvoiceExtraction> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system:
        "You read a UK sole trader's own outgoing sales invoice (an invoice they issued to a client) " +
        "and extract four fields to pre-fill a revenue entry: the client name, the invoice number/reference, " +
        "the invoice date, and the total amount. Return the date as ISO yyyy-mm-dd. Return the total as a " +
        "plain number with no currency symbol or thousands separators. If a field is genuinely absent, use an " +
        "empty string for text or 0 for the total — do not guess.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: { type: "base64", media_type: "application/pdf", data: pdfBytes.toString("base64") },
            },
            { type: "text", text: "Extract the client, invoice number, date and total from this invoice." },
          ],
        },
      ],
      output_config: {
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: {
              client: { type: "string" },
              invoiceNumber: { type: "string" },
              date: { type: "string" },
              total: { type: "number" },
            },
            required: ["client", "invoiceNumber", "date", "total"],
            additionalProperties: false,
          },
        },
      },
    });

    const textBlock = response.content.find((b) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") {
      throw new Error("Anthropic invoice parse returned no text block");
    }
    return JSON.parse(textBlock.text) as InvoiceExtraction;
  }
}
