import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import type { ParsedCsv } from "./types";

/** Parses raw CSV text into a header row plus data rows. */
export function parseCsv(content: string): ParsedCsv {
  const records = parse(content, {
    skip_empty_lines: true,
    relax_column_count: true,
  }) as string[][];

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }
  const [headers, ...rows] = records;
  return { headers: headers ?? [], rows };
}

/**
 * Stable fingerprint of a CSV's header row (section 6.3). Order and
 * exact header text both matter, since they determine whether a saved
 * column mapping still applies. Not a security hash — just a compact,
 * stable key for csv_mappings.header_fingerprint.
 */
export function headerFingerprint(headers: string[]): string {
  const normalised = headers.map((h) => h.trim().toLowerCase()).join("|");
  return createHash("sha256").update(normalised).digest("hex").slice(0, 16);
}
