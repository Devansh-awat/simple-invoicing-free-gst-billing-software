import { describe, expect, it } from 'vitest';
import {
  billCarriesTax,
  defaultFilingQuarter,
  effectiveRate,
  filingStatusLabel,
  filingTone,
  financialYearLabel,
  isComposition,
  quarterFor,
  salesDocumentTitle,
  schemeBadge,
} from './composition';

const composition = { gst_registration_type: 'composition' as const, composition_category: 'trader' as const, composition_rate: null };
const regular = { gst_registration_type: 'regular' as const, composition_category: null, composition_rate: null };

describe('scheme', () => {
  it('treats a missing field as regular (older server)', () => {
    expect(isComposition({})).toBe(false);
    expect(isComposition(undefined)).toBe(false);
    expect(isComposition(composition)).toBe(true);
  });

  it('uses the category default unless the rate was edited', () => {
    expect(effectiveRate(composition)).toBe(1);
    expect(effectiveRate({ ...composition, composition_category: 'restaurant' })).toBe(5);
    expect(effectiveRate({ ...composition, composition_rate: 0.5 })).toBe(0.5);
    expect(effectiveRate(regular)).toBeNull();
  });

  it('builds the indicator text', () => {
    expect(schemeBadge(composition)).toBe('Composition scheme · Trader of goods · 1%');
    expect(schemeBadge(regular)).toBeNull();
  });
});

describe('documents', () => {
  it('names a bill of supply, a tax invoice and a B2C sale', () => {
    expect(salesDocumentTitle({ bill_of_supply: true, ledger_gst: '29ABC' })).toBe('Bill of Supply');
    expect(salesDocumentTitle({ bill_of_supply: false, ledger_gst: '29ABC' })).toBe('Tax Invoice');
    expect(salesDocumentTitle({ ledger_gst: null })).toBe('Sales Invoice');
  });

  it('shows tax on a new sale only for a regular company, and keeps an old bill as it was', () => {
    expect(billCarriesTax({ voucherType: 'sales', company: composition })).toBe(false);
    expect(billCarriesTax({ voucherType: 'sales', company: regular })).toBe(true);
    expect(billCarriesTax({ voucherType: 'purchase', company: composition })).toBe(true);
    expect(billCarriesTax({ voucherType: 'sales', isQuote: true, company: composition })).toBe(false);
    expect(billCarriesTax({ voucherType: 'sales', isQuote: true, company: regular })).toBe(true);
    expect(
      billCarriesTax({ voucherType: 'sales', company: composition, existing: { voucher_type: 'sales', bill_of_supply: false } }),
    ).toBe(true);
    expect(
      billCarriesTax({ voucherType: 'sales', company: regular, existing: { voucher_type: 'sales', bill_of_supply: true } }),
    ).toBe(false);
    // A purchase turned into a sale is a new sale.
    expect(
      billCarriesTax({ voucherType: 'sales', company: composition, existing: { voucher_type: 'purchase', bill_of_supply: false } }),
    ).toBe(false);
  });
});

describe('quarters', () => {
  it('maps dates to financial-year quarters', () => {
    expect(quarterFor(new Date(2026, 3, 1))).toEqual({ financialYearStart: 2026, quarter: 1 });
    expect(quarterFor(new Date(2026, 11, 17))).toEqual({ financialYearStart: 2026, quarter: 3 });
    expect(quarterFor(new Date(2027, 2, 31))).toEqual({ financialYearStart: 2026, quarter: 4 });
  });

  it('offers the quarter just ended until its 18th', () => {
    expect(defaultFilingQuarter(new Date(2026, 6, 10))).toEqual({ financialYearStart: 2026, quarter: 1 });
    expect(defaultFilingQuarter(new Date(2026, 6, 19))).toEqual({ financialYearStart: 2026, quarter: 2 });
    expect(defaultFilingQuarter(new Date(2027, 3, 5))).toEqual({ financialYearStart: 2026, quarter: 4 });
    expect(defaultFilingQuarter(new Date(2026, 7, 5))).toEqual({ financialYearStart: 2026, quarter: 2 });
  });

  it('labels financial years and filing tones', () => {
    expect(financialYearLabel(2026)).toBe('2026-27');
    expect(financialYearLabel(2099)).toBe('2099-00');
    expect(filingTone('filed', true)).toBe('ok');
    expect(filingTone('pending', true)).toBe('danger');
    expect(filingTone('paid', false)).toBe('warn');
    expect(filingTone('pending', true, true)).toBe('muted');
    expect(filingStatusLabel('pending', true)).toBe('Pending · overdue');
    expect(filingStatusLabel('filed', true)).toBe('Filed');
    expect(filingStatusLabel('pending', true, true)).toBe('Before you joined');
  });
});
