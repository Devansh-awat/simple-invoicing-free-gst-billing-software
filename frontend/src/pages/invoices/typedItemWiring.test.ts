import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { useInvoiceComposerStore } from '../../store/useInvoiceComposerStore';
import { createPressGate } from './afterPointerRelease';

/* #1297. The tests run without a DOM, so the wiring between the item box, the
   page and the add-item sheet is read from the source. */
const source = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
const page = source('./InvoicesPageView.tsx');
const box = source('../../components/ProductCombobox.tsx');

describe('the bill line keeps what was typed in its item box', () => {
  it('hands the typed text to the page and says when the box is left with it', () => {
    expect(page).toContain('onQueryChange={(text) => setTypedName(item.id, text)}');
    expect(page).toContain('onLeaveUnpicked={(text) => runAfterPress(item.id, () => void checkTypedName(item.id, text, true))}');
    expect(box).toMatch(/if \(match\.kind === 'exact'\) handleSelect\(match\.product, 'typed'\);\s*else onLeaveUnpicked\?\.\(query\);/);
  });

  it('opens the list on the matches when a box holding typed text is focused', () => {
    expect(box).toContain('onFocus={handleFocus}');
    expect(box).toMatch(/const filter = filtersOnFocus\(query,/);
    expect(box).toContain('setSearching(filter);');
  });

  it('picks exact matches on Create invoice before the fields are checked', () => {
    const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
    const pick = submit.indexOf('matchTypedItem(item.typedName');
    const check = submit.indexOf('checkValidity()');
    expect(pick).toBeGreaterThan(0);
    expect(pick).toBeLessThan(check);
  });
});

/* Follow-up to #1298: the page must say "picked by the page" at every place it
   auto-picks, or a typed price is overwritten. Each call site is checked on its own. */
describe('auto-picks keep a typed price', () => {
  it('passes byPage when the box is left with an exact name', () => {
    expect(page).toContain('pickLineProduct(itemId, match.product, true);');
  });

  it('passes byPage when Create invoice picks exact names', () => {
    expect(page).toContain("if (match.kind === 'exact') pickLineProduct(item.id, match.product, true);");
  });

  it('passes byPage when the box picked the item by its typed text, not from the list', () => {
    expect(page).toContain("onChange={(_productId, newProduct, how) => pickLineProduct(item.id, newProduct, how === 'typed')}");
  });

  it('applies byPage through linePickedWith', () => {
    expect(page).toContain('? linePickedWith(item, product, byPage)');
  });

  it('keeps the typed cost on a purchase after Add', () => {
    expect(page).toContain('unit_price: priceAfterAdd(item.unit_price, product.price, isSaleLike, Boolean(item.productId))');
  });
});

describe('"Add … as a new item"', () => {
  it('opens the sheet with the line\'s price from the first-item button', () => {
    expect(page).toContain(
      '<FirstItemButton id={`invoice-product-${item.id}`} primary={createInvoiceQuiet} onClick={() => openProductCreateFromLine(\'\', item.id, sheetPriceFromLine(item, isSaleLike))} />',
    );
  });

  it('opens the sheet with the line\'s name and price, marked as the line\'s button', () => {
    expect(page).toContain("onAdd={() => openProductCreateFromLine(item.typedName?.trim() ?? '', item.id, sheetPriceFromLine(item, isSaleLike), true)}");
    useInvoiceComposerStore.getState().openProductCreateFromLine('Tata Salt 1kg', 2, ' 28 ', true);
    const state = useInvoiceComposerStore.getState();
    expect([state.productCreateName, state.productCreatePrice, state.productCreateLineId, state.productCreateFromFix])
      .toEqual(['Tata Salt 1kg', '28', 2, true]);
    useInvoiceComposerStore.getState().openProductCreateModal();
    expect(useInvoiceComposerStore.getState().productCreatePrice).toBe('');
    expect(useInvoiceComposerStore.getState().productCreateFromFix).toBe(false);
    useInvoiceComposerStore.getState().closeProductCreateModal();
  });

  it('moves on to the next unsaved line after Save, only when opened from the button', () => {
    expect(page).toContain('if (productCreateFromFix) focusNextUnsavedLine(itemId, rechecked.lines, rechecked.checks);');
    expect(page).toContain("document.getElementById(`invoice-product-${nextId}-fix`)");
    expect(page).toContain("scrollIntoView({ block: 'center'");
  });
});

/* #1374: typing over a picked item drops the pick, on every form that shares the box. */
describe('typing over a picked item drops the pick', () => {
  const modal = source('../../components/CreateInvoiceModal.tsx');
  const challan = source('../DeliveryChallanFormPage.tsx');

  it('the box tells the page on the key that makes the text differ, before the text is stored', () => {
    expect(box).toContain('onUnpick?: (previous: Product | null) => void;');
    expect(box).toMatch(/if \(onUnpick && typingDropsPick\(value, val, selectedProduct\)\) \{\s*unpickedRef\.current = \{ id: value, product: selectedProduct \?\? null \};\s*onUnpick\(selectedProduct \?\? null\);/);
  });

  it('Escape puts the picked item back, as typed so a typed price stays', () => {
    expect(box).toMatch(/if \(dropped && !value\) \{\s*if \(dropped\.product\) handleSelect\(dropped\.product, 'typed'\);\s*else restoreUnknownPick\(dropped\.id\);/);
  });

  it('leaving the box with the old name typed back keeps the pick; the memory goes when the box is left', () => {
    expect(box).toContain("if (previous?.product && !isTypedOver(query, previous.product)) { handleSelect(previous.product, 'typed'); return; }");
    expect(box).toContain('unpickedRef.current = null;');
  });

  it('the cleared pick does not wipe the typed text', () => {
    expect(box).toContain("if (next === '' && unpickedRef.current) return;");
  });

  it('the composer clears the item, the old catalogue price and the serials, keeping them aside', () => {
    expect(page).toContain('onUnpick={(previous) => unpickLine(item.id, previous)}');
    expect(page).toContain('function unpickLine(itemId: number, previous: Product | null) {');
    expect(page).toContain('{ ...lineUnpicked(item, previous?.price), autoFilled: false }');
  });

  it('the Create invoice window and the delivery challan clear the item and the old price, also for an unknown item', () => {
    expect(modal).toContain('onUnpick={(previous) => unpickItem(item.id, previous)}');
    expect(modal).toContain('setItems((c) => c.map((i) => (i.id === id ? lineUnpicked(i, previous?.price) : i)));');
    expect(challan).toContain('onUnpick={(previous) => updateLine(line.id, {');
    expect(challan).toContain('unitPrice: priceAfterUnpick(line.unitPrice, previous?.price),');
  });

  it('the other users of the box keep today\'s behaviour (no onUnpick)', () => {
    for (const file of ['../../components/BOMConfigModal.tsx', 'components/StockUpdateModal.tsx', 'components/SerialPickerModal.tsx', '../marketplace/components/ListingFormModal.tsx', '../analytics/AnalyticsFilters.tsx']) {
      expect(source(file)).not.toContain('onUnpick');
    }
  });
});

/* #1373: the hint waits for the press on a control below the box to end. */
describe('the "isn\'t saved" hint waits for a press to end', () => {
  it('the page holds the check while the box is left by a press, and checks the line again before it shows', () => {
    expect(page).toContain("import { runAfterPress, pressInProgress } from './afterPointerRelease';");
    expect(page).toContain('if (afterPress && !stillTyped()) return;');
  });

  it('a server answer that arrives during a press shows after it', () => {
    expect(page).toContain('if (pressInProgress()) {');
    expect(page).toContain('runAfterPress(itemId, () => { if (stillTyped()) applyTypedMatch(itemId, name, answered); });');
  });

  it('Create invoice checks the typed names at once, not after a press', () => {
    const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
    expect(submit).toContain('void checkTypedName(item.id, item.typedName ?? \'\')');
  });
});

/* #1373 point 10: the customer box follows the same rule as the item lines. */
describe('the customer box waits for a press to end too', () => {
  const customerCheck = page.slice(page.indexOf('async function checkTypedCustomer'), page.indexOf('const customerIssue = customerProblem('));

  it('the box hands its left-with-text check to the page gate, keyed so it never replaces an item line\'s', () => {
    expect(page).toContain("onLeaveUnpicked={(text) => runAfterPress('customer', () => void checkTypedCustomer(text, true))}");
    expect(page).not.toContain('onLeaveUnpicked={(text) => void checkTypedCustomer(text)}');
  });

  it('checks the text again once the press has ended, and says nothing for a changed or picked one', () => {
    expect(customerCheck).toContain('if (afterPress && !stillTyped()) return;');
    expect(customerCheck).toContain("customerTextRef.current.trim() === name && !useInvoiceComposerStore.getState().selectedLedgerId");
  });

  it('a server answer that arrives during a press shows after it, and only if the text is still the same', () => {
    expect(customerCheck).toContain('if (pressInProgress()) {');
    expect(customerCheck).toContain("runAfterPress('customer', () => { if (stillTyped()) applyLedgerAnswer(name, found); });");
  });

  it('Create invoice and Ctrl+S check the typed customer at once, not after a press', () => {
    const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
    expect(submit).toContain('void checkTypedCustomer(customerText);');
    expect(submit).not.toContain('checkTypedCustomer(customerText, true)');
  });

  it('the gate holds a customer check during a press, runs it at once for a keyboard move, and keeps item lines apart', () => {
    const target = new EventTarget();
    const queue: Array<() => void> = [];
    const gate = createPressGate(target, (fn) => queue.push(fn));
    const ran: string[] = [];
    gate.run('customer', () => ran.push('tab'));
    expect(ran).toEqual(['tab']);
    target.dispatchEvent(new Event('mousedown'));
    gate.run('customer', () => ran.push('customer'));
    gate.run(7, () => ran.push('item 7'));
    expect(ran).toEqual(['tab']);
    target.dispatchEvent(new Event('mouseup'));
    expect(ran).toEqual(['tab']);
    queue.splice(0).forEach((fn) => fn());
    expect(ran).toEqual(['tab', 'customer', 'item 7']);
    gate.dispose();
  });
});

/* #1386 review, must 1: an exact name is picked on blur too, and that pick moved the button under the press. */
describe('the composer holds the customer box\'s own pick until the press ends', () => {
  const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));

  it('passes deferLeave to the Customer box through the page gate, with the customer key', () => {
    expect(page).toContain("deferLeave={(fn) => runAfterPress('customer', fn)}");
  });

  it('Create invoice picks an exact typed name itself and saves again, so one click saves', () => {
    const branch = submit.slice(submit.indexOf("if (!selectedLedgerId && customerText.trim() !== '')"), submit.indexOf('checkValidity()'));
    expect(branch).toContain('pickCustomer(customerMatch.ledger);');
    expect(branch).toContain('composerFormRef.current?.requestSubmit()');
  });

  it('a held pick that runs after the click does nothing once Create invoice picked the name', () => {
    const target = new EventTarget();
    const queue: Array<() => void> = [];
    const gate = createPressGate(target, (fn) => queue.push(fn));
    let picked = '';
    const atBlur = { query: 'acme', value: '' };
    const now = { query: 'acme', value: '' };
    target.dispatchEvent(new Event('mousedown'));
    gate.run('customer', () => { if (now.query === atBlur.query && now.value === atBlur.value) picked = 'held pick'; });
    target.dispatchEvent(new Event('mouseup'));
    /* The click: Create invoice picks the customer. */
    now.value = '7'; now.query = 'Acme';
    queue.splice(0).forEach((fn) => fn());
    expect(picked).toBe('');
    gate.dispose();
  });

  it('Tab (no press) runs the held pick at once', () => {
    const gate = createPressGate(new EventTarget(), () => undefined);
    let ran = false;
    gate.run('customer', () => { ran = true; });
    expect(ran).toBe(true);
    gate.dispose();
  });
});

/* #1386 review (Naina), must 2: more than 500 customers, an exact name past the first page, one click on Create invoice. */
describe('Create invoice asks the server for a typed name the page may not hold', () => {
  const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
  const branch = submit.slice(submit.indexOf("if (!selectedLedgerId && customerText.trim() !== '')"), submit.indexOf('checkValidity()'));

  it('looks the name up before refusing, then picks it and saves again', () => {
    expect(branch).toContain('needsServerLookup(customerMatch, ledgersPartial)');
    expect(branch).toContain('await lookUpLedgerName(typedName)');
    expect(branch.indexOf('await lookUpLedgerName(typedName)')).toBeLessThan(branch.indexOf('pickCustomer(customerMatch.ledger);'));
  });

  it('saves nothing if the text changed or another customer was picked while it asked', () => {
    expect(branch).toContain("if (!pickedThis && (pickedNow || customerTextRef.current.trim() !== typedName)) return;");
  });

  it('reads the form before any await, since React clears currentTarget after the event', () => {
    expect(submit.indexOf('const form = event.currentTarget;')).toBeLessThan(submit.indexOf('= await '));
    expect(submit).toContain('const fieldsValid = form.checkValidity();');
    expect(submit).not.toContain('event.currentTarget.checkValidity()');
  });
});

/* Vikram's review of #1376. */
describe('a pick the page\'s products don\'t have (must 1)', () => {
  it('the box remembers what it picked and uses it when the page\'s products lack it', () => {
    expect(box).toContain('const [picked, setPicked] = useState<Product | null>(null);');
    expect(box).toContain('const selectedProduct = knownPick(products, value, picked);');
    expect(box).toMatch(/function handleSelect\(product: Product, how: 'list' \| 'typed' = 'list'\) \{\s*unpickedRef\.current = null;\s*setPicked\(product\);/);
  });

  it('Escape on an unknown saved item fetches it and puts it back only if nothing happened since', () => {
    expect(box).toContain('void api.get<Product>(`/products/${productId}`)');
    expect(box).toContain('if (latestRequest.current !== requestId || unpickedRef.current?.id !== productId) return;');
  });

  it('all three forms take an unknown previous item', () => {
    const modal = source('../../components/CreateInvoiceModal.tsx');
    const challan = source('../DeliveryChallanFormPage.tsx');
    expect(page).toContain('previous?.price');
    expect(modal).toContain('function unpickItem(id: number, previous: Product | null) {');
    expect(challan).toContain('previous?.price');
  });
});

describe('the challan and the Create invoice window keep a typed price when the box picks (must 2)', () => {
  it('the delivery challan uses autoPickedPrice when the pick is typed', () => {
    const challan = source('../DeliveryChallanFormPage.tsx');
    expect(challan).toContain('onChange={(productId, picked, how) => updateLine(line.id, {');
    expect(challan).toContain("unitPrice: how === 'typed' ? autoPickedPrice(line.unitPrice, picked.price) : String(picked.price),");
  });

  it('the Create invoice window uses autoPickedPrice when the pick is typed', () => {
    const modal = source('../../components/CreateInvoiceModal.tsx');
    expect(modal).toContain('onChange={(_productId, newProduct, how) => pickItem(item.id, newProduct, how)}');
    expect(modal).toContain("unit_price: how === 'typed' ? autoPickedPrice(i.unit_price, product.price) : String(product.price),");
  });
});

describe('serials come back with the same item (must 4)', () => {
  it('the composer puts items on a line through linePickedWith, which gives them back', () => {
    expect(page).toContain('? linePickedWith(item, product, byPage)');
  });

  it('a new item from the add sheet forgets the dropped item', () => {
    expect(page).toContain("typedName: '', autoFilled: false, droppedPick: undefined, savedGstRate");
  });

  it('the Create invoice window clears serials on a pick, except the dropped item\'s own', () => {
    const modal = source('../../components/CreateInvoiceModal.tsx');
    expect(modal).toMatch(/serials: \[\],\s*\.\.\.pickReturned\(i, String\(product\.id\)\),/);
  });
});

/* #1350 should-fix 2 and 3: the Customer box text and the composer load. */
describe('customer typed text and the composer load', () => {
  it('clears the typed text and its ref when the picked customer changes from outside', () => {
    expect(page).toMatch(/useEffect\(\(\) => \{\s*if \(customerUnpickRef\.current\) \{ customerUnpickRef\.current = false; return; \}\s*customerTextRef\.current = '';\s*setCustomerText\(''\);\s*\}, \[selectedLedgerId\]\);/);
  });

  it('keeps the picked ledger when the composer load replaces the list', () => {
    expect(page).toContain('keepPickedLedger(loadedLedgers, current, useInvoiceComposerStore.getState().selectedLedgerId)');
    expect(page).not.toContain('setLedgers(composerQuery.data.ledgers)');
  });

  it('asks the server whenever the list is partial and the page has no exact match', () => {
    expect(page).toContain('needsServerLookup(match, ledgersPartial)');
  });
});

/* #1393: text typed over a picked customer drops the pick as it is typed, so the save
   checks the text that is shown. This replaces #1350's note taken at the press. */
describe('Create invoice with text typed over a picked customer', () => {
  const submit = page.slice(page.indexOf('async function handleSubmitInvoice'));
  const challan = source('../DeliveryChallanFormPage.tsx');
  const creditNotes = source('../CreditNotesPage.tsx');
  const ledgerBox = source('../../components/LedgerCombobox.tsx');

  it('the composer, the challan and the credit / debit note pages pass onUnpick (test 2)', () => {
    expect(page).toContain('onUnpick={unpickCustomer}');
    expect(challan).toContain("onUnpick={() => patch({ ledgerId: '' })}");
    expect(creditNotes).toContain('onUnpick={unpickLedger}');
  });

  it('the box drops the pick on the key that makes the text differ, and Escape puts it back (test 2)', () => {
    const change = ledgerBox.slice(ledgerBox.indexOf('function handleInputChange'), ledgerBox.indexOf('function searchServer'));
    expect(change).toContain('if (onUnpick && value && (!known || isTypedOverLedger(val, known))) {');
    expect(change.indexOf('onUnpick(known ?? null);')).toBeLessThan(change.indexOf('onTextChange?.(val);'));
    const undo = ledgerBox.slice(ledgerBox.indexOf('function undoUnpick'), ledgerBox.indexOf('function handleKeyDown'));
    expect(undo).toContain('if (dropped.ledger) { handleSelect(dropped.ledger); return; }');
    expect(undo).toContain('onChange(dropped.id);');
    expect(ledgerBox).toMatch(/function handleSelect\(ledger: Ledger\) \{[^}]*onChange\(String\(ledger\.id\), ledger\);/);
    expect(ledgerBox).toContain("if (e.key === 'Escape' && unpickedRef.current && !value) {");
    /* The credit note page closes its form on any Escape: this one is the box's. */
    const esc = ledgerBox.slice(ledgerBox.indexOf("if (e.key === 'Escape' && unpickedRef.current && !value) {"));
    expect(esc.indexOf('e.stopPropagation();')).toBeLessThan(esc.indexOf('undoUnpick(unpickedRef.current);'));
  });

  it('Escape works only until the box is left', () => {
    const blur = ledgerBox.slice(ledgerBox.indexOf('function handleBlur()'), ledgerBox.indexOf('function handleFocus()'));
    expect(blur.indexOf('unpickedRef.current = null;')).toBeLessThan(blur.indexOf('blurAction('));
  });

  it('the unpick keeps the typed text: the id change does not wipe it (test 6)', () => {
    const unpick = page.slice(page.indexOf('function unpickCustomer()'), page.indexOf('function changeCustomerText'));
    expect(unpick).toContain('customerUnpickRef.current = true;');
    expect(unpick).toContain("setSelectedLedgerId('');");
  });

  it('an emptied, unpicked box sends no request: the fields are checked and the save stops first (test 4)', () => {
    expect(ledgerBox).toContain("inputRef.current?.setCustomValidity(required && !value ? requiredMessage : '');");
    const stop = submit.indexOf('if (!fieldsValid || missingSerials.length > 0 || repeatUntilError || billTotalTooLarge) {');
    expect(stop).toBeGreaterThan(0);
    for (const call of ['api.post<Invoice>', 'api.put<Invoice>', 'api.post<Payment>']) {
      expect(submit.indexOf(call)).toBeGreaterThan(stop);
    }
  });

  it('the old note taken at the press is gone, so there is one path only', () => {
    expect(page).not.toContain('noteCustomerTextAtPress');
    expect(page).not.toContain('customerTextAtPressRef');
    expect(page).not.toContain('typedOverPicked');
  });

  it('still asks the server for a typed name when the page may be partial', () => {
    const branch = submit.slice(0, submit.indexOf('checkValidity()'));
    expect(branch).toContain('needsServerLookup(customerMatch, ledgersPartial)');
  });

  it('the bar says the lookup failed when the field does (test 5)', () => {
    expect(page).toContain("? { kind: 'customer-lookup-failed', name: customerIssue.name }");
  });

  it('the credit note keeps its chosen invoices when Escape or the same name brings the customer back', () => {
    const change = creditNotes.slice(creditNotes.indexOf('function handleLedgerChange'), creditNotes.indexOf('function handleToggleInvoice'));
    expect(change).toContain("const back = nextLedgerId !== '' && nextLedgerId === unpickedLedgerRef.current;");
    expect(change.indexOf('if (back) return;')).toBeLessThan(change.indexOf('setSelectedInvoiceIds([]);'));
  });
});

/* #1372: GST is read-only and appears only after an item is selected. */
describe('GST rate on a bill line', () => {
  it('shows GST only when a catalogue item is selected, and never on a bill of supply', () => {
    expect(page).toMatch(
      /\{selectedProduct && chargesGst \? \(\s*<span className="line-item__gst">\{lineGstLabel\(gstRate\)\}<\/span>\s*\) : null\}/,
    );
  });

  it('uses the shared GST label formatter', () => {
    expect(page).toContain('lineGstLabel(gstRate)');
  });

  it('renders GST as plain text, not as an interactive control', () => {
    const gstStart = page.indexOf('<span className="line-item__gst">');
    expect(gstStart).toBeGreaterThan(-1);

    const gstEnd = page.indexOf('</span>', gstStart);
    expect(gstEnd).toBeGreaterThan(gstStart);

    const gstMarkup = page.slice(gstStart, gstEnd + '</span>'.length);

    expect(gstMarkup).toContain('lineGstLabel(gstRate)');
    expect(gstMarkup).not.toMatch(/<(button|input|a)\b/);
    expect(gstMarkup).not.toContain('tabIndex');
    expect(gstMarkup).not.toContain('onClick');
  });

  it('keeps the Amount markup and currency calculation intact', () => {
    expect(page).toContain(
      '<span className="line-item__label">Amount</span> <strong>{formatCurrency(lineTotal, activeCurrencyCode)}</strong>',
    );
  });
});
/* #1390: every place the composer prices a line goes through lineGstRateFor, so
   a bill edited at its billed rate shows, caps and totals the same rate. */
describe('the composer prices each line with lineGstRateFor', () => {
  it('in the totals lines', () => {
    expect(page).toMatch(/const totalLines = items\.flatMap[\s\S]*?gstRate: lineGstRateFor\(item, product\),/);
  });

  it('in the line amount and GST column', () => {
    expect(page).toContain('const gstRate = lineGstRateFor(item, selectedProduct);');
  });

  it('in the flat-discount cap (lineAmountBeforeGst)', () => {
    const fn = page.slice(page.indexOf('function lineAmountBeforeGst'));
    expect(fn.slice(0, fn.indexOf('\n  }\n'))).toContain('gstRate: lineGstRateFor(item, product),');
  });

  it('in the "Price already includes GST" example', () => {
    expect(page).toContain('gstRate: firstItem ? lineGstRateFor(firstItem, firstProduct) : 0,');
  });
});

describe('an item put on a line never keeps the old line\'s billed rate', () => {
  it('"Add as a new item" clears it with savedRateAfterPick', () => {
    expect(page).toMatch(/droppedPick: undefined, savedGstRate: savedRateAfterPick\(item, product\.id\) \}/);
  });

  it('picking, and re-checking other lines, go through linePickedWith, which clears it', () => {
    expect(source('./typedItem.ts')).toContain('savedGstRate: savedRateAfterPick(line, product.id),');
    expect(page).toContain('? linePickedWith(item, product, byPage)');
  });
});

/* #1505: Edit on a quotation or proforma keeps each line's quoted rate. */
describe('the quotation edit keeps the quoted rate', () => {
  it('shows the note without a button on a quotation, and sends no rate on Update quotation', () => {
    expect(page).toContain('onUseCurrent={isQuote ? undefined : () => applyCurrentRate(item.id)}');
    expect(page).toContain('items: linesToSave(items).map(formItemToQuotationLine),');
    expect(page).not.toMatch(/formItemToQuotationLine[^\n]*gst_rate/);
  });
});

/* #1518 review: serial-tracked lines have no quantity field error, so hasLineAmountMax
   must ignore tracked lines and let billTotalTooLarge surface the bill-total message. */
describe('bill-total limit check excludes serial-tracked lines', () => {
  it('counts only non-tracked lines in hasLineAmountMax', () => {
    expect(page).toContain('const hasLineAmountMax = items.some((item) => !isTrackedLine(item) && lineAmountMaxProblem(item) !== null);');
  });
});

/* A pick from the server's search may be missing from the composer's products.
   The totals only count lines whose product the composer knows, so every pick is
   adopted, or the bill reads ₹0.00 and asks "Save a bill of ₹0.00?". */
describe('a picked item counts in the totals', () => {
  it('adopts the product picked on a line', () => {
    const pick = page.slice(page.indexOf('function pickLineProduct'));
    const body = pick.slice(0, pick.indexOf('\n  }\n'));
    expect(body).toContain('adoptProduct(product);');
  });

  it('works the totals out only from products the composer knows', () => {
    expect(page).toMatch(/const totalLines = items\.flatMap[\s\S]{0,200}if \(!product\) return \[\];/);
  });
});
