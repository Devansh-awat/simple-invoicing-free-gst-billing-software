import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import CreditNotesPage, {
  clearInvoiceSearchParam,
  nextCreditNoteSearchParams,
  preloadedInvoiceIds,
} from './CreditNotesPage';
import CreditNotesList, { EMPTY_FILTERED, EMPTY_NO_NOTES } from './credit-notes/CreditNotesList';
import type { CreditNote } from '../types/api';

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: Object.assign(
    (select: (state: { userId: number | null }) => unknown) => select({ userId: null }),
    { getState: () => ({ token: null, logout: vi.fn() }) },
  ),
}));

function renderPage(entry = '/credit-notes') {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <CreditNotesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const note = (id: number, status: 'active' | 'cancelled' = 'active'): CreditNote => ({
  id,
  credit_note_number: `CN-${id}`,
  ledger_id: 1,
  financial_year_id: null,
  credit_note_type: 'return',
  direction: 'outward',
  supplier_credit_note_number: null,
  supplier_credit_note_date: null,
  credit_note_date: '2026-11-01',
  reason: null,
  status,
  taxable_amount: 100,
  cgst_amount: 9,
  sgst_amount: 9,
  igst_amount: 0,
  total_amount: 118,
  created_at: '2026-11-01T00:00:00Z',
  cancelled_at: null,
  invoice_ids: [5],
  items: [],
});

function renderList(props: Partial<Parameters<typeof CreditNotesList>[0]> = {}) {
  return renderToStaticMarkup(
    <CreditNotesList
      notes={[]}
      ledgers={[{ id: 1, name: 'Asha Stores' }]}
      invoices={[{ id: 5, invoice_number: 'INV-5' }]}
      currencyCode="INR"
      highlightId={null}
      loading={false}
      hasFilters={false}
      page={1}
      totalPages={1}
      total={0}
      pageSize={20}
      onPageChange={() => {}}
      onView={() => {}}
      onNew={() => {}}
      {...props}
    />,
  );
}

describe('CreditNotesPage', () => {
  it('has one h1, the Sales eyebrow and the New credit note button', () => {
    const html = renderPage();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('>Credit / Debit Notes</h1>');
    expect(html).toContain('>Sales</p>');
    expect(html).toContain('New credit note');
    expect(html).toContain('Export CSV');
    expect(html).toContain('placeholder="Number or customer"');
    expect(html).toContain('More filters');
  });

  it('keeps the create form off the list page', () => {
    expect(renderPage()).not.toContain('credit-note-form-title');
  });

  it.each(['/credit-notes?invoice=5', '/credit-notes?ledger=3', '/credit-notes?ledger=3&invoice=5'])('opens the form for %s', (entry) => {
    const html = renderPage(entry);
    expect(html).toContain('credit-note-form-title');
    expect(html).toContain('modal-panel--credit-note-form');
  });
});

describe('credit-note create guidance (issue 1582)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');
  const blockerSource = readFileSync(new URL('../utils/creditNoteCreateBlocker.ts', import.meta.url), 'utf8');

  it('keeps the incomplete create button reachable and connects it to the status hint', () => {
    expect(source).toContain('disabled={submitting}');
    expect(source).toContain("aria-disabled={!submitting && createBlocker ? 'true' : undefined}");
    expect(source).toContain("aria-describedby={!submitting && createBlocker ? 'credit-note-create-hint' : undefined}");
    expect(source).toContain('id="credit-note-create-hint"');
    expect(source).toContain('role="status"');
    expect(source).toContain('className="button button--ghost"');
  });

  it('scrolls to and focuses the first missing field before returning from submit', () => {
    // The target, or a fallback when it isn't on the page yet (a serial list still loading, #1649).
    expect(source).toMatch(/if \(createBlocker\) \{\s*const target = \[createBlocker\.targetId, \.\.\.\(createBlocker\.fallbackIds \?\? \[\]\)\]\s*\.map\(\(id\) => document\.getElementById\(id\)\)\s*\.find\(\(element\) => element !== null\);\s*target\?\.scrollIntoView\(\{ block: 'center' \}\);\s*target\?\.focus\(\);\s*return;/);
  });

  it('routes customers without invoices back to the customer field', () => {
    expect(source).toContain('hasAvailableInvoices: filteredInvoices.length > fullyReturnedIds.size');
    expect(blockerSource).toContain('targetId: \'credit-note-ledger\'');
    expect(blockerSource).toContain('This ${noun} has no bills to credit. Pick another ${noun}.');
  });

  it('does not ask for a quantity when the selected invoice has no line inputs', () => {
    expect(source).toContain('hasLineItems: selectedLineItems.length > 0');
    expect(source).toContain('hasAmount: selectedLineItems.length > 0 && payloadItems.length > 0');
  });

  it('keeps the blocker as the only customer, invoice and amount guidance', () => {
    expect(source).not.toContain('Pick a supplier before creating a credit note.');
    expect(source).not.toContain('Pick a customer before creating a credit note.');
    expect(source).not.toContain('Select at least one invoice.');
    expect(source).not.toContain('Enter at least one discount amount.');
    expect(source).not.toContain('Enter at least one quantity to give back.');
  });
});

