import { describe, expect, it } from 'vitest';
import {
  initialLineDetails,
  keepLineDetailsOpen,
  lineDetailsOpen,
  lineGstLabel,
  lineGstRate,
  lineHasDetails,
  moreOptionsSummary,
  interstateBillOfSupplyWarning,
  placeOfSupplyLineText,
  placeOfSupplyMode,
  toggleLineDetails,
} from './composerLayout';
import { resolvePlaceOfSupply } from '../../utils/gstStates';

describe('moreOptionsSummary', () => {
  it('names everything inside on a sales invoice, in the order of the issue', () => {
    expect(moreOptionsSummary({ voucherType: 'sales', inUse: [] }))
      .toBe('Due date, reference, shipping, round off, prices include GST, stock');
  });

  it('leaves out what a document does not have', () => {
    expect(moreOptionsSummary({ voucherType: 'quotation', inUse: [] }))
      .toBe('Reference, shipping, round off, prices include GST');
    expect(moreOptionsSummary({ voucherType: 'proforma', inUse: [] }))
      .toBe('Reference, shipping, round off, prices include GST, stock');
    expect(moreOptionsSummary({ voucherType: 'purchase', inUse: [] }))
      .toBe('Due date, reference, round off, prices include GST, stock');
  });

  it('does not offer "prices include GST" when the document charges none', () => {
    expect(moreOptionsSummary({ voucherType: 'sales', inUse: [], chargesGst: false }))
      .toBe('Due date, reference, shipping, round off, stock');
    expect(moreOptionsSummary({ voucherType: 'quotation', inUse: [], chargesGst: false }))
      .toBe('Reference, shipping, round off');
  });

  it('says what is in use instead, as the Advanced options row did', () => {
    expect(moreOptionsSummary({ voucherType: 'sales', inUse: ['due date', 'round off'] }))
      .toBe('In use: due date · round off');
  });
});

describe('+ Discount or note', () => {
  const line = { id: 3, discount_value: '', description: '' };
  const closed = initialLineDetails(false);

  it('is closed by default', () => {
    expect(lineHasDetails(line)).toBe(false);
    expect(lineDetailsOpen(line, closed)).toBe(false);
  });

  it('opens when tapped, for that line only', () => {
    const state = toggleLineDetails(closed, [3, 4], 3, true);
    expect(lineDetailsOpen(line, state)).toBe(true);
    expect(lineDetailsOpen({ ...line, id: 4 }, state)).toBe(false);
  });

  it('shows open on a line that has a discount or a description', () => {
    expect(lineDetailsOpen({ ...line, discount_value: '10' }, closed)).toBe(true);
    expect(lineDetailsOpen({ ...line, discount_value: '-1' }, closed)).toBe(true);
    expect(lineDetailsOpen({ ...line, description: 'Batch B-12' }, closed)).toBe(true);
  });

  it('keeps a line with a value open, even after "−" was tapped on it (#1219)', () => {
    const state = toggleLineDetails(initialLineDetails(true), [3], 3, false);
    expect(lineDetailsOpen({ ...line, discount_value: '5' }, state)).toBe(true);
    expect(lineDetailsOpen(line, state)).toBe(false);
  });

  it('treats a zero or blank discount and a blank note as not in use', () => {
    expect(lineHasDetails({ discount_value: '0', description: '' })).toBe(false);
    expect(lineHasDetails({ discount_value: '0.00', description: '   ' })).toBe(false);
  });

  it('opens new lines once it was last left open, from the showLineExtras pref (#1219)', () => {
    const remembered = initialLineDetails(true);
    expect(lineDetailsOpen(line, remembered)).toBe(true);
    expect(lineDetailsOpen({ ...line, id: 99 }, remembered)).toBe(true);
  });

  it('makes the last tap the rule for new lines, and leaves the lines already there as they were', () => {
    // Line 3 is open (tapped), line 4 is closed; "−" on line 4 changes nothing for 3.
    let state = toggleLineDetails(closed, [3, 4], 3, true);
    expect(state.byDefault).toBe(true);
    expect(lineDetailsOpen({ ...line, id: 4 }, state)).toBe(false);
    expect(lineDetailsOpen({ ...line, id: 5 }, state)).toBe(true); // a new line follows the tap
    state = toggleLineDetails(state, [3, 4, 5], 5, false);
    expect(state.byDefault).toBe(false);
    expect(lineDetailsOpen(line, state)).toBe(true);
    expect(lineDetailsOpen({ ...line, id: 5 }, state)).toBe(false);
    expect(lineDetailsOpen({ ...line, id: 6 }, state)).toBe(false);
  });

  it('keeps a line being typed in open without changing the rule for new lines', () => {
    const state = keepLineDetailsOpen(closed, 3);
    expect(lineDetailsOpen(line, state)).toBe(true);
    expect(state.byDefault).toBe(false);
    expect(keepLineDetailsOpen(state, 3)).toBe(state);
  });
});

