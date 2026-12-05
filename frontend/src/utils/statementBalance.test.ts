import { describe, expect, it } from 'vitest';
import {
  closingBalanceWords,
  formatBalanceDrCr,
  ledgerKindFromEntries,
} from './statementBalance.ts';

describe('formatBalanceDrCr', () => {
  it('writes a debit balance with Dr and no minus', () => {
    expect(formatBalanceDrCr(4200)).toBe('₹4,200.00 Dr');
  });

  it('writes a credit balance with Cr and no minus', () => {
    expect(formatBalanceDrCr(-2500)).toBe('₹2,500.00 Cr');
  });

  it('writes zero with no side, including float residue', () => {
    expect(formatBalanceDrCr(0)).toBe('₹0.00');
    expect(formatBalanceDrCr(0.1 + 0.2 - 0.3)).toBe('₹0.00');
  });
});

describe('closingBalanceWords', () => {
  it('says a customer owes you on the Dr side', () => {
    expect(closingBalanceWords(4200, 'Acme Stores', 'customer')).toBe(
      'Customer owes you ₹4,200.00',
    );
  });

  it('uses the ledger name when the kind is unclear or a supplier advance', () => {
    expect(closingBalanceWords(3500, 'Sai Wholesale Supplies', 'supplier')).toBe(
      'Sai Wholesale Supplies owes you ₹3,500.00',
    );
    expect(closingBalanceWords(3500, 'Acme Stores', null)).toBe(
      'Acme Stores owes you ₹3,500.00',
    );
  });

  it('says you owe them on the Cr side', () => {
    expect(closingBalanceWords(-2500, 'Sai Wholesale Supplies', 'supplier')).toBe(
      'You owe Sai Wholesale Supplies ₹2,500.00',
    );
  });

  it('says all settled at zero', () => {
    expect(closingBalanceWords(0, 'Acme Stores', 'customer')).toBe(
      'All settled. Nothing due.',
    );
  });
});

describe('ledgerKindFromEntries', () => {
  it('reads sales invoices as a customer and purchase as a supplier', () => {
    expect(
      ledgerKindFromEntries([{ entry_type: 'invoice', voucher_type: 'Sales' }]),
    ).toBe('customer');
    expect(
      ledgerKindFromEntries([{ entry_type: 'invoice', voucher_type: 'Purchase' }]),
    ).toBe('supplier');
  });

  it('has no clear kind with both or neither', () => {
    expect(
      ledgerKindFromEntries([
        { entry_type: 'invoice', voucher_type: 'Sales' },
        { entry_type: 'invoice', voucher_type: 'Purchase' },
      ]),
    ).toBeNull();
    expect(
      ledgerKindFromEntries([{ entry_type: 'payment', voucher_type: 'Receipt' }]),
    ).toBeNull();
  });
});
