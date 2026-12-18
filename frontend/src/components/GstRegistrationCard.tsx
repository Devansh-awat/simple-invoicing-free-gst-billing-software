import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getApiErrorMessage } from '../api/client';
import ConfirmDialog from './ConfirmDialog';
import { fetchCategories, saveGstRegistration } from '../features/composition/api';
import { CATEGORY_LABELS, COMPOSITION_DECLARATION, DEFAULT_RATES, formatRate } from '../features/composition/composition';
import {
  EARLIEST_SCHEME_DATE,
  isRegistrationDirty,
  rateHint,
  registrationError,
  registrationFormFrom,
  registrationPayload,
  switchWarning,
  type RegistrationForm,
} from '../features/composition/registration';
import type { CompanyProfile, CompositionCategory } from '../types/api';

/**
 * Settings → Company: regular dealer or composition scheme.
 *
 * Saved on its own (PUT /company/gst-registration), not with the company form,
 * because switching changes every new document and deserves its own confirm.
 */
export default function GstRegistrationCard({
  company,
  savedGstin,
  canEdit,
}: {
  company: CompanyProfile | null;
  savedGstin: string;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const categories = useQuery({ queryKey: ['composition', 'categories'], queryFn: fetchCategories, staleTime: Infinity });
  const [form, setForm] = useState<RegistrationForm>(() => registrationFormFrom(company));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setForm(registrationFormFrom(company));
  }, [company]);

  const savedType = company?.gst_registration_type === 'composition' ? 'composition' : 'regular';
  const dirty = isRegistrationDirty(form, company);
  const problem = registrationError(form, savedGstin);
  const info = categories.data?.find((c) => c.key === form.category);
  const defaultRate = form.category ? info?.default_rate ?? DEFAULT_RATES[form.category] : null;

  async function save() {
    setConfirming(false);
    setSaving(true);
    setMessage(null);
    try {
      await saveGstRegistration(registrationPayload(form));
      await queryClient.invalidateQueries({ queryKey: ['company-setup-required'] });
      await queryClient.invalidateQueries({ queryKey: ['company', 'profile'] });
      setMessage({ kind: 'ok', text: 'GST registration saved.' });
    } catch (error) {
      setMessage({ kind: 'error', text: getApiErrorMessage(error, 'Could not save the GST registration') });
    } finally {
      setSaving(false);
    }
  }

  function onSave() {
    if (problem) return;
    if (form.type !== savedType) setConfirming(true);
    else void save();
  }

  return (
    <div className="panel" id="gst-registration">
      <div className="panel__header">
        <div>
          <p className="eyebrow">GST registration</p>
          <h3 className="nav-panel__title">Regular dealer or composition scheme</h3>
        </div>
        {savedType === 'composition' ? <span className="scheme-pill">Composition scheme</span> : null}
      </div>

      <fieldset className="field-grid" style={{ border: 0, padding: 0, margin: 0 }} disabled={!canEdit || saving}>
        <legend className="sr-only">GST registration type</legend>
        <label className="choice-option field--full">
          <input
            type="radio"
            name="gst-registration-type"
            checked={form.type === 'regular'}
            onChange={() => setForm((f) => ({ ...f, type: 'regular' }))}
          />
          <span>
            <strong>Regular</strong>
            <small className="field-hint" style={{ display: 'block' }}>
              Tax invoices with GST, input tax credit on purchases, GSTR-1 and GSTR-3B.
            </small>
          </span>
        </label>
        <label className="choice-option field--full">
          <input
            type="radio"
            name="gst-registration-type"
            checked={form.type === 'composition'}
            onChange={() => setForm((f) => ({ ...f, type: 'composition' }))}
          />
          <span>
            <strong>Composition scheme (section 10)</strong>
            <small className="field-hint" style={{ display: 'block' }}>
              Bills of Supply with no GST, a flat rate on turnover paid from your own pocket, no input tax credit,
              CMP-08 every quarter and GSTR-4 once a year.
            </small>
          </span>
        </label>

        {form.type === 'composition' ? (
          <>
            <div className="field">
              <label htmlFor="composition-category">What does the business do?</label>
              <select
                id="composition-category"
                className="input"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as CompositionCategory | '', rate: '' }))}
              >
                <option value="">Choose…</option>
                {(Object.keys(CATEGORY_LABELS) as CompositionCategory[]).map((key) => (
                  <option key={key} value={key}>
                    {categories.data?.find((c) => c.key === key)?.label ?? CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
              {info ? <small className="field-hint">{info.turnover_limit_note}</small> : null}
            </div>

            <div className="field">
              <label htmlFor="composition-rate">Composition rate (%)</label>
              <input
                id="composition-rate"
                className="input"
                type="number"
                min={0}
                max={28}
                step={0.01}
                inputMode="decimal"
                placeholder={defaultRate != null ? `${formatRate(defaultRate)} (default)` : ''}
                value={form.rate}
                onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))}
                disabled={!form.category}
              />
              <small className="field-hint">
                {defaultRate != null
                  ? `Total of CGST + SGST, split half and half. Leave blank for the current rate of ${formatRate(defaultRate)}%${
                      info ? ` on ${info.tax_base === 'taxable' ? 'taxable supplies' : 'turnover in the state'}` : ''
                    }. Change it only if the GST Council changes the rate.`
                  : 'Pick a category first.'}
                {info?.source ? ` Source: ${info.source}.` : ''}
              </small>
              {rateHint(form.rate) ? <small className="field-warning">{rateHint(form.rate)}</small> : null}
            </div>

            <div className="field">
              <label htmlFor="composition-since">Composition scheme from</label>
              <input
                id="composition-since"
                className="input"
                type="date"
                required
                min={EARLIEST_SCHEME_DATE}
                value={form.since}
                onChange={(e) => setForm((f) => ({ ...f, since: e.target.value }))}
              />
              <small className="field-hint">
                The date on your GST registration (or the CMP-02 approval). Quarters before it are not counted for
                CMP-08 or GSTR-4.
              </small>
            </div>

            <div className="field field--full">
              <div className="scheme-note">
                <div>
                  <p>
                    Every sale becomes a <strong>Bill of Supply</strong> titled as such, with no GST on it, and carries
                    the declaration: <em>“{COMPOSITION_DECLARATION}”</em>.
                  </p>
                  <p>
                    You can only sell within your state, cannot claim input tax credit, and file CMP-08 and GSTR-4
                    instead of GSTR-1 and GSTR-3B. See{' '}
                    <a href="https://guide.gstbill.in/settings/composition-scheme" target="_blank" rel="noreferrer">
                      the composition scheme guide
                    </a>
                    {savedType === 'composition' ? (
                      <>
                        {' '}or open <Link to="/composition-returns">CMP-08 &amp; GSTR-4</Link>
                      </>
                    ) : null}
                    .
                  </p>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </fieldset>

      {problem && dirty ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      {message ? (
        <p className={message.kind === 'ok' ? 'field-hint' : 'field-error'} role="status">
          {message.text}
        </p>
      ) : null}
      {!canEdit ? <p className="field-hint">Only an admin or manager can change the GST registration.</p> : null}

      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
        <button type="button" className="button button--primary" onClick={onSave} disabled={!canEdit || !dirty || saving || problem != null}>
          {saving ? 'Saving…' : 'Save GST registration'}
        </button>
        {dirty ? (
          <button type="button" className="button button--ghost" onClick={() => setForm(registrationFormFrom(company))} disabled={saving}>
            Undo
          </button>
        ) : null}
      </div>

      {confirming ? (
        <ConfirmDialog
          title={form.type === 'composition' ? 'Switch to the composition scheme?' : 'Switch to regular GST?'}
          message={switchWarning(savedType, form.type)}
          confirmText="Switch"
          onConfirm={() => void save()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}