describe('credit note form opens with nobody picked (issue 1744)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('does not default to the first ledger after loading', () => {
    expect(source).not.toContain('firstLedger');
    expect(source).not.toContain('current || String(firstLedger.id)');
  });

  it('still opens filled from a ledger or invoice deep link', () => {
    expect(source).toContain('useState(queryLedgerId)');
    expect(source).toContain('setSelectedLedgerId(String(invoiceRes.data.ledger_id))');
    expect(renderPage('/credit-notes?ledger=3')).toContain('credit-note-form-title');
  });

  it('asks for a pick in step 1 while nobody is picked, with no count', () => {
    expect(source).toContain("'Pick the customer above to see their invoices.'");
    expect(source).toContain("'Pick the supplier above to see their purchase bills.'");
    expect(source).toContain("'This customer has no invoices to credit yet.'");
    expect(source).toContain("'This supplier has no bills to credit yet.'");
  });
});

describe('CreditNotesList', () => {
  it('says there are no notes yet, with a primary button', () => {
    const html = renderList();
    expect(html).toContain(EMPTY_NO_NOTES);
    expect(html).toContain('button--primary');
  });

  it('says nothing matches when filters are set, without the button', () => {
    const html = renderList({ hasFilters: true });
    expect(html).toContain(EMPTY_FILTERED);
    expect(html).not.toContain('button--primary');
  });

  it('with no bill at all, shows the first-bill block and no New credit note button', () => {
    const html = renderList({ firstRun: true, onFinishFirstBill: () => {} });
    expect(html).toContain('>No bills yet</h3>');
    expect(html).toContain('When a customer returns goods, the credit note is listed here. Your first bill takes about a minute.');
    expect(html).toContain('>Finish your first bill</button>');
    expect(html).not.toContain(EMPTY_NO_NOTES);
    expect(html).not.toContain('New credit note');
  });

  it('with bills, keeps the no-notes message and its New credit note button', () => {
    const html = renderList({ firstRun: false, onFinishFirstBill: () => {} });
    expect(html).toContain(EMPTY_NO_NOTES);
    expect(html).toContain('New credit note');
    expect(html).not.toContain('No bills yet');
  });

  it('shows the loading message, not the first-bill block, while loading', () => {
    const html = renderList({ firstRun: true, onFinishFirstBill: () => {}, loading: true });
    expect(html).toContain('Loading credit notes...');
    expect(html).not.toContain('No bills yet');
  });

  it('shows the loading message instead of the empty text', () => {
    const html = renderList({ loading: true });
    expect(html).toContain('Loading credit notes...');
    expect(html).not.toContain(EMPTY_NO_NOTES);
  });

  it('lists notes with status chips, one View button per card and the pager count', () => {
    const html = renderList({ notes: [note(1), note(2, 'cancelled')], total: 2 });
    for (const header of ['Number', 'Type', 'Date', 'Customer', 'Invoice', 'Amount', 'Status']) {
      expect(html).toContain(`>${header}</th>`);
    }
    expect(html).toContain('status-chip status-chip--success');
    expect(html).toContain('status-chip status-chip--cancelled');
    expect(html).not.toContain('style="background');
    expect(html).not.toContain('Cancel credit note');
    expect(html.match(/<\/svg>View<\/button>/g)).toHaveLength(2);
    expect(html).toMatch(/<strong>1–2<\/strong>\s*of 2 credit notes/);
  });

  it('flags the deep-linked note', () => {
    expect(renderList({ notes: [note(1)], total: 1, highlightId: 1 })).toContain('deep-link-target');
  });
});

