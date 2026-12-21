import { describe, expect, it, vi } from 'vitest';
import {
  allowsTaxVariables,
  blankTemplate,
  cleanDefaults,
  customFieldsFrom,
  exportFileName,
  insertAt,
  paletteGroups,
  parseImportFile,
  pressProblem,
  previewFit,
  problemText,
  revealProblem,
  selectableTypes,
  snippetFor,
  starterFor,
  templateProblem,
  toggle,
} from './editor';
import type { TemplateDocumentType, TemplateVariable } from './types';

const v = (path: string, group: string, extra: Partial<TemplateVariable> = {}): TemplateVariable => ({
  path,
  group,
  group_label: group.toUpperCase(),
  description: `${path} description`,
  example: 'x',
  tax: false,
  kind: 'value',
  ...extra,
});

const VARS = [
  v('company.name', 'company'),
  v('company.gstin', 'company'),
  v('items', 'items', { kind: 'list' }),
  v('item.cgst', 'items', { tax: true, kind: 'item' }),
  v('totals.total_tax', 'totals', { tax: true }),
  v('totals.grand_total', 'totals'),
  v('document.reverse_charge', 'document', { tax: true, kind: 'flag' }),
];

const META = { tax_document_types: ['tax_invoice', 'quotation', 'proforma', 'credit_note'] as const, composition: false };

describe('which variables a template may use', () => {
  it('allows tax only when every type can carry tax and the company is regular', () => {
    expect(allowsTaxVariables(['tax_invoice'], { ...META, tax_document_types: [...META.tax_document_types] })).toBe(true);
    expect(allowsTaxVariables(['tax_invoice', 'bill_of_supply'], { ...META, tax_document_types: [...META.tax_document_types] })).toBe(false);
    expect(allowsTaxVariables(['delivery_challan'], { ...META, tax_document_types: [...META.tax_document_types] })).toBe(false);
    expect(allowsTaxVariables(['tax_invoice'], { tax_document_types: [...META.tax_document_types], composition: true })).toBe(false);
    expect(allowsTaxVariables([], { ...META, tax_document_types: [...META.tax_document_types] })).toBe(false);
  });

  it('hides tax variables from the palette of a no-tax template, keeping group order', () => {
    const noTax = paletteGroups(VARS, { allowTax: false });
    expect(noTax.map((g) => g.key)).toEqual(['company', 'items', 'totals']);
    expect(noTax.flatMap((g) => g.variables.map((x) => x.path))).not.toContain('item.cgst');
    const withTax = paletteGroups(VARS, { allowTax: true });
    expect(withTax.flatMap((g) => g.variables.map((x) => x.path))).toContain('totals.total_tax');
  });

  it('filters by path or description', () => {
    expect(paletteGroups(VARS, { allowTax: true, filter: 'GSTIN' }).flatMap((g) => g.variables).map((x) => x.path)).toEqual([
      'company.gstin',
    ]);
  });

  it('never offers a tax invoice to a composition company', () => {
    expect(selectableTypes(true)).not.toContain('tax_invoice');
    expect(selectableTypes(false)).toContain('tax_invoice');
  });
});

describe('editing', () => {
  it('inserts the right snippet for values, loops and flags', () => {
    expect(snippetFor(v('company.name', 'company'))).toBe('{{ company.name }}');
    expect(snippetFor(v('items', 'items', { kind: 'list' }))).toMatch(/^\{% for item in items %\}/);
    // Only fields the server's registry knows (item.sl_no, item.name, item.total), or saving would be refused.
    expect(snippetFor(v('items', 'items', { kind: 'loop' }))).toContain('{{ item.sl_no }}');
    expect(snippetFor(v('items', 'items', { kind: 'loop' }))).toContain('{{ item.total }}');
    expect(snippetFor(v('document.reverse_charge', 'document', { kind: 'flag' }))).toBe('{% if document.reverse_charge %}…{% endif %}');
    expect(snippetFor(v('custom.<name>', 'custom'))).toBe('{{ custom.your_field }}');
  });

  it('replaces the selection and moves the caret', () => {
    expect(insertAt('<p>OLD</p>', 3, 6, '{{ x }}')).toEqual({ value: '<p>{{ x }}</p>', caret: 10 });
    expect(insertAt('ab', 99, 99, 'c')).toEqual({ value: 'abc', caret: 3 });
  });

  it('drops defaults for types the template is no longer for', () => {
    expect(cleanDefaults(['quotation'], ['tax_invoice', 'quotation'])).toEqual(['quotation']);
    expect(toggle(['a'], 'a', true)).toEqual(['a']);
    expect(toggle(['a', 'b'], 'a', false)).toEqual(['b']);
  });

  it('validates custom field names like the server', () => {
    expect(customFieldsFrom([{ key: 'fssai', value: '123' }, { key: '', value: '' }])).toEqual({ fields: { fssai: '123' }, error: null });
    expect(customFieldsFrom([{ key: 'Bad Key', value: '1' }]).error).toMatch(/Bad Key/);
    expect(customFieldsFrom([{ key: 'a', value: '1' }, { key: 'a', value: '2' }]).error).toMatch(/twice/);
  });

  it('reads the server error naming the unknown variable', () => {
    const problem = templateProblem({ message: "Unknown variable 'company.nmae'.", variable: 'company.nmae', line: 3 });
    expect(problem?.variable).toBe('company.nmae');
    expect(problemText(problem!)).toBe("Unknown variable 'company.nmae'. (line 3)");
    expect(templateProblem('plain string')).toBeNull();
    expect(templateProblem([{ msg: 'x' }])).toBeNull();
  });
});

