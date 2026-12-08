/**
 * Split-row source_ref derivation, in its own module because the Data
 * screen (a client component) renders the parent/child relationship and
 * must not pull split.ts's node-only row-building dependencies into the
 * browser bundle.
 */

/** Separator deriving a split row's source_ref from its parent's. */
export const SPLIT_REF_SEPARATOR = "::item";

/**
 * The parent source_ref a split row was derived from, or null for rows
 * that are not split items. The relationship is carried in source_ref
 * itself (`${parent}::item<N>`), so no extra workbook column is needed
 * and the canonical schema is untouched.
 */
export function parentSourceRefOf(sourceRef: string): string | null {
  const idx = sourceRef.lastIndexOf(SPLIT_REF_SEPARATOR);
  if (idx <= 0) return null;
  const suffix = sourceRef.slice(idx + SPLIT_REF_SEPARATOR.length);
  return /^\d+$/.test(suffix) ? sourceRef.slice(0, idx) : null;
}
