/**
 * Tax year / MTD quarter derivation, matching the workbook's formulas
 * exactly (brief section 7.1). Source formulas, from
 * ledger-workbook-draft.xlsx transactions!Q2 and transactions!R2:
 *
 *   tax_year:
 *     IF(B2="","",IF(OR(MONTH(B2)>4,AND(MONTH(B2)=4,DAY(B2)>=6)),
 *       YEAR(B2)&"-"&RIGHT(YEAR(B2)+1,2),
 *       (YEAR(B2)-1)&"-"&RIGHT(YEAR(B2),2)))
 *
 *   mtd_quarter:
 *     IF(B2="","",CHOOSE(MOD(MONTH(B2)-IF(DAY(B2)<6,1,0)-4,12)+1,
 *       "Q1","Q1","Q1","Q2","Q2","Q2","Q3","Q3","Q3","Q4","Q4","Q4"))
 *
 * Both derive from the transaction date on cash basis. Years run 6 April to
 * 5 April; quarters are 6 Apr-5 Jul, 6 Jul-5 Oct, 6 Oct-5 Jan, 6 Jan-5 Apr.
 */

export type MtdQuarter = "Q1" | "Q2" | "Q3" | "Q4";

const QUARTER_CHOOSE = [
  "Q1", "Q1", "Q1", "Q2", "Q2", "Q2", "Q3", "Q3", "Q3", "Q4", "Q4", "Q4",
] as const;

/** Excel MOD semantics: result takes the sign of the divisor (always >= 0 here). */
function excelMod(n: number, d: number): number {
  return ((n % d) + d) % d;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Parses a "yyyy-mm-dd" string as that calendar date in local time,
 * regardless of the server's timezone. `new Date("2026-06-15")` is the
 * wrong tool for this: the JS spec parses bare date strings as UTC
 * midnight, so reading it back with local getters (as deriveTaxYear and
 * deriveMtdQuarter do) silently shifts to the previous calendar day on
 * any negative-offset server timezone. Every date-only string in this
 * app should go through this function, not `new Date(str)`.
 */
export function parseIsoDate(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Expected a "yyyy-mm-dd" date string, got "${isoDate}"`);
  }
  const [, y, m, d] = match;
  return new Date(Number(y), Number(m) - 1, Number(d));
}

/** Formats a Date as "yyyy-mm-dd" using its own local field values (never toISOString, which converts to UTC first). */
export function formatIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Derives the tax year string (e.g. "2025-26") for a date, on cash basis,
 * matching transactions!Q exactly.
 */
export function deriveTaxYear(date: Date): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1; // JS months are 0-indexed
  const day = date.getDate();

  const inNewYear = month > 4 || (month === 4 && day >= 6);
  if (inNewYear) {
    return `${year}-${pad2((year + 1) % 100)}`;
  }
  return `${year - 1}-${pad2(year % 100)}`;
}

/**
 * Derives the MTD quarter for a date, matching transactions!R exactly.
 */
export function deriveMtdQuarter(date: Date): MtdQuarter {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const effectiveMonth = month - (day < 6 ? 1 : 0);
  const index = excelMod(effectiveMonth - 4, 12); // 0-indexed into QUARTER_CHOOSE
  const quarter = QUARTER_CHOOSE[index];
  if (!quarter) {
    throw new Error(`Unreachable: quarter index ${index} out of range for date ${date.toISOString()}`);
  }
  return quarter;
}

/** Parses "2026-27" into { startYear: 2026, endYear: 2027 }. */
export function parseTaxYear(taxYear: string): { startYear: number; endYear: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(taxYear);
  if (!match) {
    throw new Error(`Invalid tax year string: "${taxYear}". Expected format "YYYY-YY".`);
  }
  const startYear = Number(match[1]);
  const endYear = startYear + 1;
  return { startYear, endYear };
}

export interface QuarterWindow {
  quarter: MtdQuarter;
  start: Date;
  end: Date;
  /** Statutory MTD quarterly update deadline (section 6.1). */
  deadline: Date;
}

/**
 * Returns the four quarter windows and their filing deadlines for a tax
 * year, per section 6.1: 7 Aug, 7 Nov, 7 Feb, 7 May.
 */
export function quarterWindows(taxYear: string): QuarterWindow[] {
  const { startYear, endYear } = parseTaxYear(taxYear);
  return [
    {
      quarter: "Q1",
      start: new Date(startYear, 3, 6), // 6 Apr
      end: new Date(startYear, 6, 5), // 5 Jul
      deadline: new Date(startYear, 7, 7), // 7 Aug
    },
    {
      quarter: "Q2",
      start: new Date(startYear, 6, 6), // 6 Jul
      end: new Date(startYear, 9, 5), // 5 Oct
      deadline: new Date(startYear, 10, 7), // 7 Nov
    },
    {
      quarter: "Q3",
      start: new Date(startYear, 9, 6), // 6 Oct
      end: new Date(endYear, 0, 5), // 5 Jan
      deadline: new Date(endYear, 1, 7), // 7 Feb
    },
    {
      quarter: "Q4",
      start: new Date(endYear, 0, 6), // 6 Jan
      end: new Date(endYear, 3, 5), // 5 Apr
      deadline: new Date(endYear, 4, 7), // 7 May
    },
  ];
}

export interface AnnualWindow {
  start: Date;
  end: Date;
  fileAndPayDeadline: Date;
  paymentOnAccountDeadline: Date;
}

/**
 * Returns the annual (Self Assessment) window for a tax year, per section
 * 6.1: 5 April year end, 31 January file-and-pay, 31 July payment on
 * account.
 */
export function annualWindow(taxYear: string): AnnualWindow {
  const { startYear, endYear } = parseTaxYear(taxYear);
  return {
    start: new Date(startYear, 3, 6),
    end: new Date(endYear, 3, 5),
    fileAndPayDeadline: new Date(endYear + 1, 0, 31),
    paymentOnAccountDeadline: new Date(endYear + 1, 6, 31),
  };
}

/**
 * Returns the four quarters up to and including `quarter`, for computing
 * MTD cumulative (year-to-date) figures (section 7.2).
 */
export function quartersUpTo(quarter: MtdQuarter): MtdQuarter[] {
  const order: MtdQuarter[] = ["Q1", "Q2", "Q3", "Q4"];
  const idx = order.indexOf(quarter);
  return order.slice(0, idx + 1);
}