describe('sharing', () => {
  it('names export files safely', () => {
    expect(exportFileName('Asha Stores — A5 letterhead!')).toBe('asha-stores-a5-letterhead.template.json');
    expect(exportFileName('***')).toBe('template.template.json');
  });

  it('imports our JSON export', () => {
    const text = JSON.stringify({ format: 'simple-invoicing-template', version: 1, name: 'X', document_types: ['quotation'], html: '<p/>' });
    const result = parseImportFile('x.template.json', text);
    expect('file' in result && result.file.name).toBe('X');
  });

  it('refuses JSON that is not a template', () => {
    expect(parseImportFile('a.json', '{"hello": 1}')).toEqual({ error: 'This JSON is not a Simple Invoicing template export.' });
    expect(parseImportFile('a.json', '{oops')).toEqual({ error: 'The file is not valid JSON.' });
    expect(parseImportFile('a.html', '   ')).toEqual({ error: 'The file is empty.' });
  });

  it('imports a bare HTML file, lifting its <style> into the CSS', () => {
    const result = parseImportFile('shop.html', '<style>h1{color:red}</style><h1>{{ company.name }}</h1>');
    expect('file' in result && result.file).toMatchObject({ name: 'shop', html: '<h1>{{ company.name }}</h1>', css: 'h1{color:red}' });
  });
});


describe('problemFromBody', () => {
  it('reads the problem from an object or a JSON string (the text preview)', async () => {
    const { problemFromBody } = await import('./editor');
    const detail = { message: "Unknown variable 'company.nmae'.", variable: 'company.nmae', line: 29 };
    expect(problemFromBody({ detail })).toEqual(detail);
    expect(problemFromBody(JSON.stringify({ detail }))).toEqual(detail);
    expect(problemFromBody('<html>Bad gateway</html>')).toBeNull();
    expect(problemFromBody(null)).toBeNull();
  });
});

describe('isTemplateDirty', () => {
  it('notices an edit to the template or its custom fields', async () => {
    const { isTemplateDirty } = await import('./editor');
    const base = { input: { name: 'A', html: '<p></p>' }, customFields: {} };
    expect(isTemplateDirty(base, { input: { name: 'A', html: '<p></p>' }, customFields: {} })).toBe(false);
    expect(isTemplateDirty(base, { input: { name: 'A', html: '<p>x</p>' }, customFields: {} })).toBe(true);
    expect(isTemplateDirty(base, { input: { name: 'A', html: '<p></p>' }, customFields: { fssai: '1' } })).toBe(true);
  });
});

describe('the starter design', () => {
  const meta = {
    tax_document_types: ['tax_invoice', 'quotation', 'proforma', 'credit_note'] as TemplateDocumentType[],
    composition: false,
    starter_html: 'plain',
    starter_tax_html: 'with GST',
    starter_css: '',
  };

  it('opens with GST for a tax invoice and without it for a composition company', () => {
    expect(blankTemplate(meta)).toMatchObject({ document_types: ['tax_invoice'], html: 'with GST' });
    expect(blankTemplate({ ...meta, composition: true })).toMatchObject({ document_types: ['bill_of_supply'], html: 'plain' });
  });

  it('follows the ticked types until somebody edits it', () => {
    expect(starterFor('with GST', ['delivery_challan'], meta)).toBe('plain');
    expect(starterFor('plain', ['quotation'], meta)).toBe('with GST');
    expect(starterFor('with GST, edited', ['delivery_challan'], meta)).toBe('with GST, edited');
  });
});

describe('previewFit', () => {
  it('scales the page down to a narrow box and never up', () => {
    expect(previewFit(397, 'a4')).toEqual({ width: 794, scale: 0.5 });
    expect(previewFit(900, 'a4')).toBeNull();
    expect(previewFit(316, 'thermal80')).toBeNull();
    expect(previewFit(0, 'a4')).toBeNull();
  });
});

describe('a refused press', () => {
  const input = { name: 'Letterhead', html: '<p>x</p>', document_types: ['tax_invoice'] as TemplateDocumentType[] };

  it('says what is missing before asking the server', () => {
    expect(pressProblem('save', input, null)).toBeNull();
    expect(pressProblem('save', { ...input, name: ' ' }, null)).toBe('Give the template a name.');
    expect(pressProblem('check', { ...input, name: '' }, null)).toBeNull();
    for (const kind of ['save', 'check', 'pdf'] as const) {
      expect(pressProblem(kind, { ...input, document_types: [] }, null)).toBe('Tick at least one document type under “Used for”.');
      expect(pressProblem(kind, { ...input, html: ' ' }, null)).toBe('The HTML box is empty.');
      expect(pressProblem(kind, input, 'Custom field "a" is listed twice.')).toBe('Custom field "a" is listed twice.');
    }
  });

  it('focuses the message without a jump, then brings it to the middle of the screen', () => {
    const element = { focus: vi.fn(), scrollIntoView: vi.fn() };
    revealProblem(element);
    expect(element.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(element.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(() => revealProblem(null)).not.toThrow();
  });
});
