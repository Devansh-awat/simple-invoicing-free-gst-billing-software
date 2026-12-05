import formatCurrency from './formatting';

/**
 * A ledger balance as an unsigned amount with its side: "₹4,200.00 Dr".
 *
 * Dr means the party owes us; Cr means we owe them. A balance that rounds
 * to zero at 2 places reads "₹0.00" with no side, so a settled account
 * never prints a minus sign or a stray Cr. The server sends each entry's
 * running balance; this only formats it, the same wording the statement
 * PDF, email and share page use.
 */
export function formatBalanceDrCr(value: number, currencyCode = 'INR'): string {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return formatCurrency(0, currencyCode);
  const side = rounded > 0 ? 'Dr' : 'Cr';
  return `${formatCurrency(Math.abs(rounded), currencyCode)} ${side}`;
}

export type LedgerKind = 'customer' | 'supplier' | null;

/**
 * Whether a ledger reads as a customer or a supplier, from the statement's
 * own entries: sales invoices make a customer, purchase invoices make a
 * supplier. A ledger with both, or neither, has no clear kind.
 */
export function ledgerKindFromEntries(
  entries: Array<{ entry_type: string; voucher_type: string }>,
): LedgerKind {
  const hasSales = entries.some(
    (entry) => entry.entry_type === 'invoice' && entry.voucher_type === 'Sales',
  );
  const hasPurchase = entries.some(
    (entry) => entry.entry_type === 'invoice' && entry.voucher_type === 'Purchase',
  );
  if (hasSales && !hasPurchase) return 'customer';
  if (hasPurchase && !hasSales) return 'supplier';
  return null;
}

/** The closing balance said in words, for the owner reading the screen. */
export function closingBalanceWords(
  closingBalance: number,
  ledgerName: string,
  kind: LedgerKind,
  currencyCode = 'INR',
): string {
  const rounded = Math.round(closingBalance * 100) / 100;
  if (rounded === 0) return 'All settled. Nothing due.';
  const amount = formatCurrency(Math.abs(rounded), currencyCode);
  if (rounded < 0) return `You owe ${ledgerName} ${amount}`;
  if (kind === 'customer') return `Customer owes you ${amount}`;
  return `${ledgerName} owes you ${amount}`;
}
