import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getApiErrorMessage, getBlobErrorMessage } from '../api/client';
import ScopeBar, { Metric } from '../components/ScopeBar';
import PaperSizePicker from '../components/PaperSizePicker';
import StatusToasts from '../components/StatusToasts';
import { usePaperChoice } from '../hooks/usePaperChoice';
import { companySetupQuery } from '../lib/companySetupQuery';
import {
  downloadReturn,
  fetchCmp08,
  fetchGstr4,
  saveCmp08Filing,
  saveGstr4Filing,
} from '../features/composition/api';
import {
  QUARTERS,
  defaultFilingQuarter,
  filingStatusLabel,
  filingTone,
  financialYearLabel,
  financialYearOptions,
  formatRate,
  isComposition,
  schemeBadge,
} from '../features/composition/composition';
import { filingFormFrom, filingPayload, type FilingForm } from '../features/composition/filing';
import type { Cmp08Row, Cmp08Statement, CompositionExportFormat, Filing, Gstr4Summary } from '../features/composition/types';
import formatCurrency, { formatDate } from '../utils/formatting';

const CURRENCY = 'INR';
const NOT_TRACKED = 'Not tracked: check manually';

function money(value: number | null | undefined) {
  return value == null ? '' : formatCurrency(value, CURRENCY);
}

function StatusBadge({ filing, overdue, beforeScheme = false }: { filing: Filing; overdue: boolean; beforeScheme?: boolean }) {
  return (
    <span className={`cmp08-status cmp08-status--${filingTone(filing.status, overdue, beforeScheme)}`}>
      {filingStatusLabel(filing.status, overdue, beforeScheme)}
    </span>
  );
}

function Hero() {
  return (
    <section className="page-hero">
      <div>
        <p className="eyebrow">GST reports · composition scheme</p>
        <h1 className="page-title">CMP-08 &amp; GSTR-4</h1>
        <p className="section-copy">
          Your quarterly CMP-08 statement and the GSTR-4 annual summary, worked out from your bills. Copy the figures
          into the GST portal, then mark the quarter paid and filed here.
        </p>
      </div>
      <a className="button button--ghost button--small" href="https://guide.gstbill.in/reports/cmp08-gstr4" target="_blank" rel="noreferrer">
        How this works
      </a>
    </section>
  );
}

export default function CompositionReturnsPage() {
  const company = useQuery(companySetupQuery);
  if (company.isPending) return <div className="page-grid"><Hero /><div className="empty-state">Loading…</div></div>;
  if (!isComposition(company.data)) {
    return (
      <div className="page-grid">
        <Hero />
        <div className="scheme-note scheme-note--info" role="note">
          <div>
            <p>
              CMP-08 and GSTR-4 are for businesses registered under the <strong>GST composition scheme</strong>. This
              company is set up as a regular GST dealer, so it files <Link to="/gstr1">GSTR-1</Link> and{' '}
              <Link to="/gstr3b">GSTR-3B</Link> instead.
            </p>
            <p>
              If you have opted into the composition scheme, change it in{' '}
              <Link to="/settings/company#gst-registration">Settings → Company → GST registration</Link>.
            </p>
          </div>
        </div>
      </div>
    );
  }
  return <CompositionReturns badge={schemeBadge(company.data) ?? ''} />;
}

