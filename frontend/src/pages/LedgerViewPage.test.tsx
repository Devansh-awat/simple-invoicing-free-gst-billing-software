import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Ledger, LedgerStatement, LedgerStatementEntry } from '../types/api';

const baseLedger: Ledger = {
  id: 1,
  name: 'Anil Gupta Traders',
  address: '14 MG Road, Pune',
  gst: '27AABCA1234R1Z5',
  pan: 'AABCA1234R',
  party_type: 'customer',
  opening_balance: 12500,
  phone_number: '98765 43210',
  email: 'anil@example.com',
  website: null,
  bank_name: null,
  branch_name: null,
  account_name: null,
  account_number: null,
  ifsc_code: null,
};

const sampleEntry: LedgerStatementEntry = {
  entry_id: 10,
  entry_type: 'invoice',
  date: '2026-05-01',
  voucher_type: 'Sales Invoice',
  reference_number: 'INV-2026-001',
  particulars: 'Sales Invoice INV-2026-001',
  debit: 1000,
  credit: 0,
  balance: 1000,
};

function makeStatement(overrides: Partial<LedgerStatement>): LedgerStatement {
  return {
    ledger: baseLedger,
    from_date: '2026-04-01',
    to_date: '2027-03-31',
    opening_balance: 0,
    period_debit: 0,
    period_credit: 0,
    closing_balance: 0,
    entries: [],
    fy_label: '2026-27',
    financial_year_id: 1,
    ...overrides,
  };
}

async function renderLedgerView(statement: LedgerStatement | null) {
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
    clear: () => undefined,
  });

  vi.doMock('../context/FYContext', () => ({
    useFY: () => ({
      activeFY: { id: 1, label: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31', is_active: true, is_locked: false },
      fyList: [],
      loading: false,
      switchFY: vi.fn(),
      createFY: vi.fn(),
      refreshFYList: vi.fn(),
    }),
  }));

  vi.doMock('react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react')>();
    let nullCalls = 0;
    return {
      ...actual,
      useState: (initial: unknown) => {
        if (initial === null) {
          nullCalls += 1;
          if (nullCalls === 1) return [baseLedger, vi.fn()];
          if (nullCalls === 2) return [statement, vi.fn()];
        }
        if (initial === true) return [false, vi.fn()];
        return actual.useState(initial as never);
      },
    };
  });

  const { default: LedgerViewPage } = await import('./LedgerViewPage');
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/ledgers/1']}>
        <Routes>
          <Route path="/ledgers/:id" element={<LedgerViewPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('LedgerViewPage Period view Preview / PDF button (issue 1466)', () => {
  it('shows Preview / PDF when there are no entries but opening balance is positive', async () => {
    const html = await renderLedgerView(makeStatement({ opening_balance: 12500, closing_balance: 12500, entries: [] }));
    expect(html).toContain('aria-label="Preview statement PDF"');
    expect(html).toContain('Preview / PDF');
    expect(html).toContain('No voucher entries in the selected period.');
    expect(html.indexOf('Balance brought forward')).toBeLessThan(
      html.indexOf('No voucher entries in the selected period.'),
    );
  });

  it('shows Preview / PDF when there are no entries and opening balance is negative', async () => {
    const html = await renderLedgerView(makeStatement({ opening_balance: -2500, closing_balance: -2500, entries: [] }));
    expect(html).toContain('aria-label="Preview statement PDF"');
    expect(html).toContain('Preview / PDF');
  });

  it('shows Preview / PDF when opening balance is zero but entries exist', async () => {
    const html = await renderLedgerView(makeStatement({ opening_balance: 0, period_debit: 1000, closing_balance: 1000, entries: [sampleEntry] }));
    expect(html).toContain('aria-label="Preview statement PDF"');
  });

  it('hides Preview / PDF when opening balance is zero and entries are empty', async () => {
    const html = await renderLedgerView(makeStatement({ opening_balance: 0, entries: [] }));
    expect(html).not.toContain('aria-label="Preview statement PDF"');
    expect(html).not.toContain('Preview / PDF');
  });

  it('hides Preview / PDF while statement is not loaded', async () => {
    const html = await renderLedgerView(null);
    expect(html).not.toContain('aria-label="Preview statement PDF"');
  });

  it('shows only the voucher type when a statement reference number is missing', async () => {
    const html = await renderLedgerView(makeStatement({
      entries: [{ ...sampleEntry, reference_number: null }],
    }));
    expect(html).toContain('<strong>Sales Invoice</strong>');
    expect(html).not.toContain('#10');
  });

  it('uses a non-ID fallback for allocated invoices without a number', async () => {
    const html = await renderLedgerView(makeStatement({
      entries: [{
        ...sampleEntry,
        entry_type: 'payment',
        reference_number: 'PAY-2026-001',
        invoice_allocations: [{ invoice_id: 42, invoice_number: null, allocated_amount: 250 }],
      }],
    }));
    expect(html).toContain('Invoice number unavailable');
    expect(html).not.toContain('#42');
  });

  it('preserves the business invoice number in allocation chips', async () => {
    const html = await renderLedgerView(makeStatement({
      entries: [{
        ...sampleEntry,
        entry_type: 'payment',
        reference_number: 'PAY-2026-001',
        invoice_allocations: [{ invoice_id: 42, invoice_number: 'INV-2026-042', allocated_amount: 250 }],
      }],
    }));
    expect(html).toContain('INV-2026-042');
    expect(html).not.toContain('#42');
  });
});
