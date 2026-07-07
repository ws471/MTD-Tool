export interface ResolvePatch {
  source_ref: string;
  needs_review: "FALSE";
  review_notes: string;
}

/** Stage 3 (section 6.6): Resolve clears the flag, optionally updating the note first. */
export function resolveFlagged(sourceRef: string, finalNote = ""): ResolvePatch {
  return { source_ref: sourceRef, needs_review: "FALSE", review_notes: finalNote };
}
