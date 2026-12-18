import { describe, expect, it } from 'vitest';
import { filingFormFrom, filingPayload } from './filing';

describe('filing record form', () => {
  it('round-trips a saved record', () => {
    const saved = { status: 'filed' as const, tax_paid: 1500, interest_paid: null, paid_on: '2026-07-15', filed_on: '2026-07-16', arn: 'AA2907261234567', notes: null };
    expect(filingPayload(filingFormFrom(saved))).toEqual(saved);
  });

  it('turns blanks into nulls, rounds money and upper-cases the ARN', () => {
    expect(
      filingPayload({ status: 'paid', taxPaid: '1234.567', interestPaid: ' ', paidOn: '', filedOn: '', arn: ' aa29 ', notes: '  ' }),
    ).toEqual({ status: 'paid', tax_paid: 1234.57, interest_paid: null, paid_on: null, filed_on: null, arn: 'AA29', notes: null });
  });

  it('drops a negative or non-numeric amount instead of sending it', () => {
    const payload = filingPayload({ status: 'pending', taxPaid: '-5', interestPaid: 'x', paidOn: '', filedOn: '', arn: '', notes: '' });
    expect(payload.tax_paid).toBeNull();
    expect(payload.interest_paid).toBeNull();
  });
});
