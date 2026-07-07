import { randomUUID } from "node:crypto";

export interface DuplicateCandidate {
  sourceRef: string;
  vendor: string;
  amount: number;
  date: Date;
  source: "email" | "statement" | "manual";
}

export interface DuplicateGroup {
  groupId: string;
  /** The card line — proves payment (section 6.5). */
  primarySourceRef: string;
  /** Every member, including the primary. */
  memberSourceRefs: string[];
}

const AMOUNT_EPSILON = 0.005;
const DEFAULT_WINDOW_DAYS = 3;

function daysBetween(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime()) / 86_400_000;
}

function normaliseVendorTokens(vendor: string): Set<string> {
  return new Set(
    vendor
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 2), // drop short noise tokens ("a", "of", card-network codes)
  );
}

/** Vendor similarity tiebreaker (section 6.5): substring or shared-token match. */
export function vendorsSimilar(a: string, b: string): boolean {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al.includes(bl) || bl.includes(al)) return true;

  const tokensA = normaliseVendorTokens(a);
  const tokensB = normaliseVendorTokens(b);
  for (const t of tokensA) {
    if (tokensB.has(t)) return true;
  }
  return false;
}

class UnionFind {
  private parent = new Map<string, string>();

  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    const p = this.parent.get(x)!;
    if (p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/**
 * Finds duplicate candidates across sources: equal amount within a ±3 day
 * window, vendor similarity as a tiebreaker (section 6.5). Returns groups
 * of size >= 2 only. Within each group, the statement-sourced line is
 * primary (it proves payment); if a group has no statement line, the
 * earliest-dated member is primary, with the lexicographically-first
 * source_ref as a final deterministic tiebreak (undocumented in the
 * brief — recorded in DECISIONS.md).
 */
export function findDuplicateGroups(
  candidates: DuplicateCandidate[],
  windowDays = DEFAULT_WINDOW_DAYS,
): DuplicateGroup[] {
  const uf = new UnionFind();
  for (const c of candidates) uf.find(c.sourceRef); // ensure every candidate has a root even if isolated

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i]!;
      const b = candidates[j]!;
      if (Math.abs(a.amount - b.amount) > AMOUNT_EPSILON) continue;
      if (daysBetween(a.date, b.date) > windowDays) continue;
      if (!vendorsSimilar(a.vendor, b.vendor)) continue;
      uf.union(a.sourceRef, b.sourceRef);
    }
  }

  const byRoot = new Map<string, DuplicateCandidate[]>();
  for (const c of candidates) {
    const root = uf.find(c.sourceRef);
    const list = byRoot.get(root) ?? [];
    list.push(c);
    byRoot.set(root, list);
  }

  const groups: DuplicateGroup[] = [];
  for (const members of byRoot.values()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort((a, b) => {
      if (a.source === "statement" && b.source !== "statement") return -1;
      if (b.source === "statement" && a.source !== "statement") return 1;
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      return a.sourceRef.localeCompare(b.sourceRef);
    });
    groups.push({
      groupId: `dup_${randomUUID()}`,
      primarySourceRef: sorted[0]!.sourceRef,
      memberSourceRefs: sorted.map((m) => m.sourceRef),
    });
  }

  return groups;
}