describe('placeOfSupplyMode', () => {
  const companyGst = '29ABCDE1234F1ZW';
  const sale = (over: Partial<Parameters<typeof placeOfSupplyMode>[0]> = {}) => placeOfSupplyMode({
    applies: true,
    ledgerId: '7',
    placeOfSupply: '29',
    defaultPlaceOfSupply: '29',
    warning: null,
    changeOpened: false,
    ...over,
  });

  it('is one line once a customer is chosen and the state is their default', () => {
    expect(sale()).toBe('line');
  });

  it('shows nothing before a customer is chosen, or when it does not apply', () => {
    expect(sale({ ledgerId: '' })).toBe('none');
    expect(sale({ applies: false })).toBe('none');
  });

  it('falls back to the full field when the state was changed by hand', () => {
    expect(sale({ placeOfSupply: '27' })).toBe('field');
  });

  it('falls back to the full field when there is a warning', () => {
    expect(sale({ warning: 'This invoice was saved with 27 …' })).toBe('field');
  });

  it('falls back to the full field when no state could be worked out', () => {
    const code = resolvePlaceOfSupply(null, '7', companyGst, '99ABCDE1234F1Z5');
    expect(code).toBe('');
    expect(sale({ placeOfSupply: code, defaultPlaceOfSupply: code })).toBe('field');
  });

  it('shows the full field after Change', () => {
    expect(sale({ changeOpened: true })).toBe('field');
  });

  it("takes a registered buyer's GSTIN state, and the company's own for one without", () => {
    const registered = resolvePlaceOfSupply(null, '7', companyGst, '27AABCM7777K1ZU');
    expect(sale({ placeOfSupply: registered, defaultPlaceOfSupply: registered })).toBe('line');
    const walkIn = resolvePlaceOfSupply(null, '7', companyGst, '');
    expect(walkIn).toBe('29');
    expect(sale({ placeOfSupply: walkIn, defaultPlaceOfSupply: walkIn })).toBe('line');
  });
});

describe('placeOfSupplyLineText', () => {
  it('names the state, its code and the tax heads', () => {
    expect(placeOfSupplyLineText('29', false)).toBe('Karnataka (29) · CGST + SGST');
    expect(placeOfSupplyLineText('27', true)).toBe('Maharashtra (27) · IGST');
  });

  it('names no tax heads on a Bill of Supply', () => {
    expect(placeOfSupplyLineText('27', false, false)).toBe('Maharashtra (27)');
    expect(placeOfSupplyLineText('29', true, false)).toBe('Karnataka (29)');
  });
});

describe('interstateBillOfSupplyWarning', () => {
  const sale = {
    isBillOfSupply: true,
    interstate: true,
    placeOfSupply: '29',
    companyGst: '27ABCDE1234F1Z0',
    customer: { name: 'Kaveri Traders', gst: '29ABCDE1234F1ZW' },
  };

  it('names the customer and both states, with no section numbers', () => {
    expect(interstateBillOfSupplyWarning(sale)).toBe(
      'Kaveri Traders is in Karnataka. Under the composition scheme you can sell only within Maharashtra. Check the place of supply before you save.',
    );
  });

  it('names only the place of supply when the customer is not known to be there', () => {
    const start = /^The place of supply is Karnataka\. Under the composition scheme/;
    expect(interstateBillOfSupplyWarning({ ...sale, customer: { name: 'Walk-in', gst: '' } })).toMatch(start);
    expect(interstateBillOfSupplyWarning({ ...sale, customer: { name: 'Asha Stores', gst: '27ABCDE1234F1Z0' } })).toMatch(start);
  });

  it('warns only on a Bill of Supply to another state', () => {
    expect(interstateBillOfSupplyWarning({ ...sale, interstate: false })).toBeNull();
    expect(interstateBillOfSupplyWarning({ ...sale, isBillOfSupply: false })).toBeNull();
  });
});

describe('lineGstLabel', () => {
  it('is the read-only rate from the product', () => {
    expect(lineGstLabel(5)).toBe('GST 5%');
    expect(lineGstLabel(0.25)).toBe('GST 0.25%');
    expect(lineGstLabel(0)).toBe('GST 0%');
    expect(lineGstLabel(Number.NaN)).toBe('GST 0%');
    expect(lineGstRate(18)).toBe('18%');
    expect(lineGstRate(0.1)).toBe('0.1%');
  });
});
