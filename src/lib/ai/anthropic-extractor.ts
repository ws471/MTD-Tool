import Anthropic from "@anthropic-ai/sdk";
import type { AiEmailExtractor, ExtractedField } from "@/lib/mail/pipeline";

/**
 * Real AI extractor for the email scan pipeline's AI stage (section 6.2
 * step 4, section 8). Runtime model is Sonnet-class (claude-sonnet-5) —
 * see DECISIONS.md. Batched: one API call per extractBatch invocation.
 * PDF attachments are not currently forwarded to the model (see
 * DECISIONS.md open items) — body-text extraction covers the fixture
 * set; wiring attachment bytes into the request is a credentialed-phase
 * task since it needs live testing against real receipt PDFs.
 */
export class AnthropicEmailExtractor implements AiEmailExtractor {
  private client: Anthropic;
  private model = "claude-sonnet-5";

  constructor(apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  async extractBatch(
    messages: Array<{ id: string; from: string; subject: string; bodyText: string; hasAttachment: boolean; date: string }>,
  ): Promise<ExtractedField[]> {
    if (messages.length === 0) return [];

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system:
        "You read emails for a UK sole trader's retrospective bookkeeping tool. For each email, decide " +
        "whether it references money moving (a receipt, order confirmation, renewal, refund, or subscription " +
        "notice) and extract the vendor, amount, currency, and date if present. Use the supplied message date " +
        "as the transaction date unless the email body states a different date. If the email is not " +
        "transactional (marketing, social, unrelated correspondence), set isTransactional to false and leave " +
        "the other fields null. If the email is transactional but states no amount (e.g. a freight quote " +
        "awaiting final pricing), set amount to null but isTransactional to true. Also classify direction: " +
        "\"expense\" for money the trader paid out (receipts, purchases, subscriptions, renewals — the default " +
        "for any ambiguous or non-transactional email), or \"revenue\" for a notice that the trader issued an " +
        "invoice or received a payment from a client. Revenue-direction emails are excluded downstream and " +
        "never become a transaction — only mark \"revenue\" when the email is clearly about money owed to or " +
        "received by the trader, not money they spent.",
      messages: [
        {
          role: "user",
          content: JSON.stringify(
            messages.map((m) => ({ id: m.id, from: m.from, subject: m.subject, body: m.bodyText, date: m.date })),
          ),
        },
      ],
      output_config: {
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: {
              results: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    isTransactional: { type: "boolean" },
                    vendor: { type: ["string", "null"] },
                    amount: { type: ["number", "null"] },
                    currency: { type: "string" },
                    date: { type: ["string", "null"] },
                    description: { type: "string" },
                    confidence: { type: "number" },
                    direction: { type: "string", enum: ["expense", "revenue"] },
                  },
                  required: [
                    "id",
                    "isTransactional",
                    "vendor",
                    "amount",
                    "currency",
                    "date",
                    "description",
                    "confidence",
                    "direction",
                  ],
                  additionalProperties: false,
                },
              },
            },
            required: ["results"],
            additionalProperties: false,
          },
        },
      },
    });

    const textBlock = response.content.find((b) => b.type === "text");
    if (!textBlock || textBlock.type !== "text") return [];
    const parsed = JSON.parse(textBlock.text) as { results: ExtractedField[] };
    return parsed.results;
  }
}
