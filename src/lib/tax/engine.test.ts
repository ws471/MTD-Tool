import { describe, it, expect } from "vitest";
import {
  deriveTaxYear,
  deriveMtdQuarter,
  parseTaxYear,
  quarterWindows,
  annualWindow,
  quartersUpTo,
} from "./engine";

/**
 * Regression cases taken directly from ledger-workbook-draft.xlsx
 * (transactions tab, columns B/Q/R), so this test ties the app's tax
 * engine to the canonical workbook per section 7.1 ("matching the
 * workbook formulas exactly"). Excel serial dates converted with the
 * standard 1899-12-30 epoch.
 */
const WORKBOOK_CASES: Array<{ serial: number; iso: string; taxYear: string; quarter: string }> = [
  { serial: 45820, iso: "2025-06-12", taxYear: "2025-26", quarter: "Q1" },
  { serial: 45821, iso: "2025-06-13", taxYear: "2025-26", quarter: "Q1" },
  { serial: 45888, iso: "2025-08-19", taxYear: "2025-26", quarter: "Q2" },
  { serial: 45904, iso: "2025-09-04", taxYear: "2025-26", quarter: "Q2" },
  { serial: 45982, iso: "2025-11-21", taxYear: "2025-26", quarter: "Q3" },
  { serial: 46027, iso: "2026-01-05", taxYear: "2025-26", quarter: "Q3" },
  { serial: 46030, iso: "2026-01-08", taxYear: "2025-26", quarter: "Q4" },
  { serial: 46077, iso: "2026-02-24", taxYear: "2025-26", quarter: "Q4" },
  { serial: 46122, iso: "2026-04-10", taxYear: "2026-27", quarter: "Q1" },
  { serial: 46158, iso: "2026-05-16", taxYear: "2026-27", quarter: "Q1" },
  { serial: 46175, iso: "2026-06-02", taxYear: "2026-27", quarter: "Q1" },
];

function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

describe("tax engine — matches the canonical workbook exactly", () => {
  for (const c of WORKBOOK_CASES) {
    it(`${c.iso} (serial ${c.serial}) -> tax_year ${c.taxYear}, quarter ${c.quarter}`, () => {
      const date = parseLocalDate(c.iso);
      expect(deriveTaxYear(date)).toBe(c.taxYear);
      expect(deriveMtdQuarter(date)).toBe(c.quarter);
    });
  }
});

describe("tax engine — boundary dates", () => {
  it("5 April belongs to the outgoing tax year (last day)", () => {
    expect(deriveTaxYear(new Date(2026, 3, 5))).toBe("2025-26");
    expect(deriveMtdQuarter(new Date(2026, 3, 5))).toBe("Q4");
  });

  it("6 April belongs to the incoming tax year (first day)", () => {
    expect(deriveTaxYear(new Date(2026, 3, 6))).toBe("2026-27");
    expect(deriveMtdQuarter(new Date(2026, 3, 6))).toBe("Q1");
  });

  it("5 July is the last day of Q1; 6 July is the first day of Q2", () => {
    expect(deriveMtdQuarter(new Date(2026, 6, 5))).toBe("Q1");
    expect(deriveMtdQuarter(new Date(2026, 6, 6))).toBe("Q2");
  });

  it("5 October is the last day of Q2; 6 October is the first day of Q3", () => {
    expect(deriveMtdQuarter(new Date(2026, 9, 5))).toBe("Q2");
    expect(deriveMtdQuarter(new Date(2026, 9, 6))).toBe("Q3");
  });

  it("5 January is the last day of Q3; 6 January is the first day of Q4", () => {
    expect(deriveMtdQuarter(new Date(2027, 0, 5))).toBe("Q3");
    expect(deriveMtdQuarter(new Date(2027, 0, 6))).toBe("Q4");
  });

  it("1 January (deep in Q3 by calendar, still Q3 by MTD quarter)", () => {
    expect(deriveMtdQuarter(new Date(2027, 0, 1))).toBe("Q3");
    expect(deriveTaxYear(new Date(2027, 0, 1))).toBe("2026-27");
  });

  it("31 December belongs to Q3 of the same tax year", () => {
    expect(deriveMtdQuarter(new Date(2026, 11, 31))).toBe("Q3");
  });
});

describe("parseTaxYear", () => {
  it("parses a standard tax year string", () => {
    expect(parseTaxYear("2026-27")).toEqual({ startYear: 2026, endYear: 2027 });
  });

  it("throws on malformed input", () => {
    expect(() => parseTaxYear("2026")).toThrow();
    expect(() => parseTaxYear("bogus")).toThrow();
  });
});

describe("quarterWindows", () => {
  it("returns the four quarters with statutory deadlines (section 6.1)", () => {
    const windows = quarterWindows("2026-27");
    expect(windows).toHaveLength(4);

    expect(windows[0]!.quarter).toBe("Q1");
    expect(windows[0]!.start).toEqual(new Date(2026, 3, 6));
    expect(windows[0]!.end).toEqual(new Date(2026, 6, 5));
    expect(windows[0]!.deadline).toEqual(new Date(2026, 7, 7)); // 7 Aug

    expect(windows[1]!.deadline).toEqual(new Date(2026, 10, 7)); // 7 Nov
    expect(windows[2]!.start).toEqual(new Date(2026, 9, 6));
    expect(windows[2]!.end).toEqual(new Date(2027, 0, 5)); // crosses calendar year
    expect(windows[2]!.deadline).toEqual(new Date(2027, 1, 7)); // 7 Feb
    expect(windows[3]!.start).toEqual(new Date(2027, 0, 6));
    expect(windows[3]!.end).toEqual(new Date(2027, 3, 5));
    expect(windows[3]!.deadline).toEqual(new Date(2027, 4, 7)); // 7 May
  });
});

describe("annualWindow", () => {
  it("returns 5 April year end, 31 Jan file-and-pay, 31 Jul payment on account (section 6.1)", () => {
    const w = annualWindow("2025-26");
    expect(w.start).toEqual(new Date(2025, 3, 6));
    expect(w.end).toEqual(new Date(2026, 3, 5));
    expect(w.fileAndPayDeadline).toEqual(new Date(2027, 0, 31));
    expect(w.paymentOnAccountDeadline).toEqual(new Date(2027, 6, 31));
  });
});

describe("quartersUpTo", () => {
  it("returns cumulative quarter lists for MTD running totals (section 7.2)", () => {
    expect(quartersUpTo("Q1")).toEqual(["Q1"]);
    expect(quartersUpTo("Q3")).toEqual(["Q1", "Q2", "Q3"]);
    expect(quartersUpTo("Q4")).toEqual(["Q1", "Q2", "Q3", "Q4"]);
  });
});
