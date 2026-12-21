/**
 * Pure logic for the document template editor: the variable palette, snippet
 * insertion, defaults, import/export files and save errors. No DOM, so it is
 * tested in Node.
 */
import type {
  DocumentTemplate,
  TemplateDocumentType,
  TemplateExportFile,
  TemplateInput,
  TemplateVariable,
  TemplateVariables,
} from './types';

export const ALL_DOCUMENT_TYPES: TemplateDocumentType[] = [
  'tax_invoice',
  'bill_of_supply',
  'quotation',
  'proforma',
  'credit_note',
  'delivery_challan',
];

/** Each paper's width in CSS pixels (96 to the inch), for the quick preview. */
const PAPER_WIDTH_PX = { a4: 794, a5: 559, thermal80: 302, thermal58: 219 } as const;

/**
 * How the quick preview fits its box: the page keeps its paper width and is scaled
 * down to a narrower box, so a phone shows the whole bill. It is never scaled up.
 */
export function previewFit(boxWidth: number, paper: keyof typeof PAPER_WIDTH_PX): { width: number; scale: number } | null {
  const width = PAPER_WIDTH_PX[paper];
  return boxWidth > 0 && boxWidth < width ? { width, scale: boxWidth / width } : null;
}

export const PAPER_LABELS = { a4: 'A4', a5: 'A5', thermal80: 'Thermal 80 mm', thermal58: 'Thermal 58 mm' } as const;

/** Document types a company may pick. A composition company issues no tax invoice. */
export function selectableTypes(composition: boolean): TemplateDocumentType[] {
  return composition ? ALL_DOCUMENT_TYPES.filter((t) => t !== 'tax_invoice') : ALL_DOCUMENT_TYPES;
}

/**
 * Whether the template may use GST variables: only when every type it is for can carry
 * tax and the company is not under the composition scheme. Mirrors the server's check.
 */
export function allowsTaxVariables(types: TemplateDocumentType[], meta: Pick<TemplateVariables, 'tax_document_types' | 'composition'>): boolean {
  if (meta.composition || types.length === 0) return false;
  return types.every((t) => meta.tax_document_types.includes(t));
}

export type PaletteGroup = { key: string; label: string; variables: TemplateVariable[] };

/** The palette, grouped in the server's order, without tax variables the template may not use. */
export function paletteGroups(variables: TemplateVariable[], options: { allowTax: boolean; filter?: string }): PaletteGroup[] {
  const needle = (options.filter ?? '').trim().toLowerCase();
  const groups: PaletteGroup[] = [];
  for (const variable of variables) {
    if (variable.tax && !options.allowTax) continue;
    if (
      needle &&
      !variable.path.toLowerCase().includes(needle) &&
      !variable.description.toLowerCase().includes(needle)
    ) {
      continue;
    }
    let group = groups.find((g) => g.key === variable.group);
    if (!group) {
      group = { key: variable.group, label: variable.group_label, variables: [] };
      groups.push(group);
    }
    group.variables.push(variable);
  }
  return groups;
}

/** What clicking a palette entry inserts. */
export function snippetFor(variable: TemplateVariable): string {
  if (variable.path === 'items') {
    return '{% for item in items %}\n  <tr><td>{{ item.sl_no }}</td><td>{{ item.name }}</td><td>{{ item.total }}</td></tr>\n{% endfor %}';
  }
  if (variable.kind === 'flag') return `{% if ${variable.path} %}…{% endif %}`;
  if (variable.path.startsWith('custom.') && variable.path.endsWith('<name>')) return '{{ custom.your_field }}';
  return `{{ ${variable.path} }}`;
}

/** Insert text at a selection and say where the caret lands. */
export function insertAt(source: string, start: number, end: number, text: string): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, source.length));
  const to = Math.max(from, Math.min(end, source.length));
  return { value: source.slice(0, from) + text + source.slice(to), caret: from + text.length };
}

/** Defaults kept to the types the template is for (the server refuses others). */
export function cleanDefaults(types: TemplateDocumentType[], defaults: TemplateDocumentType[]): TemplateDocumentType[] {
  return defaults.filter((d) => types.includes(d));
}

export function toggle<T>(list: T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? list : [...list, value]) : list.filter((v) => v !== value);
}

type StarterMeta = Pick<TemplateVariables, 'starter_html' | 'starter_tax_html' | 'tax_document_types' | 'composition'>;

/**
 * The HTML after the ticked types change. A starter design nobody has edited yet
 * follows them, with GST columns only where they may print; anything else is kept.
 */
export function starterFor(html: string, types: TemplateDocumentType[], meta: StarterMeta): string {
  if (html !== meta.starter_html && html !== meta.starter_tax_html) return html;
  return allowsTaxVariables(types, meta) ? meta.starter_tax_html : meta.starter_html;
}

