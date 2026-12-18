import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LineDetailsToggle, MORE_OPTIONS_ID, MoreOptionsToggle, PlaceOfSupplyLine, PricesIncludeGstNote } from './ComposerDisclosures';

const noop = () => undefined;
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

describe('MoreOptionsToggle', () => {
  it('is a disclosure button with a chevron, not a checkbox, and names what is inside while closed', () => {
    const html = renderToString(<MoreOptionsToggle open={false} hint="Due date, reference" onToggle={noop} />);
    expect(html).toMatch(/^<button type="button"/);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(`aria-controls="${MORE_OPTIONS_ID}"`);
    expect(html).not.toContain('checkbox');
    expect(html).toContain('<svg');
    expect(html).toContain('<span class="form-advanced-toggle__label">More options</span>');
    expect(html).toContain('<span class="form-advanced-toggle__hint">Due date, reference</span>');
  });

  it('drops the hint once open', () => {
    const html = renderToString(<MoreOptionsToggle open hint="Due date, reference" onToggle={noop} />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('form-advanced-toggle__hint');
    expect(text(html)).toBe('More options');
  });
});

describe('PlaceOfSupplyLine', () => {
  it('says the state and the tax heads, with Change', () => {
    expect(text(renderToString(<PlaceOfSupplyLine code="29" interstate={false} onChange={noop} />)))
      .toBe('Place of supply: Karnataka (29) · CGST + SGST · Change');
    const igst = renderToString(<PlaceOfSupplyLine code="27" interstate onChange={noop} />);
    expect(text(igst)).toBe('Place of supply: Maharashtra (27) · IGST · Change');
    expect(igst).toContain('aria-label="Change place of supply"');
    expect(igst).toMatch(/<span class="composer-nowrap">·.*<button[^>]*>Change<\/button><\/span>/);
  });
});

describe('PricesIncludeGstNote', () => {
  it('is a small muted note with Change', () => {
    const html = renderToString(<PricesIncludeGstNote onChange={noop} />);
    expect(html).toContain('class="muted-text composer-items-note"');
    expect(text(html)).toBe('Prices include GST · Change');
    expect(html).toMatch(/<span class="composer-nowrap">·.*<button[^>]*>Change<\/button><\/span>/);
  });
});

describe('LineDetailsToggle', () => {
  it('is a 44px link-button "+ Discount or note" naming its line', () => {
    const html = renderToString(<LineDetailsToggle lineNumber={2} open={false} onToggle={noop} />);
    expect(html).toContain('link-button link-button--tap');
    expect(html).toContain('aria-label="Discount or note, line 2"');
    expect(html).toContain('aria-expanded="false"');
    expect(text(html)).toBe('Discount or note');
    expect(html).toContain('lucide-plus');
  });

  it('reads "− Discount or note" when open, and closes unless a value is in use (issue 1219)', () => {
    const open = renderToString(<LineDetailsToggle lineNumber={1} open onToggle={noop} controls="item-disc-value-4" />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('aria-controls="item-disc-value-4"');
    expect(open).toContain('lucide-minus');
    expect(open).not.toContain('disabled');
    const inUse = renderToString(<LineDetailsToggle lineNumber={1} open inUse onToggle={noop} />);
    expect(inUse).toContain('disabled');
    expect(inUse).toContain('title="Clear the discount and the note to hide them"');
  });
});

/* The composer renders its form only after data loads (effects), which
   renderToString cannot run, so where each control sits is checked in the source. */
describe('composer layout, issue 1214', () => {
  const source = readFileSync(fileURLToPath(new URL('../InvoicesPageView.tsx', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  const at = (needle: string) => {
    const index = source.indexOf(needle);
    expect(index, needle).toBeGreaterThan(-1);
    return index;
  };

  it('puts the moved controls inside More options, after the totals', () => {
    const toggle = at('<MoreOptionsToggle');
    const body = at('id={MORE_OPTIONS_ID}');
    expect(at('<ComposerTotals')).toBeLessThan(toggle);
    for (const control of ['id="invoice-due-mode"', 'id="invoice-reference-notes"', 'id="invoice-supplier-ref"', 'id="invoice-shipping-same"', 'id="invoice-apply-round-off"', 'id="invoice-tax-inclusive"', 'composer-more-options__stock']) {
      expect(at(control), control).toBeGreaterThan(body);
    }
  });

  it('remembers More options in the composer prefs, from the tap only', () => {
    expect(source).toContain('updateInvoiceComposerPrefs({ showMoreOptions: open })');
    expect(source).not.toContain('showAdvanced');
    expect(source).not.toContain('Advanced options</span>');
  });

  it('drops the New product link; the picker makes products', () => {
    expect(source).not.toMatch(/>\s*New product\s*</);
    expect(source).toContain('onCreateNew={(name) => openProductCreateFromLine(name, item.id, sheetPriceFromLine(item, isSaleLike))}');
  });

  it('puts "+ Add line item" right under the lines, before the totals', () => {
    expect(at('Add line item\n')).toBeLessThan(at('<ComposerTotals'));
    expect(at('<LineDetailsToggle')).toBeLessThan(at('Add line item\n'));
  });

  it('shows the bill type row instead of the Voucher type select by default', () => {
    expect(at('<BillTypeRow')).toBeLessThan(at('<VoucherTypeSelect'));
    expect(source).toMatch(/showBillTypeRow\(\{\s*urlPicksDocument/);
  });

  it('keeps the place-of-supply field for the cases that need it', () => {
    expect(source).toContain("placeOfSupplyShown === 'line'");
    expect(source).toContain("placeOfSupplyShown === 'field'");
    expect(at('<PlaceOfSupplyLine')).toBeLessThan(at('<PlaceOfSupplyField'));
  });

  it("starts a customer with no GSTIN at their last bill's place of supply, with the hint, issue 1463", () => {
    expect(source).toContain('fetchBills: fetchLastSalesBill');
    expect(source).toContain('hint={showsLastBillHint(lastBillPlace, placeOfSupplyChoice, selectedLedgerId) ? LAST_BILL_PLACE_OF_SUPPLY_HINT : null}');
    // A hand pick cancels any lookup still running and drops the hint before it sets the state.
    const handPick = source.slice(at('<PlaceOfSupplyField'), at('hint={showsLastBillHint'));
    expect(handPick.indexOf('lastPlaceLookupsRef.current.cancel();')).toBeGreaterThan(-1);
    expect(handPick.indexOf('setLastBillPlace(null);')).toBeGreaterThan(-1);
    expect(handPick.indexOf('lastPlaceLookupsRef.current.cancel();')).toBeLessThan(handPick.indexOf('setPlaceOfSupplyChoice({ ledgerId: selectedLedgerId, code })'));
    // The prefill is a choice, never what a saved bill was saved with.
    expect(source).not.toMatch(/setSavedPlaceOfSupply\(choice\)/);
  });

  it('says in the quotation conversion box when the last bill changes the tax heads, review of 1480', () => {
    const box = source.slice(at('data-testid="quotation-conversion-banner"'), at('{conversionOutOfDate ? ('));
    // The second paragraph: after "Review it, …", before any warning.
    expect(box.indexOf('Review it, scan any serials and save.')).toBeGreaterThan(-1);
    expect(box.indexOf('<p className="muted-text conversion-tax-split-notice" data-testid="quotation-conversion-tax-split">{conversionSplitNotice}</p>'))
      .toBeGreaterThan(box.indexOf('Review it, scan any serials and save.'));
    expect(source).toContain('quotationInterstate: conversion.quotation_interstate_supply ?? false');
    // The server's own tax_split_changed warning is hidden when the bill's heads equal the quotation's.
    expect(source).toContain('showsServerTaxSplitWarning(warning.code, composerInterstateSupply, conversion.quotation_interstate_supply)');
    expect(source).toContain('lastBill: lastBillFound,');
    // A hand pick drops the hint but not the notice; a reset (after saving, or a cancel) drops both.
    const handPick = source.slice(at('<PlaceOfSupplyField'), at('hint={showsLastBillHint'));
    expect(handPick).not.toContain('setLastBillFound(null)');
    expect(source).toMatch(/setLastBillPlace\(null\);\n\s*setLastBillFound\(null\);/);
  });

  it('puts quoted prices in a hint after the quotation conversion warnings', () => {
    const box = source.slice(at('data-testid="quotation-conversion-banner"'), at('{challanAlreadyInvoiced ? ('));
    const warning = box.indexOf('className="field-warning" data-warning={warning.code}');
    const hint = box.indexOf('className="field-hint" data-warning="price_changed"');
    expect(warning).toBeGreaterThan(-1);
    expect(hint).toBeGreaterThan(warning);
    expect(box).toContain("warning.code !== 'price_changed'");
    expect(box).toContain("warning.code === 'price_changed'");
    expect(box).toMatch(/data-warning="price_changed">\s*\{warning.message\}\s*<\/p>/);
  });

  it("applies the last bill's place of supply against the queued state, so a loader's pick is kept", () => {
    expect(source).toContain('setPlaceOfSupplyChoice((cur) => (cur && cur.ledgerId === choice.ledgerId ? cur : choice));');
    expect(source).not.toContain('setPlaceOfSupplyChoice(choice);');
  });

  it('says "Prices include GST" in the Items header only while it is on (and GST is charged)', () => {
    expect(source).toMatch(/\{taxInclusive && chargesGst \? \(\s*<PricesIncludeGstNote/);
  });
});

describe('composer item line, issue 1219', () => {
  const source = readFileSync(fileURLToPath(new URL('../InvoicesPageView.tsx', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

  it('labels the item box "Item N" for screen readers only, with the new placeholder', () => {
    expect(source).toContain('className="sr-only">Item {index + 1}</label>');
    expect(source).toContain('placeholder="Search or add an item"');
    expect(source).not.toMatch(/>Line \{index \+ 1\}</);
  });

  it('orders a line as item, qty, price, serials, + Discount or note, remove, then discount and note', () => {
    const line = source.slice(source.indexOf('className={`line-item composer-line'), source.indexOf('{/* Right under the last line'));
    const order = ['invoice-product-${item.id}', 'invoice-quantity-${item.id}', 'invoice-price-${item.id}', '<SerialChips', '<LineDetailsToggle', '{removeLineButton}', 'item-disc-pct-${item.id}', 'invoice-description-${item.id}'];
    const at = order.map((needle) => line.indexOf(needle, needle === '{removeLineButton}' ? line.indexOf('<LineDetailsToggle') : 0));
    at.forEach((index, i) => expect(index, order[i]).toBeGreaterThan(-1));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('puts the phone remove action between the item field and quantity', () => {
    const item = source.indexOf('className="field composer-line__product"');
    const remove = source.indexOf('className="line-item__remove-phone">{removeLineButton}', item);
    const quantity = source.indexOf('className="field composer-line__qty"', remove);
    expect(item).toBeGreaterThan(-1);
    expect(remove).toBeGreaterThan(item);
    expect(quantity).toBeGreaterThan(remove);
  });

  it('handles Enter on the line, so a line field never submits the bill', () => {
    expect(source).toContain('onKeyDown={(event) => handleLineKeyDown(event, index)}');
    expect(source).toMatch(/function handleLineKeyDown[\s\S]*?event\.preventDefault\(\);[\s\S]*?lineEnterAction\(/);
  });

  it('saves with Ctrl+S through the Create invoice button', () => {
    expect(source).toContain("registerAction('save_invoice'");
  });

  it('drops blank lines from both kinds of save and does not require their item', () => {
    expect(source).toContain('items: linesToSave(items).map(formItemToQuotationLine)');
    expect(source).toContain('const savedLines = linesToSave(items);');
    expect(source).toContain('items: withEditGstRates(savedLines.map((item) => ({');
    expect(source).toContain('required={!droppedOnSave}');
  });

  it('remembers "+ Discount or note" from the tap only', () => {
    const saves = source.match(/updateInvoiceComposerPrefs\(\{ showLineExtras/g) ?? [];
    expect(saves).toHaveLength(1);
    expect(source).toMatch(/function setLineDetailsOpen[\s\S]{0,400}updateInvoiceComposerPrefs\(\{ showLineExtras: open \}\)/);
    expect(source).toContain('setLineDetails(initialLineDetails(prefs.showLineExtras))');
  });
});