describe('the line rows validate inline (issue 1089)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('never shows the browser validation bubble', () => {
    expect(source).toContain('<form className="stack" onSubmit={handleSubmit} noValidate>');
    expect(source).toContain("aria-invalid={errorShown ? 'true' : undefined}");
    expect(source).toContain("aria-describedby={errorShown ? `credit-line-error-${lineIndex}` : undefined}");
  });

  it('shows the error under the row, on blur and on submit', () => {
    expect(source).toContain('const errorShown = Boolean(error && (submitAttempted || lineTouched[line.quantityKey]));');
    expect(source).toContain('onBlur={() => setLineTouched((current) => ({ ...current, [line.quantityKey]: true }))}');
    expect(source).toMatch(/className="field-error credit-line__error"/);
  });

  it('refuses to send with an invalid line and focuses the first one', () => {
    expect(source).toContain('const firstInvalid = selectedLineItems.findIndex((line) => lineError(line));');
    expect(source).toContain("input?.scrollIntoView({ block: 'center' });");
    expect(source).toContain('input?.focus();');
  });

  it('leaves invalid lines out of the preview total', () => {
    expect(source).toContain('.filter((line) => !lineError(line))');
    expect(source).toContain('if (lineError(line)) {\n          return sum;\n        }');
  });

  it('lays the rows out with the credit-line classes, not inline grid styles', () => {
    expect(source).toContain('className="credit-line"');
    expect(source).not.toContain('gridTemplateColumns');
  });
});

describe('reloading a credit note opened from a bill keeps invoice= (issue 1614)', () => {
  it('does not strip invoice= while the deep-linked invoice is still preloading', () => {
    const params = new URLSearchParams('ledger=3&invoice=5');
    const next = nextCreditNoteSearchParams(params, {
      formOpen: true,
      invoicePreloading: true,
      selectedLedgerId: '3',
      selectedInvoiceIds: [],
    });
    expect(next).toBeNull();
  });

  it('keeps ?ledger=3&invoice=5 unchanged once preload ticks the invoice', () => {
    const params = new URLSearchParams('ledger=3&invoice=5');
    const next = nextCreditNoteSearchParams(params, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: [5],
    });
    expect(next).toBeNull();
  });

  it('adds ledger= when opened from an invoice-only link after preload finishes', () => {
    const params = new URLSearchParams('invoice=5');
    const next = nextCreditNoteSearchParams(params, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: [5],
    });
    expect(next?.get('ledger')).toBe('3');
    expect(next?.get('invoice')).toBe('5');
  });

  it('removes invoice= once preload finishes and no bill is ticked (e.g. cancelled bill)', () => {
    const params = new URLSearchParams('ledger=3&invoice=5');
    const next = nextCreditNoteSearchParams(params, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: [],
    });
    expect(next?.get('ledger')).toBe('3');
    expect(next?.has('invoice')).toBe(false);
  });

  it('drops invoice= when two bills are ticked and restores it when back to one', () => {
    const withOne = new URLSearchParams('ledger=3&invoice=5');
    const withTwo = nextCreditNoteSearchParams(withOne, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: [5, 6],
    });
    expect(withTwo?.get('ledger')).toBe('3');
    expect(withTwo?.has('invoice')).toBe(false);

    const backToOne = nextCreditNoteSearchParams(withTwo!, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: [6],
    });
    expect(backToOne?.get('ledger')).toBe('3');
    expect(backToOne?.get('invoice')).toBe('6');
  });

  it('does not tick a cancelled bill during preload and strips invoice= once preload finishes', () => {
    const selected = preloadedInvoiceIds({ id: 5, status: 'cancelled' });
    expect(selected).toEqual([]);

    const params = new URLSearchParams('ledger=3&invoice=5');
    const next = nextCreditNoteSearchParams(params, {
      formOpen: true,
      invoicePreloading: false,
      selectedLedgerId: '3',
      selectedInvoiceIds: selected,
    });
    expect(next?.get('ledger')).toBe('3');
    expect(next?.has('invoice')).toBe(false);
  });

  it('ticks an active bill during preload', () => {
    expect(preloadedInvoiceIds({ id: 5, status: 'active' })).toEqual([5]);
  });

  it('strips invoice= on a missing bill both with and without ledger=', () => {
    const withoutLedger = clearInvoiceSearchParam(new URLSearchParams('invoice=999999'));
    expect(withoutLedger.toString()).toBe('');

    const withLedger = clearInvoiceSearchParam(new URLSearchParams('ledger=3&invoice=999999'));
    expect(withLedger.get('ledger')).toBe('3');
    expect(withLedger.has('invoice')).toBe(false);

    const unchanged = new URLSearchParams('ledger=3');
    expect(clearInvoiceSearchParam(unchanged)).toBe(unchanged);
  });
});

