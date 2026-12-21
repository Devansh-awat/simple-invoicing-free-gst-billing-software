import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isTextFieldElement, nextFocusIndex, pickInitialTarget, shouldInterceptTab } from './useDialogFocus';

describe('isTextFieldElement', () => {
  it('identifies textarea and select as text fields', () => {
    expect(isTextFieldElement({ tagName: 'textarea' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'select' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'SELECT' })).toBe(true);
  });

  it('identifies standard text inputs as text fields', () => {
    expect(isTextFieldElement({ tagName: 'input', type: 'text' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'input', type: 'email' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'input', type: 'number' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isTextFieldElement({ tagName: 'input' })).toBe(true);
  });

  it('identifies button-like and non-text inputs as NOT text fields', () => {
    const nonTextTypes = [
      'checkbox',
      'radio',
      'button',
      'submit',
      'reset',
      'file',
      'image',
      'range',
      'color',
    ];

    for (const type of nonTextTypes) {
      expect(isTextFieldElement({ tagName: 'input', type })).toBe(false);
    }
  });

  it('returns false for buttons or generic elements', () => {
    expect(isTextFieldElement({ tagName: 'button' })).toBe(false);
    expect(isTextFieldElement({ tagName: 'div' })).toBe(false);
  });
});

describe('pickInitialTarget', () => {
  type MockElement = { name: string; isText?: boolean };

  const isTextField = (elem: MockElement) => Boolean(elem.isText);

  it('selects initialTarget on desktop when provided', () => {
    const cancelBtn: MockElement = { name: 'cancel', isText: false };
    const amountInput: MockElement = { name: 'amount', isText: true };
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      initialTarget: cancelBtn,
      firstField: amountInput,
      panel,
      isCoarsePointer: false,
      isTextField,
    });

    expect(target).toBe(cancelBtn);
  });

  it('falls back to firstField when initialTarget is not provided', () => {
    const amountInput: MockElement = { name: 'amount', isText: true };
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      firstField: amountInput,
      panel,
      isCoarsePointer: false,
      isTextField,
    });

    expect(target).toBe(amountInput);
  });

  it('falls back to panel when neither initialTarget nor firstField are available', () => {
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      panel,
      isCoarsePointer: false,
      isTextField,
    });

    expect(target).toBe(panel);
  });

  it('returns null when no elements are provided', () => {
    const target = pickInitialTarget<MockElement>({
      isCoarsePointer: false,
      isTextField,
    });

    expect(target).toBeNull();
  });

  it('selects panel on coarse pointer if chosen initialTarget is a text field', () => {
    const amountInput: MockElement = { name: 'amount', isText: true };
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      initialTarget: amountInput,
      panel,
      isCoarsePointer: true,
      isTextField,
    });

    expect(target).toBe(panel);
  });

  it('keeps non-text initialTarget (e.g. Cancel button) even on coarse pointer', () => {
    const cancelBtn: MockElement = { name: 'cancel', isText: false };
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      initialTarget: cancelBtn,
      panel,
      isCoarsePointer: true,
      isTextField,
    });

    expect(target).toBe(cancelBtn);
  });

  it('selects panel on coarse pointer if chosen firstField is a text field', () => {
    const notesInput: MockElement = { name: 'notes', isText: true };
    const panel: MockElement = { name: 'panel' };

    const target = pickInitialTarget({
      firstField: notesInput,
      panel,
      isCoarsePointer: true,
      isTextField,
    });

    expect(target).toBe(panel);
  });
});

describe('nextFocusIndex', () => {
  it('returns -1 when totalCount is 0', () => {
    expect(nextFocusIndex(0, 0, false)).toBe(-1);
    expect(nextFocusIndex(0, 0, true)).toBe(-1);
  });

  it('advances forward on Tab within bounds', () => {
    expect(nextFocusIndex(0, 3, false)).toBe(1);
    expect(nextFocusIndex(1, 3, false)).toBe(2);
  });

  it('wraps from last to first on Tab', () => {
    expect(nextFocusIndex(2, 3, false)).toBe(0);
  });

  it('jumps to first if focus was outside or negative on Tab', () => {
    expect(nextFocusIndex(-1, 3, false)).toBe(0);
    expect(nextFocusIndex(5, 3, false)).toBe(0);
  });

  it('moves backward on Shift+Tab within bounds', () => {
    expect(nextFocusIndex(2, 3, true)).toBe(1);
    expect(nextFocusIndex(1, 3, true)).toBe(0);
  });

  it('wraps from first to last on Shift+Tab', () => {
    expect(nextFocusIndex(0, 3, true)).toBe(2);
  });

  it('jumps to last if focus was outside or negative on Shift+Tab', () => {
    expect(nextFocusIndex(-1, 3, true)).toBe(2);
    expect(nextFocusIndex(5, 3, true)).toBe(2);
  });
});

