import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getApiErrorMessage, getBlobErrorMessage } from '../api/client';
import ConfirmDialog from '../components/ConfirmDialog';
import StatusToasts from '../components/StatusToasts';
import {
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  exportTemplate,
  fetchTemplate,
  fetchTemplates,
  fetchVariables,
  importTemplate,
  previewHtml,
  previewPdf,
  templateQueryKeys,
  updateTemplate,
  validateTemplate,
  type PreviewBody,
} from '../features/templates/api';
import {
  PAPER_LABELS,
  allowsTaxVariables,
  blankTemplate,
  cleanDefaults,
  customFieldsFrom,
  customRows,
  exportFileName,
  inputFrom,
  insertAt,
  paletteGroups,
  parseImportFile,
  problemText,
  selectableTypes,
  snippetFor,
  problemFromBody,
  isTemplateDirty,
  pressProblem,
  previewFit,
  revealProblem,
  starterFor,
  toggle,
  type CustomRow,
  type TemplateProblem,
} from '../features/templates/editor';
import type {
  DocumentTemplateSummary,
  TemplateDocumentType,
  TemplateInput,
  TemplatePaper,
  TemplateVariables,
} from '../features/templates/types';

function problemFrom(error: unknown): TemplateProblem | null {
  return axios.isAxiosError(error) ? problemFromBody(error.response?.data) : null;
}

function saveBlob(blob: Blob, name: string) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.URL.revokeObjectURL(url);
}

type Editing = { id: number | null; input: TemplateInput };