describe('credit-note bill picker past 500 bills (issue 1641)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('pages through every bill instead of asking for one page of 500', () => {
    expect(source).toMatch(/fetchAllPages<Invoice>\(async \(page, pageSize\)/);
    expect(source).toContain('params: { page, page_size: pageSize, show_cancelled: false }');
    expect(source).not.toMatch(/'\/invoices\/', \{\s*params: \{ page_size: 500/);
  });
});

describe('credit-note original bill numbers (issue 1724)', () => {
  it('renders customer and supplier bill numbers together, keeping the fallback for a missing bill', () => {
    const missingBillId = 99999;
    const html = renderList({
      notes: [note(1), { ...note(2), direction: 'inward', invoice_ids: [6] }, { ...note(3), invoice_ids: [missingBillId] }],
      invoices: [{ id: 5, invoice_number: 'INV-5' }, { id: 6, invoice_number: 'PINV-6' }],
      total: 3,
    });
    expect(html).toContain('INV-5');
    expect(html).toContain('PINV-6');
    expect(html).toContain(`#${missingBillId}`);
    expect(html).not.toContain('Invoice #6');
  });
});

describe('a goods return knows what already came back (issue 1600)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('greys a fully returned bill, disables its tick and swaps the badge, for a goods return only', () => {
    expect(source).toContain("creditNoteType === 'return' ? filteredInvoices.filter(isFullyReturned)");
    expect(source).toContain('disabled={fullyReturned}');
    expect(source).toContain("cursor: fullyReturned ? 'not-allowed' : 'pointer'");
    expect(source).toContain("...(fullyReturned ? { opacity: 0.6, background: 'var(--bg-soft)' } : {})");
    expect(source).toContain('const creditStatus = fullyReturned ? fullyReturnedMeta : invoiceCreditStatusMeta[invoice.credit_status];');
    expect(source).toContain('Nothing left to return.');
  });

  it('unticks a fully returned bill when the note turns into a goods return', () => {
    expect(source).toContain('const next = current.filter((invoiceId) => !fullyReturnedIds.has(invoiceId));');
  });

  it('starts the quantity at what is left and caps it there', () => {
    expect(source).toContain("creditNoteType === 'return' ? withLeftDefaults(quantities, selectedLineItems) : quantities");
    expect(source).toContain("max={creditNoteType === 'discount' ? billedLineTotal : left}");
    expect(source).toContain("creditLineError('quantity', returnLineQuantity(line, returnQuantities, serialTicks), leftToReturn(line.item)");
    expect(source).toContain('returnQuantities,\n      serialTicks,\n    );');
  });

  it('shows Sold · Returned · Left on a return, and Qty only on a discount', () => {
    expect(source).toContain('{soldReturnedText(line.item)}<strong>Left {left}</strong>');
    expect(source).toContain("{creditNoteType === 'discount' ? `Qty ${line.item.quantity} • ` : null}");
  });

  it('a line with nothing left is greyed and says All returned instead of a field', () => {
    expect(source).toContain("const allReturned = creditNoteType === 'return' && left === 0;");
    expect(source).toContain("style={allReturned ? { opacity: 0.6, background: 'var(--bg-soft)' } : undefined}");
    expect(source).toContain('<strong>All returned</strong>');
    expect(source).toContain('{line.serialLine && !allReturned ? (');
  });
});