describe('shouldInterceptTab', () => {
  it('does not intercept if there are no focusable elements', () => {
    expect(shouldInterceptTab(0, 0, false)).toBe(false);
  });

  it('intercepts on the last element when tabbing forward', () => {
    expect(shouldInterceptTab(2, 3, false)).toBe(true);
    expect(shouldInterceptTab(1, 3, false)).toBe(false);
    expect(shouldInterceptTab(0, 3, false)).toBe(false);
  });

  it('intercepts on the first element when tabbing backward (Shift+Tab)', () => {
    expect(shouldInterceptTab(0, 3, true)).toBe(true);
    expect(shouldInterceptTab(1, 3, true)).toBe(false);
    expect(shouldInterceptTab(2, 3, true)).toBe(false);
  });

  it('intercepts when current focus is outside the focusable list', () => {
    expect(shouldInterceptTab(-1, 3, false)).toBe(true);
    expect(shouldInterceptTab(-1, 3, true)).toBe(true);
    expect(shouldInterceptTab(5, 3, false)).toBe(true);
  });
});

describe('dialogs on the bill and payment paths use the hook (issue 1198)', () => {
  const dialogs = [
    '../components/ShareModal.tsx',
    '../components/SendEmailModal.tsx',
    '../pages/invoices/components/LedgerQuickCreateModal.tsx',
    '../pages/invoices/components/ProductQuickCreateModal.tsx',
  ];

  for (const file of dialogs) {
    it(`${file.split('/').pop()} gives its panel to useDialogFocus`, () => {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).toContain('useDialogFocus(panelRef');
      expect(source).toContain('ref={panelRef} tabIndex={-1}');
    });
  }

  it('the two always-mounted dialogs only trap focus while open', () => {
    const ledger = readFileSync(new URL(dialogs[2], import.meta.url), 'utf8');
    const product = readFileSync(new URL(dialogs[3], import.meta.url), 'utf8');
    expect(ledger).toContain('initialFocus: nameInput, active: showLedgerCreateModal');
    expect(product).toContain('active: showProductCreateModal');
  });
});

describe('catalogue dialogs keep keyboard focus inside (issue 1198)', () => {
  const catalogue = (file: string) =>
    readFileSync(new URL(`../pages/catalogue/${file}`, import.meta.url), 'utf8');

  const dialogs = [
    'ProductFormModal.tsx',
    'StockAdjustModal.tsx',
    'BulkUpdateModal.tsx',
    'ImportModal.tsx',
    'SerialHistoryDrawer.tsx',
  ];

  for (const file of dialogs) {
    it(`${file} gives its panel to useDialogFocus`, () => {
      const source = catalogue(file);
      expect(source).toContain('useDialogFocus(panelRef');
      expect(source).toContain('ref={panelRef}');
      expect(source).toContain('tabIndex={-1}');
      expect(source).toContain("outline: 'none'");
    });
  }

  it('ProductFormModal starts on the stock checkbox only when asked and enabled, otherwise the first field', () => {
    const source = catalogue('ProductFormModal.tsx');
    expect(source).toContain(
      "initialFocus === 'stock' && !form.track_serials ? stockCheckRef : firstFieldRef",
    );
    expect(source).not.toContain('firstFieldRef.current?.focus()');
  });

  it('StockAdjustModal leaves the first field to the hook so touch screens do not open the keyboard', () => {
    expect(catalogue('StockAdjustModal.tsx')).not.toContain('autoFocus');
  });

  it('ImportModal starts on the file picker through the hook', () => {
    const source = catalogue('ImportModal.tsx');
    expect(source).toContain('useDialogFocus(panelRef, { initialFocus: fileInputRef })');
    expect(source).not.toContain('fileInputRef.current?.focus()');
  });
});
