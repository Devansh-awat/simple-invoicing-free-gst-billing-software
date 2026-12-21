import { formatDate } from './formatting';

/** What is wrong with the two supplier fields, shown under each of them (#1831). */
export interface SupplierNoteErrors {
  number?: string;
  date?: string;
}

export interface TickedBill {
  id: number;
  invoice_number?: string | null;
  invoice_date?: string | null;
}

/** The calendar day of a bill, as YYYY-MM-DD, or '' when it has none. */
function billDay(bill: TickedBill): string {
  return /^\d{4}-\d{2}-\d{2}/.exec(bill.invoice_date ?? '')?.[0] ?? '';
}

/**
 * The same rule as `_check_note_date` in backend/src/services/credit_note.py, checked before
 * saving: the supplier's note has a number, and a date that isn't after today in India or before
 * a ticked bill. A date before any ticked bill is before the newest one, so that one is named.
 */
export function supplierNoteErrors(
  note: { number: string; date: string },
  tickedBills: readonly TickedBill[],
  todayInIndia: string,
): SupplierNoteErrors {
  const errors: SupplierNoteErrors = {};
  if (!note.number.trim()) errors.number = 'Enter the number on their credit note.';

  if (!note.date) {
    errors.date = 'Enter a date.';
  } else if (note.date > todayInIndia) {
    errors.date = "Date can't be in the future.";
  } else {
    const newest = tickedBills.reduce<TickedBill | null>(
      (latest, bill) => (latest === null || billDay(bill) > billDay(latest) ? bill : latest),
      null,
    );
    if (newest && note.date < billDay(newest)) {
      errors.date = `Date can't be before ${newest.invoice_number || `#${newest.id}`} (${formatDate(billDay(newest))}).`;
    }
  }
  return errors;
}
