export interface CategorisePatch {
  source_ref: string;
  sa103_box: string;
  needs_review: "TRUE" | "FALSE";
}

/**
 * Stage 2 (section 6.6): assigns an SA103 box to one or more business
 * items in a single batched patch (multi-select batch category
 * application). `flagged` sets needs_review TRUE for genuine uncertainty
 * about the category, independent of whether a box was chosen.
 */
export function categoriseItems(sourceRefs: string[], sa103Box: string, flagged: boolean): CategorisePatch[] {
  return sourceRefs.map((source_ref) => ({
    source_ref,
    sa103_box: sa103Box,
    needs_review: flagged ? "TRUE" : "FALSE",
  }));
}