function CompositionReturns({ badge }: { badge: string }) {
  const initial = useMemo(() => defaultFilingQuarter(new Date()), []);
  const years = useMemo(() => financialYearOptions(new Date()), []);
  const [view, setView] = useState<'cmp08' | 'gstr4'>('cmp08');
  const [fy, setFy] = useState(initial.financialYearStart);
  const [quarter, setQuarter] = useState(initial.quarter);
  const [exemptInBase, setExemptInBase] = useState<boolean | undefined>(undefined);
  const [paper, setPaper, requestPaper] = usePaperChoice(true);
  const [downloading, setDownloading] = useState<CompositionExportFormat | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const cmp08 = useQuery({
    queryKey: ['composition', 'cmp08', fy, quarter, exemptInBase],
    queryFn: () => fetchCmp08(fy, quarter, exemptInBase),
    enabled: view === 'cmp08',
    staleTime: 0,
  });
  const gstr4 = useQuery({
    queryKey: ['composition', 'gstr4', fy],
    queryFn: () => fetchGstr4(fy),
    staleTime: 0,
  });

  async function handleDownload(format: CompositionExportFormat) {
    try {
      setDownloading(format);
      setError('');
      await downloadReturn(view, format, { financialYearStart: fy, quarter: view === 'cmp08' ? quarter : undefined, exemptInTaxBase: exemptInBase }, requestPaper);
    } catch (err) {
      setError(await getBlobErrorMessage(err, `Unable to download the ${format.toUpperCase()}`));
    } finally {
      setDownloading(null);
    }
  }

  const ready = view === 'cmp08' ? Boolean(cmp08.data) : Boolean(gstr4.data);

  return (
    <div className="page-grid">
      <Hero />

      <p className="worksheet-notice" role="note">
        <span className="scheme-pill">{badge}</span>{' '}
        <strong>Working statement, not a filing.</strong> Nothing here is uploaded to the GST portal. Pay and file there
        (CMP-08 by the 18th after each quarter, GSTR-4 by 30 June after the year); the portal&apos;s figures win.
      </p>

      <StatusToasts error={error} success={success} onClearError={() => setError('')} onClearSuccess={() => setSuccess('')} />

      <ScopeBar
        presets={(
          <div className="scope-presets" role="group" aria-label="Return">
            {(['cmp08', 'gstr4'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={`scope-preset${view === key ? ' scope-preset--on' : ''}`}
                aria-pressed={view === key}
                onClick={() => setView(key)}
              >
                {key === 'cmp08' ? 'CMP-08 (quarterly)' : 'GSTR-4 (annual)'}
              </button>
            ))}
          </div>
        )}
        metrics={view === 'cmp08' && cmp08.data ? (
          <>
            <Metric label="Tax payable" value={money(cmp08.data.tax)} />
            <Metric
              label="Due"
              value={cmp08.data.before_scheme ? 'Nothing due' : formatDate(cmp08.data.due_date)}
              tone={cmp08.data.overdue && cmp08.data.filing.status !== 'filed' ? 'danger' : undefined}
            />
            <Metric label="Checks" value={cmp08.data.findings.length} tone={cmp08.data.findings.length > 0 ? 'danger' : undefined} />
          </>
        ) : view === 'gstr4' && gstr4.data ? (
          <>
            <Metric label="Tax for the year" value={money(gstr4.data.tax)} />
            <Metric label="Recorded as paid" value={money(gstr4.data.tax_paid)} />
            <Metric label="Due" value={formatDate(gstr4.data.due_date)} />
          </>
        ) : undefined}
        actions={(
          <>
            <PaperSizePicker value={paper} onChange={setPaper} reportOnly inline />
            {(['pdf', 'csv', 'json'] as const).map((format) => (
              <button
                key={format}
                type="button"
                className="button button--secondary button--small"
                onClick={() => { void handleDownload(format); }}
                disabled={downloading !== null || !ready}
              >
                {downloading === format ? 'Downloading…' : `Export ${format.toUpperCase()}`}
              </button>
            ))}
          </>
        )}
      >
        <div className="field">
          <label htmlFor="composition-fy">Financial year</label>
          <select id="composition-fy" className="input" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
            {years.map((year) => (
              <option key={year} value={year}>FY {financialYearLabel(year)}</option>
            ))}
          </select>
        </div>
        {view === 'cmp08' ? (
          <div className="field">
            <label htmlFor="composition-quarter">Quarter</label>
            <select id="composition-quarter" className="input" value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>
              {QUARTERS.map((q) => (
                <option key={q.quarter} value={q.quarter}>Q{q.quarter} · {q.label}</option>
              ))}
            </select>
          </div>
        ) : null}
      </ScopeBar>

      {gstr4.data ? (
        <QuarterStrip
          summary={gstr4.data}
          selected={view === 'cmp08' ? quarter : null}
          onPick={(q) => { setView('cmp08'); setQuarter(q); }}
        />
      ) : null}

      {view === 'cmp08' ? (
        <>
          {cmp08.isError ? <div className="empty-state" role="alert">{getApiErrorMessage(cmp08.error, 'Unable to work out the CMP-08 statement')}</div> : null}
          {cmp08.isPending ? <div className="empty-state">Working out the quarter…</div> : null}
          {cmp08.data ? (
            <Cmp08View
              statement={cmp08.data}
              exemptInBase={exemptInBase}
              onExemptInBase={setExemptInBase}
              onSaved={() => setSuccess(`Saved the status for ${cmp08.data.quarter_label}.`)}
            />
          ) : null}
        </>
      ) : (
        <>
          {gstr4.isError ? <div className="empty-state" role="alert">{getApiErrorMessage(gstr4.error, 'Unable to build the GSTR-4 summary')}</div> : null}
          {gstr4.isPending ? <div className="empty-state">Adding up the year…</div> : null}
          {gstr4.data ? <Gstr4View summary={gstr4.data} onSaved={() => setSuccess(`Saved the GSTR-4 status for FY ${gstr4.data.financial_year_label}.`)} /> : null}
        </>
      )}
    </div>
  );
}