export function blankTemplate(meta: StarterMeta & Pick<TemplateVariables, 'starter_css'>): TemplateInput {
  const types: TemplateDocumentType[] = [meta.composition ? 'bill_of_supply' : 'tax_invoice'];
  return {
    name: 'My letterhead',
    description: null,
    document_types: types,
    default_for: [],
    paper: 'a4',
    html: starterFor(meta.starter_html, types, meta),
    css: meta.starter_css,
    custom_fields: {},
  };
}

export function inputFrom(template: DocumentTemplate): TemplateInput {
  const { name, description, document_types, default_for, paper, html, css, custom_fields } = template;
  return { name, description, document_types, default_for, paper, html, css, custom_fields: custom_fields ?? {} };
}

/** Custom fields as editable rows, and back. */
export type CustomRow = { key: string; value: string };

export function customRows(fields: Record<string, string>): CustomRow[] {
  return Object.entries(fields).map(([key, value]) => ({ key, value }));
}

export const CUSTOM_FIELD_NAME = /^[a-z][a-z0-9_]{0,39}$/;

export function customFieldsFrom(rows: CustomRow[]): { fields: Record<string, string>; error: string | null } {
  const fields: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (!key && !row.value.trim()) continue;
    if (!CUSTOM_FIELD_NAME.test(key)) {
      return { fields, error: `Custom field name "${key}" must start with a letter and use only a-z, 0-9 and _.` };
    }
    if (key in fields) return { fields, error: `Custom field "${key}" is listed twice.` };
    fields[key] = row.value;
  }
  return { fields, error: null };
}

/** The server's 422 detail for a template, as one line naming the variable. */
export type TemplateProblem = { message: string; variable: string | null; line: number | null };

export function templateProblem(detail: unknown): TemplateProblem | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  const d = detail as Record<string, unknown>;
  if (typeof d.message !== 'string') return null;
  return {
    message: d.message,
    variable: typeof d.variable === 'string' ? d.variable : null,
    line: typeof d.line === 'number' ? d.line : null,
  };
}

/**
 * The problem in an error response body. The HTML preview asks for text, so its
 * error body arrives as a JSON string rather than an object.
 */
export function problemFromBody(data: unknown): TemplateProblem | null {
  let body = data;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== 'object') return null;
  return templateProblem((body as { detail?: unknown }).detail);
}

/** True when the editor holds changes that leaving would throw away. */
export function isTemplateDirty(
  initial: { input: object; customFields: Record<string, string> },
  current: { input: object; customFields: Record<string, string> },
): boolean {
  const strip = (value: { input: object; customFields: Record<string, string> }) =>
    JSON.stringify({ ...value.input, custom_fields: value.customFields });
  return strip(initial) !== strip(current);
}

export function problemText(problem: TemplateProblem): string {
  const where = problem.line ? ` (line ${problem.line})` : '';
  return `${problem.message}${where}`;
}

/** A shareable file name for an exported template. */
export function exportFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'template';
  return `${slug}.template.json`;
}

/**
 * Read a file someone shared: our JSON export, or a bare .html document (its <style>
 * blocks become the CSS). Returns an error message instead of throwing.
 */
export function parseImportFile(fileName: string, text: string): { file: TemplateExportFile } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { error: 'The file is empty.' };
  if (fileName.toLowerCase().endsWith('.json') || trimmed.startsWith('{')) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return { error: 'The file is not valid JSON.' };
    }
    if (!data || typeof data !== 'object') return { error: 'The file is not a template export.' };
    const d = data as Partial<TemplateExportFile>;
    if (d.format !== 'simple-invoicing-template' || typeof d.html !== 'string' || !Array.isArray(d.document_types)) {
      return { error: 'This JSON is not a Simple Invoicing template export.' };
    }
    return { file: d as TemplateExportFile };
  }
  const styles: string[] = [];
  const html = trimmed.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
    styles.push(css.trim());
    return '';
  });
  const base = fileName.replace(/\.[^.]+$/, '') || 'Imported template';
  return {
    file: {
      format: 'simple-invoicing-template',
      version: 1,
      name: base.slice(0, 100),
      document_types: ['tax_invoice'],
      paper: 'a4',
      html: html.trim(),
      css: styles.join('\n\n'),
    },
  };
}

/** The iframe preview document: the server already returns a full page; keep it inert. */
export const PREVIEW_SANDBOX = '';

/** What stops Save, Check or Preview PDF before the server is asked, or null. */
export function pressProblem(
  kind: 'save' | 'pdf' | 'check',
  input: Pick<TemplateInput, 'name' | 'html' | 'document_types'>,
  customError: string | null,
): string | null {
  if (kind === 'save' && !input.name.trim()) return 'Give the template a name.';
  if (input.document_types.length === 0) return 'Tick at least one document type under “Used for”.';
  if (!input.html.trim()) return 'The HTML box is empty.';
  return customError;
}

/** Brings a problem to the middle of the screen and moves the focus to it. */
export function revealProblem(element: Pick<HTMLElement, 'focus' | 'scrollIntoView'> | null) {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: 'center' });
}
