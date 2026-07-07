import type { VendorDecision, VendorRuleRow } from "@/lib/workbook/types";

export interface ClassificationCacheEntry {
  normalisedVendor: string;
  decision: VendorDecision | "not_sure";
  sa103Box: string;
  source: "rules" | "ai" | "manual";
}

export interface ClassifiableLine {
  sourceRef: string;
  rawDescription: string;
}

export interface ClassificationResult {
  sourceRef: string;
  vendor: string;
  decision: VendorDecision | "not_sure";
  sa103Box: string;
  classifier: "rules" | "ai" | "manual";
}

/**
 * Batched AI classifier interface (section 8: "AI always batched many
 * items per call"). The real implementation calls the Anthropic API; the
 * fake used in offline tests returns deterministic fixture-driven results
 * with no network access.
 */
export interface AiLineClassifier {
  classifyBatch(lines: ClassifiableLine[]): Promise<
    Array<{ sourceRef: string; vendor: string; decision: VendorDecision | "not_sure"; sa103Box: string }>
  >;
}

/**
 * Normalises a raw statement description into a stable cache key. Not a
 * full vendor-entity resolver — strips punctuation/reference noise and
 * lowercases, which is enough for the same recurring merchant to key
 * identically across statement lines (the common case this cache exists
 * to speed up). Documented as a design choice in DECISIONS.md.
 */
export function normaliseVendorKey(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\b\d{3,}\b/g, " ") // strip long reference/store numbers
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Matches a raw description against vendor_rules (section 6.3, 6.6). */
export function matchVendorRule(
  rawDescription: string,
  rules: VendorRuleRow[],
): VendorRuleRow | null {
  const upper = rawDescription.toUpperCase();
  for (const rule of rules) {
    const target = rule.match.toUpperCase();
    const hit = rule.match_type === "exact" ? upper === target : upper.includes(target);
    if (hit) return rule;
  }
  return null;
}

/**
 * Two-stage classifier (section 6.3): vendor_rules and
 * classification_cache first, batched AI on the unknown remainder. Never
 * lets one item's failure abort the batch (section 8) — if the AI
 * classifier throws, every remaining unknown line falls back to
 * "not_sure" with classifier "manual" so the app degrades to a flagged
 * review item rather than losing the row.
 */
export async function classifyStatementLines(
  lines: ClassifiableLine[],
  rules: VendorRuleRow[],
  cache: ClassificationCacheEntry[],
  ai: AiLineClassifier,
): Promise<{ results: ClassificationResult[]; newCacheEntries: ClassificationCacheEntry[] }> {
  const cacheByKey = new Map(cache.map((c) => [c.normalisedVendor, c]));
  const results: ClassificationResult[] = [];
  const unresolved: ClassifiableLine[] = [];

  for (const line of lines) {
    const ruleHit = matchVendorRule(line.rawDescription, rules);
    if (ruleHit) {
      results.push({
        sourceRef: line.sourceRef,
        vendor: ruleHit.match,
        decision: ruleHit.decision,
        sa103Box: ruleHit.default_sa103_box,
        classifier: "rules",
      });
      continue;
    }

    const key = normaliseVendorKey(line.rawDescription);
    const cacheHit = cacheByKey.get(key);
    if (cacheHit) {
      results.push({
        sourceRef: line.sourceRef,
        vendor: line.rawDescription,
        decision: cacheHit.decision,
        sa103Box: cacheHit.sa103Box,
        classifier: cacheHit.source,
      });
      continue;
    }

    unresolved.push(line);
  }

  const newCacheEntries: ClassificationCacheEntry[] = [];
  if (unresolved.length > 0) {
    let aiResults: Awaited<ReturnType<AiLineClassifier["classifyBatch"]>> = [];
    try {
      aiResults = await ai.classifyBatch(unresolved);
    } catch {
      aiResults = []; // fall through to the not_sure fallback below for every unresolved line
    }
    const bySourceRef = new Map(aiResults.map((r) => [r.sourceRef, r]));

    for (const line of unresolved) {
      const hit = bySourceRef.get(line.sourceRef);
      if (hit) {
        results.push({
          sourceRef: line.sourceRef,
          vendor: hit.vendor,
          decision: hit.decision,
          sa103Box: hit.sa103Box,
          classifier: "ai",
        });
        const key = normaliseVendorKey(line.rawDescription);
        if (!cacheByKey.has(key)) {
          const entry: ClassificationCacheEntry = {
            normalisedVendor: key,
            decision: hit.decision,
            sa103Box: hit.sa103Box,
            source: "ai",
          };
          newCacheEntries.push(entry);
          cacheByKey.set(key, entry);
        }
      } else {
        results.push({
          sourceRef: line.sourceRef,
          vendor: line.rawDescription,
          decision: "not_sure",
          sa103Box: "",
          classifier: "manual",
        });
      }
    }
  }

  return { results, newCacheEntries };
}