function QuarterStrip({ summary, selected, onPick }: { summary: Gstr4Summary; selected: number | null; onPick: (quarter: number) => void }) {
  return (
    <section className="cmp08-quarters" aria-label={`Quarters of FY ${summary.financial_year_label}`}>
      {summary.quarters.map((q) => (
        <button key={q.quarter} type="button" className="cmp08-quarter" aria-pressed={selected === q.quarter} onClick={() => onPick(q.quarter)}>
          <strong>Q{q.quarter} · {q.quarter_label}</strong>
          {q.before_scheme ? (
            <small className="field-hint">Not in the scheme yet: nothing to file</small>
          ) : (
            <>
              <span>Tax {money(q.tax)}</span>
              <small className="field-hint">Due {formatDate(q.due_date)}{q.check_count > 0 ? ` · ${q.check_count} to check` : ''}</small>
            </>
          )}
          <StatusBadge filing={q.filing} overdue={q.overdue} beforeScheme={q.before_scheme} />
        </button>
      ))}
    </section>
  );
}

/** A row the app cannot work out at all (reverse charge): one "not tracked" cell, as on the PDF. */
function rowIsUntracked(row: Cmp08Row): boolean {
  return !row.tracked && [row.value, row.integrated_tax, row.central_tax, row.state_tax, row.cess].every((v) => v == null);
}

function RowValue({ row, value }: { row: Cmp08Row; value: number | null }) {
  // Row 5 comes from your own payment record, so an unpaid quarter is "not recorded", not untracked.
  if (row.sl_no === '5' && value == null) return <span className="field-hint">Not recorded yet</span>;
  if (!row.tracked && value == null) return <span className="cmp08-untracked">{NOT_TRACKED}</span>;
  return <>{money(value)}</>;
}

