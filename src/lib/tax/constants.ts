/**
 * Tax constants, keyed by tax year (Hard rule 6 / section 7.3).
 *
 * Re-verified against GOV.UK on 2026-07-07 per section 7.3's instruction not
 * to trust the brief's list as final. One correction was found: the brief
 * listed the Class 2 voluntary rate as £3.50/week; GOV.UK
 * (gov.uk/self-employed-national-insurance-rates and the 2026-27 employer
 * rates-and-thresholds guidance) states £3.65/week for 2026-27. Corrected
 * below. Personal allowance, the £50,270 higher-rate threshold, Class 4
 * thresholds, and the dividend rates (10.75% / 35.75% / 39.35%) were
 * confirmed unchanged from the brief.
 *
 * The 2025-26 Class 2 voluntary rate (£3.50) could not be confirmed from a
 * fetchable GOV.UK page in this pass (the historical-rates page did not
 * return the 2025-26-specific figure) — it is carried over from the brief
 * and flagged UNVERIFIED. Re-check before filing a 2025-26 return; see
 * DECISIONS.md.
 *
 * MTD thresholds and the VAT registration threshold are carried over from
 * the brief without an independent GOV.UK fetch in this pass (also flagged
 * in DECISIONS.md) — re-verify before relying on threshold-based UI copy.
 */

export type TaxYearKey = "2025-26" | "2026-27";

export interface TaxYearConstants {
  taxYear: TaxYearKey;
  personalAllowance: number;
  personalAllowanceFrozenUntil: string; // ISO date
  basicRateLimit: number; // higher-rate threshold on taxable income (PA + band)
  class4Nic: {
    lowerThreshold: number;
    upperThreshold: number;
    mainRate: number; // between lower and upper threshold
    upperRate: number; // above upper threshold
  };
  class2Nic: {
    abolished: true;
    voluntaryWeeklyRate: number;
    voluntaryRateVerified: boolean;
    smallProfitsThreshold: number;
  };
  dividendAllowance: number;
  dividendRates: {
    ordinary: number;
    upper: number;
    additional: number;
  };
  personalSavingsAllowance: {
    basicRate: number;
    higherRate: number;
  };
  tradingAllowance: number;
  mtdThresholds: {
    // qualifying income thresholds that determine which tax year an MTD
    // obligation starts, per gov.uk/guidance/use-making-tax-digital-for-income-tax
    from2026: number;
    from2027: number;
    from2028: number;
  };
  vatRegistrationThreshold: number;
}

export const TAX_CONSTANTS: Record<TaxYearKey, TaxYearConstants> = {
  "2025-26": {
    taxYear: "2025-26",
    personalAllowance: 12570,
    personalAllowanceFrozenUntil: "2031-04-05",
    basicRateLimit: 50270,
    class4Nic: {
      lowerThreshold: 12570,
      upperThreshold: 50270,
      mainRate: 0.06,
      upperRate: 0.02,
    },
    class2Nic: {
      abolished: true,
      voluntaryWeeklyRate: 3.5,
      voluntaryRateVerified: false, // see file header
      smallProfitsThreshold: 7105,
    },
    dividendAllowance: 500,
    dividendRates: {
      ordinary: 0.0875,
      upper: 0.3375,
      additional: 0.3935,
    },
    personalSavingsAllowance: {
      basicRate: 1000,
      higherRate: 500,
    },
    tradingAllowance: 1000,
    mtdThresholds: {
      from2026: 50000,
      from2027: 30000,
      from2028: 20000,
    },
    vatRegistrationThreshold: 90000,
  },
  "2026-27": {
    taxYear: "2026-27",
    personalAllowance: 12570,
    personalAllowanceFrozenUntil: "2031-04-05",
    basicRateLimit: 50270,
    class4Nic: {
      lowerThreshold: 12570,
      upperThreshold: 50270,
      mainRate: 0.06,
      upperRate: 0.02,
    },
    class2Nic: {
      abolished: true,
      voluntaryWeeklyRate: 3.65, // corrected from brief's 3.50 — verified GOV.UK 2026-07-07
      voluntaryRateVerified: true,
      smallProfitsThreshold: 7105,
    },
    dividendAllowance: 500,
    dividendRates: {
      ordinary: 0.1075, // verified GOV.UK 2026-07-07
      upper: 0.3575, // verified GOV.UK 2026-07-07
      additional: 0.3935, // verified GOV.UK 2026-07-07
    },
    personalSavingsAllowance: {
      basicRate: 1000,
      higherRate: 500,
    },
    tradingAllowance: 1000,
    mtdThresholds: {
      from2026: 50000,
      from2027: 30000,
      from2028: 20000,
    },
    vatRegistrationThreshold: 90000,
  },
};

export function getTaxConstants(taxYear: string): TaxYearConstants {
  const constants = TAX_CONSTANTS[taxYear as TaxYearKey];
  if (!constants) {
    throw new Error(
      `No tax constants seeded for tax year "${taxYear}". Constants are data, not code (hard rule 6) — add an entry to TAX_CONSTANTS rather than deriving figures programmatically.`,
    );
  }
  return constants;
}
