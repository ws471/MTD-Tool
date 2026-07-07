import type { NewRevenueInput } from "@/lib/workbook/rows";
import type { RevenueType } from "@/lib/workbook/types";

export interface ManualRevenueForm {
  date: string;
  amount: string;
  type: RevenueType;
  reference: string;
}

export interface ManualRevenueValidationError {
  field: keyof ManualRevenueForm;
  message: string;
}

/**
 * Validates the manual entry form (section 6.7: dividends, savings
 * interest, other taxable income — anything without a document).
 */
export function validateManualRevenueForm(form: ManualRevenueForm): ManualRevenueValidationError[] {
  const errors: ManualRevenueValidationError[] = [];

  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || Number.isNaN(new Date(form.date).getTime())) {
    errors.push({ field: "date", message: "Enter a valid date" });
  }

  const amount = Number(form.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    errors.push({ field: "amount", message: "Enter an amount greater than zero" });
  }

  const validTypes: RevenueType[] = ["self_employment", "uk_dividends", "uk_savings_interest", "other_taxable"];
  if (!validTypes.includes(form.type)) {
    errors.push({ field: "type", message: "Choose an income type" });
  }

  return errors;
}

export function buildManualRevenueEntry(form: ManualRevenueForm): NewRevenueInput {
  const errors = validateManualRevenueForm(form);
  if (errors.length > 0) {
    throw new Error(`Invalid revenue entry: ${errors.map((e) => e.message).join(", ")}`);
  }
  return {
    date: form.date,
    description: describeManualEntry(form.type, form.reference),
    amount: Number(form.amount).toFixed(2),
    type: form.type,
    source: "manual",
    source_ref: `manual_${form.date}_${form.type}_${form.amount}`,
    reference: form.reference,
  };
}

function describeManualEntry(type: RevenueType, reference: string): string {
  const labels: Record<RevenueType, string> = {
    self_employment: "Self-employment income",
    uk_dividends: "UK dividends",
    uk_savings_interest: "UK savings interest",
    other_taxable: "Other taxable income",
  };
  return reference ? `${labels[type]} - ${reference}` : labels[type];
}