function Cmp08View({
  statement,
  exemptInBase,
  onExemptInBase,
  onSaved,
}: {
  statement: Cmp08Statement;
  exemptInBase: boolean | undefined;
  onExemptInBase: (value: boolean | undefined) => void;
  onSaved: () => void;
}) {
  if (statement.before_scheme) {
    return (
      <section className="content-grid content-grid--single">
        <article className="panel stack" data-testid="cmp08-before-scheme">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Form GST CMP-08 · {statement.quarter_label}</p>
              <h2 className="nav-panel__title">Nothing to file for this quarter</h2>
            </div>
            <StatusBadge filing={statement.filing} overdue={false} beforeScheme />
          </div>
          {statement.notes.map((n) => <p key={n} className="section-copy">{n}</p>)}
          <p className="field-hint">
            The date you joined is in <Link to="/settings/company#gst-registration">Settings → Company → GST registration</Link>.
          </p>
        </article>
      </section>
    );
  }
  const periodFrom = statement.period_from ?? statement.from_date;
  return (
    <>
      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Form GST CMP-08 · {statement.quarter_label}</p>
              <h2 className="nav-panel__title">Table 3: summary of self-assessed liability</h2>
            </div>
            <StatusBadge filing={statement.filing} overdue={statement.overdue} />
          </div>
          <p className="section-copy">
            {statement.category_label} at {formatRate(statement.rate)}% ({formatRate(statement.rate / 2)}% CGST +{' '}
            {formatRate(statement.rate / 2)}% SGST) on {statement.tax_base === 'taxable' ? 'taxable supplies' : 'turnover'}.
            Period {formatDate(periodFrom)} to {formatDate(statement.to_date)}
            {periodFrom !== statement.from_date ? ' (from the day you joined the scheme)' : ''}, due {formatDate(statement.due_date)}.
            {' '}Each tax is rounded to the nearest rupee, as the portal does (section 170).
            {statement.rate_recorded ? ' The rate is the one recorded when you paid this quarter.' : ''}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="cmp08-table cmp08-table--stack">
              <thead>
                <tr>
                  <th>Sl.</th>
                  <th>Description</th>
                  <th className="num">Value</th>
                  <th className="num">Integrated tax</th>
                  <th className="num">Central tax</th>
                  <th className="num">State/UT tax</th>
                  <th className="num">Cess</th>
                </tr>
              </thead>
              <tbody>
                {statement.rows.map((row) => (
                  <tr key={row.sl_no} className={row.sl_no === '3' ? 'cmp08-row--total' : undefined}>
                    <td className="cmp08-sl">{row.sl_no}</td>
                    <td className="cmp08-desc">
                      {row.description}
                      {row.note ? <small className="field-hint" style={{ display: 'block' }}>{row.note}</small> : null}
                    </td>
                    {rowIsUntracked(row) ? (
                      <td colSpan={5} className="cmp08-untracked">{NOT_TRACKED}</td>
                    ) : (
                      <>
                        <td className="num" data-label="Value"><RowValue row={row} value={row.value} /></td>
                        <td className="num" data-label="Integrated tax"><RowValue row={row} value={row.integrated_tax} /></td>
                        <td className="num" data-label="Central tax"><RowValue row={row} value={row.central_tax} /></td>
                        <td className="num" data-label="State/UT tax"><RowValue row={row} value={row.state_tax} /></td>
                        <td className="num" data-label="Cess"><RowValue row={row} value={row.cess} /></td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="field-grid" style={{ margin: 0 }}>
            <div className="field"><dt className="field-hint">Bills of Supply</dt><dd>{statement.bills_count} · {money(statement.gross_bill_value)}</dd></div>
            <div className="field"><dt className="field-hint">Credit / debit notes</dt><dd>{statement.credit_notes_count} · {money(-statement.credit_note_value)}</dd></div>
            <div className="field"><dt className="field-hint">Exempt / nil-rated (in row 1)</dt><dd>{money(statement.exempt_value)}</dd></div>
            <div className="field"><dt className="field-hint">Taxed on</dt><dd>{money(statement.tax_base_value)}</dd></div>
          </dl>

          {statement.exempt_value > 0 ? (
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={exemptInBase ?? statement.exempt_counted_in_tax_base}
                onChange={(e) => onExemptInBase(e.target.checked)}
              />
              <span>
                Charge composition tax on the exempt / nil-rated sales too. Tick this for a manufacturer or restaurant
                (tax on turnover in the state); leave it off for a trader or service provider (tax on taxable supplies).
                {exemptInBase !== undefined ? (
                  <> {' '}<button type="button" className="button button--ghost button--small" onClick={() => onExemptInBase(undefined)}>Use the category default</button></>
                ) : null}
              </span>
            </label>
          ) : null}
        </article>
      </section>

      <FindingsPanel statement={statement} />

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Purchases this quarter</p>
              <h2 className="nav-panel__title">No input tax credit</h2>
            </div>
          </div>
          <p className="section-copy">
            {statement.purchases.count} purchase bills worth {money(statement.purchases.value)} ({statement.purchases.registered_count} from
            registered suppliers, {statement.purchases.unregistered_count} from unregistered). GST of {money(statement.purchases.tax_paid_to_suppliers)} paid
            to suppliers is a cost: a composition dealer cannot set it off against CMP-08 tax. GSTR-4 Table 4 asks for these
            purchases by supplier.
          </p>
        </article>
      </section>

      <FilingPanel
        key={`${statement.financial_year_start}-${statement.quarter}`}
        title={`Payment and filing · ${statement.quarter_label}`}
        filing={statement.filing}
        suggestedTax={statement.tax}
        interestEstimate={statement.interest_estimate}
        save={(body) => saveCmp08Filing(statement.financial_year_start, statement.quarter, body)}
        onSaved={onSaved}
      />

      {statement.notes.length > 0 ? (
        <section className="content-grid content-grid--single">
          <article className="panel stack">
            <h3 className="worksheet-limits__title">Notes</h3>
            <ul className="worksheet-limits">{statement.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            <p className="field-hint">{statement.disclaimer}</p>
          </article>
        </section>
      ) : null}
    </>
  );
}

function FindingsPanel({ statement }: { statement: Cmp08Statement }) {
  if (statement.findings.length === 0) return null;
  return (
    <section className="content-grid content-grid--single" aria-label="Checks">
      <article className="panel stack">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Read these first</p>
            <h2 className="nav-panel__title">Things to check by hand</h2>
          </div>
          <div className="status-chip">{statement.findings.length}</div>
        </div>
        <ul className="worksheet-warnings">
          {statement.findings.map((finding) => (
            <li key={finding.code} className={finding.severity === 'warning' ? 'worksheet-warning' : 'worksheet-warning worksheet-warning--info'}>
              <p className="worksheet-warning__message">{finding.message}</p>
              {finding.documents.length > 0 ? (
                <details className="worksheet-warning__documents">
                  <summary>{finding.documents.length === 1 ? 'Show the document' : `Show ${finding.documents.length} documents`}</summary>
                  <p className="worksheet-warning__detail">{finding.documents.join(', ')}</p>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      </article>
    </section>
  );
}

function FilingPanel({
  title,
  filing,
  suggestedTax,
  interestEstimate,
  save,
  onSaved,
}: {
  title: string;
  filing: Filing;
  suggestedTax: number | null;
  interestEstimate?: number;
  save: (body: ReturnType<typeof filingPayload>) => Promise<Filing>;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FilingForm>(() => filingFormFrom(filing));
  useEffect(() => setForm(filingFormFrom(filing)), [filing]);
  const mutation = useMutation({
    mutationFn: () => save(filingPayload(form)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['composition'] });
      onSaved();
    },
  });
  const set = (patch: Partial<FilingForm>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <section className="content-grid content-grid--single">
      <article className="panel stack">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Your record</p>
            <h2 className="nav-panel__title">{title}</h2>
          </div>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="filing-status">Status</label>
            <select id="filing-status" className="input" value={form.status} onChange={(e) => set({ status: e.target.value as FilingForm['status'] })}>
              <option value="pending">Pending</option>
              <option value="paid">Tax paid</option>
              <option value="filed">Filed</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="filing-tax">Tax paid (₹)</label>
            <input id="filing-tax" className="input" type="number" min={0} step="0.01" value={form.taxPaid} placeholder={suggestedTax != null ? String(suggestedTax) : ''} onChange={(e) => set({ taxPaid: e.target.value })} />
          </div>
          {interestEstimate !== undefined ? (
            <div className="field">
              <label htmlFor="filing-interest">Interest paid (₹)</label>
              <input id="filing-interest" className="input" type="number" min={0} step="0.01" value={form.interestPaid} placeholder={interestEstimate > 0 ? String(interestEstimate) : '0'} onChange={(e) => set({ interestPaid: e.target.value })} />
              {interestEstimate > 0 ? <small className="field-hint">Estimate at 18% a year from the due date to today: {money(interestEstimate)}.</small> : null}
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="filing-paid-on">Paid on</label>
            <input id="filing-paid-on" className="input" type="date" value={form.paidOn} onChange={(e) => set({ paidOn: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="filing-filed-on">Filed on</label>
            <input id="filing-filed-on" className="input" type="date" value={form.filedOn} onChange={(e) => set({ filedOn: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="filing-arn">ARN</label>
            <input id="filing-arn" className="input" maxLength={32} value={form.arn} onChange={(e) => set({ arn: e.target.value })} />
          </div>
          <div className="field field--full">
            <label htmlFor="filing-notes">Notes</label>
            <textarea id="filing-notes" className="input" rows={2} maxLength={2000} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </div>
        </div>
        {mutation.isError ? <p className="field-error" role="alert">{getApiErrorMessage(mutation.error, 'Could not save')}</p> : null}
        <div>
          <button type="button" className="button button--primary" onClick={() => mutation.mutate()} disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Save status'}
          </button>
        </div>
      </article>
    </section>
  );
}

function Gstr4View({ summary, onSaved }: { summary: Gstr4Summary; onSaved: () => void }) {
  return (
    <>
      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className="panel__header">
            <div>
              <p className="eyebrow">GSTR-4 working summary · FY {summary.financial_year_label}</p>
              <h2 className="nav-panel__title">The year from your four CMP-08 statements</h2>
            </div>
            <StatusBadge filing={summary.filing} overdue={false} />
          </div>
          <p className="section-copy">
            {summary.category_label} at {formatRate(summary.rate)}%. GSTR-4 is due {formatDate(summary.due_date)}. Use these
            figures for Table 6 (tax on outward supplies) and to check Table 5 (CMP-08 payments) on the portal.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="cmp08-table cmp08-table--stack">
              <thead>
                <tr>
                  <th>Quarter</th>
                  <th className="num">Outward value</th>
                  <th className="num">Of which exempt</th>
                  <th className="num">Central tax</th>
                  <th className="num">State/UT tax</th>
                  <th className="num">Tax payable</th>
                  <th className="num">Recorded paid</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {summary.quarters.map((q) => (
                  <tr key={q.quarter}>
                    <td className="cmp08-desc">Q{q.quarter} · {q.quarter_label}</td>
                    <td className="num" data-label="Outward value">{money(q.outward_value)}</td>
                    <td className="num" data-label="Of which exempt">{money(q.exempt_value)}</td>
                    <td className="num" data-label="Central tax">{money(q.central_tax)}</td>
                    <td className="num" data-label="State/UT tax">{money(q.state_tax)}</td>
                    <td className="num" data-label="Tax payable">{money(q.tax)}</td>
                    <td className="num" data-label="Recorded paid">{q.filing.tax_paid != null ? money(q.filing.tax_paid) : <span className="field-hint">not recorded</span>}</td>
                    <td data-label="Status"><StatusBadge filing={q.filing} overdue={q.overdue} beforeScheme={q.before_scheme} /></td>
                  </tr>
                ))}
                <tr className="cmp08-row--total">
                  <td className="cmp08-desc">Total</td>
                  <td className="num" data-label="Outward value">{money(summary.outward_value)}</td>
                  <td className="num" data-label="Of which exempt">{money(summary.exempt_value)}</td>
                  <td className="num" data-label="Central tax">{money(summary.central_tax)}</td>
                  <td className="num" data-label="State/UT tax">{money(summary.state_tax)}</td>
                  <td className="num" data-label="Tax payable">{money(summary.tax)}</td>
                  <td className="num" data-label="Recorded paid">{money(summary.tax_paid)}</td>
                  <td className="cmp08-empty" />
                </tr>
              </tbody>
            </table>
          </div>
          <p className="section-copy">
            Purchases for Table 4: {summary.purchases.registered_count} bills from registered suppliers worth{' '}
            {money(summary.purchases.registered_value)}, {summary.purchases.unregistered_count} from unregistered suppliers worth{' '}
            {money(summary.purchases.unregistered_value)}. Inward supplies under reverse charge are{' '}
            <span className="cmp08-untracked">{NOT_TRACKED.toLowerCase()}</span>.
          </p>
          <ul className="worksheet-limits">{summary.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="field-hint">{summary.disclaimer}</p>
        </article>
      </section>
      <FilingPanel
        key={summary.financial_year_start}
        title={`GSTR-4 filing · FY ${summary.financial_year_label}`}
        filing={summary.filing}
        suggestedTax={null}
        save={(body) => saveGstr4Filing(summary.financial_year_start, body)}
        onSaved={onSaved}
      />
    </>
  );
}
