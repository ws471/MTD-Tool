import Anthropic from "@anthropic-ai/sdk";
import type { AiLineClassifier, ClassifiableLine } from "@/lib/csv/classify";

/**
 * Real AI classifier for the CSV two-stage classifier's AI stage
 * (section 6.3, 8). Runtime model is Sonnet-class (claude-sonnet-5), a
 * cost decision distinct from which model built this app — see
 * DECISIONS.md. Batched: one API call per classifyBatch invocation,
 * regardless of line count (section 8).
 */
export class AnthropicLineClassifier implements AiLineClassifier {
  private client: Anthropic;
  private model = "claude-sonnet-5";

  constructor(apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  async classifyBatch(lines: ClassifiableLine[]) {
    if (lines.length === 0) return [];

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system:
        "You classify UK sole-trader bank/card statement lines as business or personal expenses, " +
        "for the purpose of Self Assessment SA103 self-employment expense reporting. " +
        "For business items, choose the single best-fitting SA103 box number from: " +
        "10 (cost of goods), 12 (other direct costs / materials), 14 (car, van and travel), " +
        "15 (rent, rates, power, insurance), 16 (phone, office, software subscriptions), " +
        "17 (advertising and entertainment), 19 (bank and card charges), 21 (accountancy/legal fees), " +
        "23 (other business expenses). If you cannot tell whether an item is business or personal, " +
        'return "not_sure" and an empty sa103Box.',
      messages: [
        {
          role: "user",
          content: JSON.stringify(
            lines.map((l) => ({ sourceRef: l.sourceRef, description: l.rawDescription })),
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
                    sourceRef: { type: "string" },
                    vendor: { type: "string" },
                    decision: { type: "string", enum: ["business", "personal", "not_sure"] },
                    sa103Box: { type: "string" },
                  },
                  required: ["sourceRef", "vendor", "decision", "sa103Box"],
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
    const parsed = JSON.parse(textBlock.text) as {
      results: Array<{ sourceRef: string; vendor: string; decision: "business" | "personal" | "not_sure"; sa103Box: string }>;
    };
    return parsed.results;
  }
}
