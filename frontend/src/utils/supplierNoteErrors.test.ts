import { describe, expect, it } from 'vitest';
import { supplierNoteErrors } from './supplierNoteErrors';

const today = '2026-12-17';
const bill = { id: 2, invoice_number: 'PINV-2026-002', invoice_date: '2026-12-15T00:00:00' };
const older = { id: 1, invoice_number: 'PINV-2026-001', invoice_date: '2026-11-02T00:00:00' };

describe('supplierNoteErrors (issue 1831)', () => {
  it('asks for both fields when they are empty, and counts spaces as empty', () => {
    expect(supplierNoteErrors({ number: '  ', date: '' }, [bill], today)).toEqual({
      number: 'Enter the number on their credit note.',
      date: 'Enter a date.',
    });
  });

  it('refuses a date after today, and takes today', () => {
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-12-18' }, [bill], today)).toEqual({ date: "Date can't be in the future." });
    expect(supplierNoteErrors({ number: 'CN-1', date: today }, [bill], today)).toEqual({});
  });

  it('refuses a date before the bill, and takes the day of the bill', () => {
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-12-14' }, [bill], today)).toEqual({
      date: "Date can't be before PINV-2026-002 (15-12-2026).",
    });
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-12-15' }, [bill], today)).toEqual({});
  });

  it.each([[[older, bill]], [[bill, older]]])('names the newest ticked bill, in any order', (bills) => {
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-11-10' }, bills, today).date)
      .toBe("Date can't be before PINV-2026-002 (15-12-2026).");
  });

  it('names a bill without a number by its id, and passes one without a date', () => {
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-12-01' }, [{ ...bill, invoice_number: null }], today).date)
      .toBe("Date can't be before #2 (15-12-2026).");
    expect(supplierNoteErrors({ number: 'CN-1', date: '2026-12-01' }, [{ id: 3, invoice_date: null }], today)).toEqual({});
  });
});