/** Settings → Document templates: each company's own HTML + CSS designs, rendered to PDF on the server. */
export default function DocumentTemplatesPage() {
  const queryClient = useQueryClient();
  const meta = useQuery({ queryKey: templateQueryKeys.variables(), queryFn: fetchVariables, staleTime: 5 * 60_000 });
  const list = useQuery({ queryKey: templateQueryKeys.list(), queryFn: fetchTemplates });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [deleting, setDeleting] = useState<DocumentTemplateSummary | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: templateQueryKeys.all });

  async function openTemplate(id: number) {
    try {
      const template = await fetchTemplate(id);
      setEditing({ id, input: inputFrom(template) });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not open the template'));
    }
  }

  async function duplicate(id: number) {
    try {
      const copy = await duplicateTemplate(id);
      await refresh();
      setSuccess(`Made “${copy.name}”.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not duplicate the template'));
    }
  }

  async function exportOne(template: DocumentTemplateSummary) {
    try {
      const file = await exportTemplate(template.id);
      saveBlob(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), exportFileName(template.name));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not export the template'));
    }
  }

  async function onImport(file: File) {
    const parsed = parseImportFile(file.name, await file.text());
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    try {
      const created = await importTemplate(parsed.file);
      await refresh();
      setSuccess(`Imported “${created.name}”. It is not a default until you make it one.`);
    } catch (err) {
      const problem = problemFrom(err);
      setError(problem ? `Could not import: ${problemText(problem)}` : getApiErrorMessage(err, 'Could not import the template'));
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await deleteTemplate(deleting.id);
      await refresh();
      setSuccess(`Deleted “${deleting.name}”.`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not delete the template'));
    } finally {
      setDeleting(null);
    }
  }

  if (editing && meta.data) {
    return (
      <TemplateEditor
        meta={meta.data}
        initial={editing}
        onClose={async (saved) => {
          setEditing(null);
          if (saved) {
            await refresh();
            setSuccess(`Saved “${saved}”.`);
          }
        }}
      />
    );
  }

  const typeNames = meta.data?.document_types;

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Settings</p>
          <h1 className="page-title">Document templates</h1>
          <p className="section-copy">
            Your own HTML and CSS designs for invoice PDFs, so a shop can match its letterhead and wording. A template is
            used for the document types you make it the default for; everything else keeps the built-in design.
          </p>
        </div>
        <div className="button-row">
          <button type="button" className="button button--secondary button--small" onClick={() => importRef.current?.click()}>
            Import
          </button>
          <button
            type="button"
            className="button button--primary button--small"
            disabled={!meta.data}
            onClick={() => meta.data && setEditing({ id: null, input: blankTemplate(meta.data) })}
          >
            New template
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,.html,.htm,application/json,text/html"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void onImport(file);
            }}
          />
        </div>
      </section>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      {meta.data?.composition ? (
        <div className="scheme-note" role="note">
          <p>
            <span className="scheme-pill">Composition scheme</span> Your sales print as <strong>Bills of Supply</strong>.
            Templates here cannot show GST columns or tax amounts, and offer a <code>{'{{ document.composition_declaration }}'}</code>{' '}
            variable for the mandatory declaration.
          </p>
        </div>
      ) : null}

      {list.isPending ? <div className="empty-state">Loading templates…</div> : null}
      {list.isError ? <div className="empty-state" role="alert">{getApiErrorMessage(list.error, 'Could not load templates')}</div> : null}
      {list.data && list.data.length === 0 ? (
        <div className="empty-state">
          No templates yet. Every document uses the built-in design chosen under Company → Invoice design. Start a new one
          from the starter design, or import a file someone shared.
        </div>
      ) : null}

      {list.data && list.data.length > 0 ? (
        <section className="tpl-list" aria-label="Templates">
          {list.data.map((template) => (
            <article key={template.id} className="tpl-card">
              <div>
                <strong>{template.name}</strong>{' '}
                <span className="field-hint">· {PAPER_LABELS[template.paper]}</span>
                {template.description ? <p className="field-hint" style={{ margin: '2px 0 0' }}>{template.description}</p> : null}
                <p className="field-hint" style={{ margin: '4px 0 0' }}>
                  For {template.document_types.map((t) => typeNames?.[t] ?? t).join(', ')}
                  {template.default_for.length > 0 ? (
                    <> · <strong>default for {template.default_for.map((t) => typeNames?.[t] ?? t).join(', ')}</strong></>
                  ) : null}
                </p>
              </div>
              <div className="button-row">
                <button type="button" className="button button--secondary button--small" onClick={() => void openTemplate(template.id)}>Edit</button>
                <button type="button" className="button button--ghost button--small" onClick={() => void duplicate(template.id)}>Duplicate</button>
                <button type="button" className="button button--ghost button--small" onClick={() => void exportOne(template)}>Export</button>
                <button type="button" className="button button--ghost button--small" onClick={() => setDeleting(template)}>Delete</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="Delete this template?"
          message={`“${deleting.name}” will be deleted. Documents it was the default for go back to the built-in design.`}
          confirmText="Delete"
          danger
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}

function TemplateEditor({
  meta,
  initial,
  onClose,
}: {
  meta: TemplateVariables;
  initial: Editing;
  onClose: (savedName: string | null) => void;
}) {
  const [input, setInput] = useState<TemplateInput>(initial.input);
  const [rows, setRows] = useState<CustomRow[]>(() => customRows(initial.input.custom_fields));
  const [problem, setProblem] = useState<TemplateProblem | null>(null);
  // Counts the presses of Save, Check or Preview PDF that were refused, so the same problem is shown again.
  const [refusals, setRefusals] = useState(0);
  const presses = useRef(0);
  const problemRef = useRef<HTMLParagraphElement>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'save' | 'pdf' | 'check' | null>(null);
  const [filter, setFilter] = useState('');
  const [previewType, setPreviewType] = useState<TemplateDocumentType>(initial.input.document_types[0] ?? 'bill_of_supply');
  const [previewDoc, setPreviewDoc] = useState('');
  const [leaving, setLeaving] = useState(false);
  const startFields = useMemo(() => customFieldsFrom(customRows(initial.input.custom_fields)).fields, [initial]);
  const htmlRef = useRef<HTMLTextAreaElement>(null);
  const cssRef = useRef<HTMLTextAreaElement>(null);
  const lastFocused = useRef<'html' | 'css'>('html');
  const previewRef = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = useState(0);
  const fit = previewFit(previewWidth, input.paper);

  const types = selectableTypes(meta.composition);
  const allowTax = allowsTaxVariables(input.document_types, meta);
  const groups = useMemo(() => paletteGroups(meta.variables, { allowTax, filter }), [meta.variables, allowTax, filter]);
  const custom = customFieldsFrom(rows);
  const dirty = isTemplateDirty(
    { input: { ...initial.input, custom_fields: undefined }, customFields: startFields },
    { input: { ...input, custom_fields: undefined }, customFields: custom.fields },
  );

  useEffect(() => {
    const box = previewRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setPreviewWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // Only for a press. The check that runs while typing never moves the page or the focus.
  useEffect(() => {
    if (refusals > 0) revealProblem(problemRef.current);
  }, [refusals]);

  function refuse(found: TemplateProblem) {
    setMessage('');
    setProblem(found);
    setRefusals((n) => n + 1);
  }

  /** Starts a press, or refuses it for something the page can already see. */
  function startPress(kind: 'save' | 'pdf' | 'check'): boolean {
    presses.current += 1;
    const text = pressProblem(kind, input, custom.error);
    if (text) {
      refuse({ message: text, variable: null, line: null });
      return false;
    }
    setMessage('');
    setBusy(kind);
    return true;
  }

  function back() {
    if (dirty) setLeaving(true);
    else onClose(null);
  }

  useEffect(() => {
    if (!input.document_types.includes(previewType) && input.document_types[0]) setPreviewType(input.document_types[0]);
  }, [input.document_types, previewType]);

  const set = (patch: Partial<TemplateInput>) => setInput((current) => ({ ...current, ...patch }));

  function body(): PreviewBody {
    return {
      html: input.html,
      css: input.css,
      document_type: previewType,
      document_types: input.document_types,
      paper: input.paper,
      custom_fields: custom.fields,
    };
  }

  // Quick preview: the server renders the sample document to HTML; the iframe is fully sandboxed.
  useEffect(() => {
    if (!input.html.trim() || input.document_types.length === 0 || custom.error) return;
    const before = presses.current;
    const handle = window.setTimeout(async () => {
      // A press since then has the newer answer; don't replace its message.
      try {
        setPreviewDoc(await previewHtml(body()));
        if (presses.current === before) setProblem(null);
      } catch (err) {
        if (presses.current === before) setProblem(problemFrom(err) ?? { message: getApiErrorMessage(err, 'Preview failed'), variable: null, line: null });
      }
    }, 500);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.html, input.css, input.paper, input.document_types, previewType, JSON.stringify(custom.fields)]);

  function insert(text: string) {
    const target = lastFocused.current === 'css' ? cssRef.current : htmlRef.current;
    const field = lastFocused.current === 'css' ? 'css' : 'html';
    const source = input[field];
    const start = target?.selectionStart ?? source.length;
    const end = target?.selectionEnd ?? source.length;
    const { value, caret } = insertAt(source, start, end, text);
    set({ [field]: value } as Partial<TemplateInput>);
    window.requestAnimationFrame(() => {
      target?.focus();
      target?.setSelectionRange(caret, caret);
    });
  }

  async function check() {
    if (!startPress('check')) return;
    try {
      const result = await validateTemplate(body());
      if (result.ok) {
        setProblem(null);
        setMessage(`Looks good: ${result.variables.length} variables used${result.uses_tax_variables ? ', including GST' : ''}.`);
      } else {
        refuse({ message: result.message ?? 'The template has a problem.', variable: result.variable, line: result.line });
      }
    } catch (err) {
      refuse(problemFrom(err) ?? { message: getApiErrorMessage(err, 'Could not check the template'), variable: null, line: null });
    } finally {
      setBusy(null);
    }
  }

  async function openPdf() {
    if (!startPress('pdf')) return;
    try {
      const blob = await previewPdf(body());
      setProblem(null);
      const url = window.URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      const text = await getBlobErrorMessage(err, 'The PDF preview failed');
      refuse({ message: text, variable: null, line: null });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!startPress('save')) return;
    try {
      const payload = { ...input, custom_fields: custom.fields, default_for: cleanDefaults(input.document_types, input.default_for) };
      const saved = initial.id == null ? await createTemplate(payload) : await updateTemplate(initial.id, payload);
      onClose(saved.name);
    } catch (err) {
      refuse(problemFrom(err) ?? { message: getApiErrorMessage(err, 'Could not save the template'), variable: null, line: null });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Document templates</p>
          <h1 className="page-title">{initial.id == null ? 'New template' : `Edit “${initial.input.name}”`}</h1>
        </div>
        <div className="button-row">
          <button type="button" className="button button--ghost button--small" onClick={back}>Back</button>
          <button type="button" className="button button--secondary button--small" onClick={() => void check()} disabled={busy !== null}>
            {busy === 'check' ? 'Checking…' : 'Check'}
          </button>
          <button type="button" className="button button--secondary button--small" onClick={() => void openPdf()} disabled={busy !== null}>
            {busy === 'pdf' ? 'Rendering…' : 'Preview PDF'}
          </button>
          <button type="button" className="button button--primary button--small" onClick={() => void save()} disabled={busy !== null}>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </section>

      {message ? <p className="field-hint" role="status">{message}</p> : null}

      <div className="tpl-layout">
        <div className="stack">
          <article className="panel stack">
            <div className="field-grid">
              <div className="field">
                <label htmlFor="tpl-name">Name</label>
                <input id="tpl-name" className="input" maxLength={100} value={input.name} onChange={(e) => set({ name: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="tpl-paper">Paper</label>
                <select id="tpl-paper" className="input" value={input.paper} onChange={(e) => set({ paper: e.target.value as TemplatePaper })}>
                  {(Object.keys(PAPER_LABELS) as TemplatePaper[]).map((p) => <option key={p} value={p}>{PAPER_LABELS[p]}</option>)}
                </select>
                <small className="field-hint">Used when the document is printed on this paper size; other sizes keep the built-in design.</small>
              </div>
              <div className="field field--full">
                <label htmlFor="tpl-description">Description (optional)</label>
                <input id="tpl-description" className="input" maxLength={500} value={input.description ?? ''} onChange={(e) => set({ description: e.target.value || null })} />
              </div>
              <fieldset className="field field--full" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ fontWeight: 600, marginBottom: 6 }}>Used for</legend>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6 }}>
                  {types.map((type) => {
                    const on = input.document_types.includes(type);
                    return (
                      <div key={type} style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={(e) => {
                              const next = toggle(input.document_types, type, e.target.checked);
                              set({
                                document_types: next,
                                default_for: cleanDefaults(next, input.default_for),
                                html: starterFor(input.html, next, meta),
                              });
                            }}
                          />
                          {meta.document_types[type]}
                        </label>
                        {on ? (
                          <label className="field-hint" style={{ display: 'flex', gap: 4, alignItems: 'center', whiteSpace: 'nowrap' }}>
                            <input
                              type="checkbox"
                              checked={input.default_for.includes(type)}
                              onChange={(e) => set({ default_for: toggle(input.default_for, type, e.target.checked) })}
                            />
                            Default
                          </label>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                <small className="field-hint">
                  {allowTax
                    ? 'GST variables are available: every type ticked is a tax document.'
                    : 'No GST variables here: a Bill of Supply, delivery challan, or any composition-scheme document never prints tax.'}
                </small>
              </fieldset>
            </div>
          </article>

          <article className="panel stack">
            <label htmlFor="tpl-html" style={{ fontWeight: 600 }}>HTML</label>
            <textarea
              id="tpl-html"
              ref={htmlRef}
              className="tpl-code"
              spellCheck={false}
              value={input.html}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'tpl-html-problem' : undefined}
              onFocus={() => { lastFocused.current = 'html'; }}
              onChange={(e) => set({ html: e.target.value })}
            />
            {problem ? (
              <p id="tpl-html-problem" ref={problemRef} tabIndex={-1} className="tpl-error" role="alert">
                {problemText(problem)}
                {problem.variable ? <> · <code>{problem.variable}</code></> : null}
              </p>
            ) : null}
            <label htmlFor="tpl-css" style={{ fontWeight: 600 }}>CSS</label>
            <textarea
              id="tpl-css"
              ref={cssRef}
              className="tpl-code tpl-code--css"
              spellCheck={false}
              value={input.css}
              onFocus={() => { lastFocused.current = 'css'; }}
              onChange={(e) => set({ css: e.target.value })}
            />
            <details>
              <summary>What prints in the PDF</summary>
              <ul className="worksheet-limits">{meta.css_notes.map((note) => <li key={note}>{note}</li>)}</ul>
            </details>
          </article>

          <article className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Custom fields</p>
                <h3 className="nav-panel__title">Your own wording</h3>
              </div>
              <button type="button" className="button button--ghost button--small" onClick={() => setRows((r) => [...r, { key: '', value: '' }])}>Add field</button>
            </div>
            <p className="field-hint" style={{ margin: 0 }}>
              Use as <code>{'{{ custom.name }}'}</code>, for an FSSAI number, a tagline, or a jurisdiction line.
            </p>
            {rows.map((row, index) => (
              <div key={index} className="field-grid">
                <div className="field">
                  <label htmlFor={`tpl-cf-key-${index}`}>Name</label>
                  <input id={`tpl-cf-key-${index}`} className="input" value={row.key} placeholder="fssai" onChange={(e) => setRows((r) => r.map((x, i) => (i === index ? { ...x, key: e.target.value } : x)))} />
                </div>
                <div className="field">
                  <label htmlFor={`tpl-cf-value-${index}`}>Value</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input id={`tpl-cf-value-${index}`} className="input" maxLength={500} value={row.value} onChange={(e) => setRows((r) => r.map((x, i) => (i === index ? { ...x, value: e.target.value } : x)))} />
                    <button type="button" className="button button--ghost button--small" aria-label={`Remove custom field ${row.key || index + 1}`} onClick={() => setRows((r) => r.filter((_, i) => i !== index))}>×</button>
                  </div>
                </div>
              </div>
            ))}
            {custom.error ? <p className="field-error" role="alert">{custom.error}</p> : null}
          </article>

          <article className="panel stack">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Quick preview</p>
                <h3 className="nav-panel__title">With sample data</h3>
              </div>
              <div className="field" style={{ minWidth: 180 }}>
                <label htmlFor="tpl-preview-type" className="sr-only">Preview as</label>
                <select id="tpl-preview-type" className="input" value={previewType} onChange={(e) => setPreviewType(e.target.value as TemplateDocumentType)}>
                  {input.document_types.map((t) => <option key={t} value={t}>{meta.document_types[t]}</option>)}
                </select>
              </div>
            </div>
            <p className="field-hint" style={{ margin: 0 }}>
              The PDF can look slightly different. Use “Preview PDF” to see exactly what prints.
            </p>
            <div ref={previewRef} className="tpl-preview">
              <iframe
                title="Template preview"
                sandbox=""
                srcDoc={previewDoc}
                style={fit ? { width: fit.width, height: `${100 / fit.scale}%`, transform: `scale(${fit.scale})` } : undefined}
              />
            </div>
          </article>
        </div>

        <aside className="tpl-palette" aria-label="Variables">
          <label htmlFor="tpl-var-filter" style={{ fontWeight: 600 }}>Variables</label>
          <input id="tpl-var-filter" className="input" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <p className="field-hint">Click to insert at the cursor.</p>
          {groups.map((group) => (
            <div key={group.key}>
              <h4>{group.label}</h4>
              {group.variables.map((variable) => (
                <button key={variable.path} type="button" className="tpl-var" onClick={() => insert(snippetFor(variable))} title={`Example: ${variable.example}`}>
                  <code>{variable.path}</code>
                  <small>{variable.description}</small>
                  <small>e.g. {variable.example}</small>
                </button>
              ))}
            </div>
          ))}
          {groups.length === 0 ? <p className="field-hint">No variable matches.</p> : null}
        </aside>
      </div>

      {leaving ? (
        <ConfirmDialog
          title="Leave without saving?"
          message="Your changes to this template have not been saved. Leaving now throws them away."
          confirmText="Leave"
          danger
          onConfirm={() => onClose(null)}
          onCancel={() => setLeaving(false)}
        />
      ) : null}
    </div>
  );
}
