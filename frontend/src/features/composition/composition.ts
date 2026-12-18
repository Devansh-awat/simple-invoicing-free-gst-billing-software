/**
 * Pure rules the UI needs about the GST composition scheme.
 *
 * The backend decides what a document is (an invoice's `bill_of_supply` flag is
 * stored when it is created); these helpers only label and lay things out.
 */
import type { CompanyProfile, CompositionCategory, Invoice } from '../../types/api';

export const COMPOSITION_DECLARATION = 'Composition taxable person, not eligible to collect tax on supplies';
export const BILL_OF_SUPPLY = 'Bill of Supply';

export const CATEGORY_LABELS: Record<CompositionCategory, string> = {
  trader: 'Trader of goods',
  manufacturer: 'Manufacturer',
  restaurant: 'Restaurant (no alcohol)',
  services: 'Services / mixed supplies (section 10(2A))',
};

/** Defaults the backend also applies (src/services/composition.py). Shown before the categories load. */
export const DEFAULT_RATES: Record<CompositionCategory, number> = {
  trader: 1,
  manufacturer: 1,
  restaurant: 5,
  services: 6,
};

type SchemeFields = Pick<CompanyProfile, 'gst_registration_type' | 'composition_category' | 'composition_rate'>;

export function isComposition(company: Partial<SchemeFields> | null | undefined): boolean {
  return company?.gst_registration_type === 'composition';
}

export function effectiveRate(company: Partial<SchemeFields> | null | undefined): number | null {
  if (!isComposition(company) || !company?.composition_category) return null;
  return company.composition_rate ?? DEFAULT_RATES[company.composition_category];
}

/** "Composition scheme · Trader of goods · 1%", the indicator text. */
export function schemeBadge(company: Partial<SchemeFields> | null | undefined): string | null {
  if (!isComposition(company)) return null;
  const category = company?.composition_category;
  const rate = effectiveRate(company);
  return ['Composition scheme', category ? CATEGORY_LABELS[category] : null, rate != null ? `${formatRate(rate)}%` : null]
    .filter(Boolean)
    .join(' · ');
}

export function formatRate(rate: number): string {
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(2).replace(/0$/, '');
}

/** What a sales document is called on screen and on paper. */
export function salesDocumentTitle(invoice: Pick<Invoice, 'bill_of_supply' | 'ledger_gst'> | null | undefined): string {
  if (invoice?.bill_of_supply) return BILL_OF_SUPPLY;
  return invoice?.ledger_gst ? 'Tax Invoice' : 'Sales Invoice';
}

/**
 * Whether the editor should charge GST on the document being composed.
 *
 * - Purchases always show the supplier's GST (it is a cost to a composition dealer, but it was charged).
 * - A quotation or proforma by a composition company carries no tax, like the bill it leads to.
 * - A new sale by a composition company is a bill of supply. An existing sale keeps what it was
 *   when it was made, so editing an old tax invoice after switching schemes still shows its tax
 *   (and the server keeps it a tax invoice).
 */
export function billCarriesTax(args: {
  voucherType: string;
  isQuote?: boolean;
  company: Partial<SchemeFields> | null | undefined;
  existing?: Pick<Invoice, 'bill_of_supply' | 'voucher_type'> | null;
}): boolean {
  const { voucherType, isQuote = false, company, existing } = args;
  if (isQuote) return !isComposition(company);
  if (voucherType !== 'sales') return true;
  if (existing && existing.voucher_type === 'sales') return !existing.bill_of_supply;
  return !isComposition(company);
}

// ── Quarters ────────────────────────────────────────────────────────────────

export const QUARTERS = [
  { quarter: 1, label: 'Apr–Jun' },
  { quarter: 2, label: 'Jul–Sep' },
  { quarter: 3, label: 'Oct–Dec' },
  { quarter: 4, label: 'Jan–Mar' },
] as const;

/** Financial year (its starting calendar year) and quarter for a date. */
export function quarterFor(day: Date): { financialYearStart: number; quarter: number } {
  const month = day.getMonth() + 1;
  const financialYearStart = month >= 4 ? day.getFullYear() : day.getFullYear() - 1;
  const quarter = month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4;
  return { financialYearStart, quarter };
}

/** The quarter whose CMP-08 is due next: the one that has just ended until its 18th. */
export function defaultFilingQuarter(today: Date): { financialYearStart: number; quarter: number } {
  const current = quarterFor(today);
  const firstMonthOfQuarter = [4, 7, 10, 1][current.quarter - 1];
  const inFirstMonth = today.getMonth() + 1 === firstMonthOfQuarter;
  if (!inFirstMonth || today.getDate() > 18) return current;
  return current.quarter === 1
    ? { financialYearStart: current.financialYearStart - 1, quarter: 4 }
    : { financialYearStart: current.financialYearStart, quarter: current.quarter - 1 };
}

export function financialYearLabel(start: number): string {
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function financialYearOptions(today: Date, count = 5): number[] {
  const { financialYearStart } = quarterFor(today);
  return Array.from({ length: count }, (_, i) => financialYearStart - i).filter((y) => y >= 2019);
}

export const STATUS_LABELS = { pending: 'Pending', paid: 'Tax paid', filed: 'Filed' } as const;

/** One line for the GSTR-4 / quarter list. */
export function filingTone(
  status: keyof typeof STATUS_LABELS,
  overdue: boolean,
  beforeScheme = false,
): 'ok' | 'warn' | 'danger' | 'muted' {
  if (beforeScheme) return 'muted';
  if (status === 'filed') return 'ok';
  return overdue ? 'danger' : 'warn';
}

/** A quarter that ended before the company joined the scheme has nothing to file. */
export const BEFORE_SCHEME_LABEL = 'Before you joined';

export function filingStatusLabel(status: keyof typeof STATUS_LABELS, overdue: boolean, beforeScheme = false): string {
  if (beforeScheme) return BEFORE_SCHEME_LABEL;
  return `${STATUS_LABELS[status]}${overdue && status !== 'filed' ? ' · overdue' : ''}`;
}