describe('a kept unfinished credit note (issue 870, step 5)', () => {
  const page = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');
  const hook = readFileSync(new URL('./credit-notes/useCreditNoteDraft.ts', import.meta.url), 'utf8');

  it('puts the notice first in the form, above "This note is for", with Start fresh wired in', () => {
    const notice = page.indexOf('<KeptDraftNotice');
    expect(notice).toBeGreaterThan(0);
    expect(notice).toBeLessThan(page.indexOf('This note is for *'));
    expect(page).toContain('onStartFresh={draft.startFresh}');
  });

  it('restarts the form on Start fresh, which keeps the dialog open and takes the customer and bill out of the address', () => {
    expect(page).toMatch(/<LedgerCombobox\s+key=\{draft\.freshStart\}/);
    expect(page).toMatch(/function blankForm\(\) \{[\s\S]*next\.delete\('ledger'\);[\s\S]*next\.delete\('invoice'\);/);
    expect(page).not.toMatch(/function blankForm\(\) \{[^}]*setFormOpen/);
    expect(hook).toContain('args.blank()');
  });

  it('clears the kept draft on a saved note, and tells the draft the ticks closing drops', () => {
    expect(page).toContain('draft.saved();');
    expect(page).toContain('draft.closing(hasSerialTicks(serialTicks));');
  });

  it('writes nothing until the user touches the dialog, so opening and closing never replaces or clears a draft', () => {
    expect(page).toContain('{...draft.interactionProps}');
    expect(hook).toContain('if (!draftKey || !armed.current || !decided) return undefined;');
    expect(hook).toContain('onPointerDownCapture: arm, onKeyDownCapture: arm, onInputCapture: arm, onChangeCapture: arm');
  });

  it('waits for the bills and any linked bill before deciding, and shows no form until it has', () => {
    expect(page).toContain('ready: !loadingBootstrap && !invoicePreloading && company !== null');
    expect(page).toContain('{loadingBootstrap || draft.restoring ? <LoadingState');
    expect(page).toContain('{!loadingBootstrap && !draft.restoring ? (');
  });

  it('waits for the signed-in user too, and lets go when that check failed', () => {
    expect(hook).toContain('creditNoteDraftReadiness({ listsReady: args.ready, draftKey, profileLoaded })');
    expect(hook).toContain("if (readiness === 'wait') return undefined;");
    expect(hook).toMatch(/if \(readiness === 'cannot-keep'\) \{\s+setDecided\(true\);/);
  });

  it('leaves the draft alone when the lists did not load: a missing bill is not a cancelled one', () => {
    expect(page).toContain('listsFailed: !loadingBootstrap && company === null');
    expect(hook).toContain('restoring: args.formOpen && !decided && !args.listsFailed');
  });

  it('never goes back to "Loading" for a linked purchase bill that arrives after the lists', () => {
    expect(page.match(/setLoadingBootstrap\(true\)/g)).toHaveLength(1);
  });
});

describe('a bill edited while its credit note is being filled in (issue 1818)', () => {
  const page = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('reads the bills only through the take-off, so every read of the list compares the ticked bills', () => {
    expect(page.match(/setAllInvoices\(/g)).toHaveLength(1);
    expect(page).not.toMatch(/setAllInvoices\(await/);
    expect(page).toContain('takeOffEditedBills(await fetchInvoices())');
    expect(page).toContain('takeOffEditedBillsRef.current(invoicesRes)');
  });

  it('a refused save reads the bills again, and a take-off replaces the toast', () => {
    const catchBlock = page.slice(page.indexOf("const message = getApiErrorMessage(err, 'Unable to create credit note');"));
    const reread = catchBlock.indexOf('if (takeOffEditedBills(await fetchInvoices()) > 0) return;');
    expect(reread).toBeGreaterThan(0);
    // Before the serial check and the toast.
    expect(reread).toBeLessThan(catchBlock.indexOf('const refusedLine'));
    expect(reread).toBeLessThan(catchBlock.indexOf('setError(message);'));
  });

  it('keeps the server message as a toast for any other refusal, and when the list cannot be read', () => {
    const catchBlock = page.slice(page.indexOf("const message = getApiErrorMessage(err, 'Unable to create credit note');"));
    expect(catchBlock).toMatch(/try \{\s+if \(takeOffEditedBills\(await fetchInvoices\(\)\) > 0\) return;\s+\} catch \{/);
    expect(catchBlock).toContain('setError(message);');
  });

  it('takes the edited bills off the tick, with what was typed for them, and keeps the other ticked bills', () => {
    const takeOff = page.slice(page.indexOf('function takeOffEditedBills('), page.indexOf('takeOffEditedBillsRef.current = takeOffEditedBills;'));
    expect(takeOff).toContain('forgetBillLines(gone);');
    expect(takeOff).toContain('now.ticked.filter((id) => !gone.includes(id))');
    expect(takeOff).toContain('setSelectedInvoiceIds(remaining);');
    // Customer, date, reason and kind of note are not touched.
    expect(takeOff).not.toMatch(/setSelectedLedgerId|setReason|setCreditNoteType|setCreditNoteDateChoice|setDirection/);
  });

  it('compares with the line ids the bill had when it was ticked, also after a kept draft came back', () => {
    expect(page).toContain('rememberTickedLines(tickedLinesRef.current, selectedInvoiceIds, allInvoices)');
    expect(page).toContain('known: tickedLinesRef.current');
  });

  it('shows the box under the invoice list, before the late note box, and ends it with a tick, a save or a change of customer', () => {
    const box = page.indexOf('<EditedBillsNotice notice={editedNotice}');
    const late = page.indexOf('<LateNoteWarning warning={lateWarning}');
    expect(box).toBeGreaterThan(page.indexOf('Pick the invoices'));
    expect(box).toBeLessThan(late);
    expect(page).toContain('editedBillsMarkHolds(editedMark, { ledgerId: selectedLedgerId, direction, ticked: selectedInvoiceIds })');
    expect(page).toMatch(/draft\.saved\(\);\s+setEditedMark\(null\);/);
  });

  it('scrolls to the box once it is on screen', () => {
    expect(page).toContain("editedBoxRef.current?.scrollIntoView({ block: 'center' });");
  });
});

describe('the late note box follows the server (issue 1811 follow-up)', () => {
  const page = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('counts a ticked invoice only when the note has a line for it (quantity or amount above 0)', () => {
    expect(page).toContain('invoicesBeingCredited(filteredInvoices.filter((invoice) => selectedInvoiceMap.has(invoice.id)), payloadItems)');
    expect(page).toContain('payloadItems, selectedInvoiceMap, selectedLedgerId]);');
  });
});

describe('supplier credit note bill picker shows the supplier bill number (issue 1830)', () => {
  const source = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');

  it('shows the supplier invoice number under ours, only when the bill has one', () => {
    expect(source).toContain('{invoice.supplier_invoice_number ? (');
    expect(source).toContain("Supplier's bill {invoice.supplier_invoice_number}");
    expect(source).toContain("overflowWrap: 'anywhere'");
  });
});

describe("a wrong number or date on a supplier's note (issue 1831)", () => {
  const page = readFileSync(new URL('./CreditNotesPage.tsx', import.meta.url), 'utf8');
  const submit = page.slice(page.indexOf('async function handleSubmit('), page.indexOf('const payload: CreditNoteCreate'));

  it('is checked on Save for a supplier only, before the lines and before anything is sent', () => {
    const check = submit.indexOf('supplierNoteErrors(');
    expect(submit.lastIndexOf("if (direction === 'inward') {", check)).toBeGreaterThan(0);
    expect(check).toBeLessThan(submit.indexOf('const firstInvalid'));
    expect(submit).toContain('indiaToday(),');
    expect(submit).not.toContain('setError(');
    expect(page).not.toContain("Enter the number and date on the supplier's credit note.");
  });

  it('scrolls to and focuses the first wrong field, in the order of the form', () => {
    expect(submit).toMatch(/noteDateProblem \? 'credit-note-date'\s+: problems\.number \? 'credit-note-supplier-number' : 'credit-note-supplier-date'/);
    expect(submit).toMatch(/field\?\.scrollIntoView\(\{ block: 'center' \}\);\s+field\?\.focus\(\);\s+return;/);
  });

  it('drops the date error when a bill is ticked or unticked', () => {
    expect(page).toMatch(/current\.date \? \{ \.\.\.current, date: undefined \} : current\)\);\s+\}, \[tickedKey\]\);/);
  });
});
