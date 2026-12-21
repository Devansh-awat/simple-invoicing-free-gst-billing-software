import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureEvent } from '../../../lib/analytics';
import type { ProductFormState } from '../types';
import { createProductFormTracker, filledProductFields } from './productFormEvents';

vi.mock('../../../lib/analytics', () => ({ captureEvent: vi.fn() }));

const calls = () => vi.mocked(captureEvent).mock.calls;
const names = () => calls().map(([name]) => name);
const last = () => calls()[calls().length - 1];

function form(overrides: Partial<ProductFormState> = {}): ProductFormState {
  return {
    name: '', sku: '', hsn_sac: '', price: '', gst_rate: '', unit: 'Pieces',
    allow_decimal: false, maintain_inventory: false, track_serials: false, initial_quantity: '',
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(captureEvent).mockClear();
});

describe('quick-add item form events (issue 1853)', () => {
  it('sends exactly one product_form_opened per open, even when the open runs twice', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.opened();
    expect(calls()).toEqual([['product_form_opened', { source: 'invoice_quick_add' }]]);

    tracker.closed();
    tracker.opened();
    expect(names()).toEqual(['product_form_opened', 'product_form_opened']);
  });

  it('counts each refused empty Save press, with the reason and field names', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.refused('missing_fields', ['name', 'price', 'gst']);
    tracker.refused('missing_fields', ['name', 'price', 'gst']);
    expect(calls().slice(1)).toEqual([
      ['product_save_refused', { source: 'invoice_quick_add', reason: 'missing_fields', fields: ['name', 'price', 'gst'], attempt: 1 }],
      ['product_save_refused', { source: 'invoice_quick_add', reason: 'missing_fields', fields: ['name', 'price', 'gst'], attempt: 2 }],
    ]);
  });

  it('sends product_form_abandoned with the refused presses and filled field names when closed after them', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.refused('missing_fields', ['price', 'gst']);
    tracker.refused('hsn', ['hsn']);
    tracker.abandoned(form({ name: 'Basmati rice 5 kg', hsn_sac: '1006', sku: 'RICE5' }));
    expect(last()).toEqual([
      'product_form_abandoned',
      { source: 'invoice_quick_add', refused_presses: 2, filled: ['name', 'hsn'] },
    ]);
  });

  it('sends refused_presses 0 when the form is closed without any Save press', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.abandoned(form());
    expect(last()).toEqual(['product_form_abandoned', { source: 'invoice_quick_add', refused_presses: 0, filled: [] }]);
  });

  it('sends no give-up after a good save, and starts counting again on the next open', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.refused('missing_fields', ['gst']);
    tracker.saved();
    tracker.abandoned(form({ name: 'Pen', price: '10', gst_rate: '18' }));
    tracker.closed();
    expect(names()).toEqual(['product_form_opened', 'product_save_refused']);

    tracker.opened();
    tracker.refused('server', []);
    expect(last()).toEqual(['product_save_refused', { source: 'invoice_quick_add', reason: 'server', fields: [], attempt: 1 }]);
    tracker.abandoned(form());
    expect(last()?.[0]).toBe('product_form_abandoned');
  });

  it('sends one give-up per open, even if Escape and the close button both fire', () => {
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.abandoned(form());
    tracker.abandoned(form());
    tracker.closed();
    expect(names()).toEqual(['product_form_opened', 'product_form_abandoned']);
  });

  it('never puts a typed value in any event', () => {
    const typed = form({ name: 'Secret Widget', price: '4321.5', gst_rate: '12', hsn_sac: '847130', initial_quantity: '77', sku: 'SKU-XYZ' });
    const tracker = createProductFormTracker();
    tracker.opened();
    tracker.refused('opening_stock', ['stock']);
    tracker.abandoned(typed);
    const sent = JSON.stringify(calls());
    for (const value of ['Secret Widget', '4321.5', '847130', '77', 'SKU-XYZ', '"12"']) {
      expect(sent).not.toContain(value);
    }
    expect(filledProductFields(typed)).toEqual(['name', 'hsn', 'price', 'gst', 'stock']);
  });

  it('does not count a field that holds only spaces as filled', () => {
    expect(filledProductFields(form({ name: '   ', price: ' ' }))).toEqual([]);
  });
});

/* No DOM in these tests, so the modal's wiring is read from its source. */
const modalSource = readFileSync(fileURLToPath(new URL('./ProductQuickCreateModal.tsx', import.meta.url)), 'utf8');

describe('ProductQuickCreateModal sends the events (issue 1853)', () => {
  it('counts the open and forgets it on any close', () => {
    expect(modalSource).toMatch(/if \(showProductCreateModal\) \{\s*tracker\.opened\(\);\s*\} else \{\s*tracker\.closed\(\);\s*\}/);
  });

  it('refuses with a reason at every early return in save(), and on an API refusal', () => {
    expect(modalSource).toContain("tracker.refused('missing_fields', missing);");
    expect(modalSource).toContain("tracker.refused('opening_stock', ['stock']);");
    expect(modalSource).toContain("tracker.refused('hsn', ['hsn']);");
    expect(modalSource).toContain("tracker.refused('negative_stock', ['stock']);");
    expect(modalSource).toMatch(/plainProductError\(getApiErrorMessage\(err, 'Unable to create product'\)\)\);\s*tracker\.refused\('server', \[\]\);/);
    expect(modalSource.match(/tracker\.refused\(/g)).toHaveLength(5);
  });

  it('sends nothing for a double press while saving', () => {
    expect(modalSource).toContain('if (submitGuard.busy) return;\n    const hsnCode');
  });

  it('marks a created product as saved before the form closes', () => {
    expect(modalSource).toMatch(/await api\.post<Product>\('\/products\/', payload\);\s*tracker\.saved\(\);/);
  });

  it('sends the give-up from the close button and Escape only', () => {
    expect(modalSource).toContain('<ModalCloseButton onClick={closeWithoutSaving}');
    expect(modalSource).toMatch(/useEscapeClose\(\(\) => \{\s*if \(showProductCreateModal\) \{\s*closeWithoutSaving\(\);/);
    expect(modalSource.match(/tracker\.abandoned\(/g)).toHaveLength(1);
  });
});
