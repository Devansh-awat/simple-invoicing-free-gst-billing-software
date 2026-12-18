/** Pure form logic for the "paid / filed" record kept per CMP-08 quarter and per GSTR-4 year. */
import type { Filing, FilingStatus, FilingUpdate } from './types';

export type FilingForm = {
  status: FilingStatus;
  taxPaid: string;
  interestPaid: string;
  paidOn: string;
  filedOn: string;
  arn: string;
  notes: string;
};

export function filingFormFrom(filing: Filing): FilingForm {
  return {
    status: filing.status,
    taxPaid: filing.tax_paid != null ? String(filing.tax_paid) : '',
    interestPaid: filing.interest_paid != null ? String(filing.interest_paid) : '',
    paidOn: filing.paid_on ?? '',
    filedOn: filing.filed_on ?? '',
    arn: filing.arn ?? '',
    notes: filing.notes ?? '',
  };
}

function amount(raw: string): number | null {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

function text(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

export function filingPayload(form: FilingForm): FilingUpdate {
  return {
    status: form.status,
    tax_paid: amount(form.taxPaid),
    interest_paid: amount(form.interestPaid),
    paid_on: text(form.paidOn),
    filed_on: text(form.filedOn),
    arn: text(form.arn)?.toUpperCase() ?? null,
    notes: text(form.notes),
  };
}
