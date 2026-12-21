import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import ModalCloseButton from '../../../components/ModalCloseButton';
import GstinInput from '../../../components/GstinInput';
import { useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../../../api/client';
import type { LedgerCreate } from '../../../types/api';
import { useEscapeClose } from '../../../hooks/useEscapeClose';
import { useDialogFocus } from '../../../hooks/useDialogFocus';
import { invoiceQueryKeys } from '../../../features/invoices/queryKeys';
import { useInvoiceComposerStore } from '../../../store/useInvoiceComposerStore';
import { counterpartyFor, type Counterparty } from '../counterparty';
import { findLedgerByGstin, hasLedgerDetails, isDuplicateGstinError, type ExistingGstinLedger } from '../../../utils/ledgerQuickCreate';
import { GSTIN_LENGTH, gstinError } from '../../../utils/gstin';
import {
  applyOpeningBalanceSide,
  openingBalanceMagnitude,
  parseOpeningBalanceInput,
  type OpeningBalanceSide,
} from '../../../utils/openingBalance';

function createInitialLedgerForm(): LedgerCreate {
  return {
    name: '',
    address: '',
    gst: '',
    pan: '',
    party_type: null,
    opening_balance: null,
    phone_number: '',
    email: '',
    website: '',
    bank_name: '',
    branch_name: '',
    account_name: '',
    account_number: '',
    ifsc_code: '',
  };
}

export function LedgerQuickCreateGstinField({ value, touched, duplicate, counterparty, inputRef, onChange, onBlur, onUse, submitting }: {
  value: string;
  touched: boolean;
  /** Undefined before a duplicate response; null when its owner cannot be found. */
  duplicate?: ExistingGstinLedger | null;
  counterparty: Counterparty;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (value: string) => void;
  onBlur: () => void;
  onUse: (ledger: ExistingGstinLedger) => void;
  submitting: boolean;
}) {
  const invalid = (touched || value.length >= GSTIN_LENGTH) && gstinError(value);
  const message = invalid
    ? 'Enter the 15-character GSTIN, like 27ABCDE1234F1Z0, or leave it blank.'
    : duplicate !== undefined
      ? duplicate?.name
        ? `${duplicate.name} already has this GSTIN.`
        : `A ${counterparty.noun} with this GSTIN already exists. Search for it in the ${counterparty.label} field.`
      : null;
  return (
    <div className="field">
      <label htmlFor="modal-ledger-gst">GSTIN (optional)</label>
      <GstinInput
        ref={inputRef}
        id="modal-ledger-gst"
        className="input"
        value={value}
        onValueChange={onChange}
        onBlur={onBlur}
        placeholder="27ABCDE1234F1Z0"
        aria-invalid={Boolean(message) || undefined}
        aria-describedby={message ? 'modal-ledger-gst-error' : undefined}
      />
      {message ? (
        <small id="modal-ledger-gst-error" className="field-error field-error--block" role="alert">{message}</small>
      ) : (
        <small className="field-hint">Only for business {counterparty.noun}s. Leave blank for walk-in {counterparty.noun}s.</small>
      )}
      {!invalid && duplicate && (
        <button type="button" className="button button--ghost button--small ledger-quick-create__use-existing" disabled={submitting} onClick={() => onUse(duplicate)}>
          Use {duplicate.name || counterparty.noun}
        </button>
      )}
    </div>
  );
}

export default function LedgerQuickCreateModal({ voucherType = 'sales' }: { voucherType?: string }) {
  const queryClient = useQueryClient();
  const showLedgerCreateModal = useInvoiceComposerStore((state) => state.showLedgerCreateModal);
  const closeLedgerCreateModal = useInvoiceComposerStore((state) => state.closeLedgerCreateModal);
  const ledgerCreateName = useInvoiceComposerStore((state) => state.ledgerCreateName);
  const setSelectedLedgerId = useInvoiceComposerStore((state) => state.setSelectedLedgerId);
  const setFeedbackSuccess = useInvoiceComposerStore((state) => state.setFeedbackSuccess);
  const [ledgerForm, setLedgerForm] = useState<LedgerCreate>(createInitialLedgerForm());
  const [ledgerOpeningBalanceSide, setLedgerOpeningBalanceSide] = useState<OpeningBalanceSide>('debit');
  const [ledgerSubmitting, setLedgerSubmitting] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [nameError, setNameError] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [gstTouched, setGstTouched] = useState(false);
  const [duplicateGstin, setDuplicateGstin] = useState<{ gst: string; ledger: ExistingGstinLedger | null } | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const gstInput = useRef<HTMLInputElement>(null);
  const currentGst = useRef(ledgerForm.gst);
  const counterparty = counterpartyFor(voucherType);
  const detailsExpanded = detailsOpen || hasLedgerDetails(ledgerForm);

  useEscapeClose(() => {
    if (showLedgerCreateModal && !ledgerSubmitting) {
      closeLedgerCreateModal();
    }
  });

  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef, { initialFocus: nameInput, active: showLedgerCreateModal });

  /* "Create customer" in the Customer box opens the sheet with the typed name
     filled in and the cursor after it, so typing carries on. */
  useEffect(() => {
    if (!showLedgerCreateModal || !ledgerCreateName) return;
    setLedgerForm((form) => ({ ...form, name: ledgerCreateName }));
    const frame = requestAnimationFrame(() => {
      const input = nameInput.current;
      if (input && document.activeElement === input) input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [showLedgerCreateModal, ledgerCreateName]);

  function resetForm() {
    setLedgerForm(createInitialLedgerForm());
    currentGst.current = '';
    setLedgerOpeningBalanceSide('debit');
    setDetailsOpen(false);
    setNameError(false);
    setGstTouched(false);
    setDuplicateGstin(null);
    setSubmitError('');
  }

  function useExistingLedger(ledger: ExistingGstinLedger) {
    setSelectedLedgerId(String(ledger.id));
    resetForm();
    closeLedgerCreateModal();
    setFeedbackSuccess(`${ledger.name || counterparty.label} selected for this bill.`);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ledgerSubmitting) return;
    setSubmitError('');
    if (!ledgerForm.name.trim()) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    setNameError(false);
    if (gstinError(ledgerForm.gst)) {
      setGstTouched(true);
      gstInput.current?.focus();
      return;
    }

    try {
      setLedgerSubmitting(true);
      setSubmitError('');
      setNameError(false);
      setDuplicateGstin(null);

      const payload: LedgerCreate = {
        name: ledgerForm.name.trim(),
        address: ledgerForm.address.trim(),
        gst: ledgerForm.gst.trim().toUpperCase(),
        pan: ledgerForm.pan.trim().toUpperCase(),
        party_type: ledgerForm.party_type,
        opening_balance: ledgerForm.opening_balance,
        phone_number: ledgerForm.phone_number.trim(),
        email: ledgerForm.email.trim(),
        website: ledgerForm.website.trim(),
        bank_name: ledgerForm.bank_name.trim(),
        branch_name: ledgerForm.branch_name.trim(),
        account_name: ledgerForm.account_name.trim(),
        account_number: ledgerForm.account_number.trim(),
        ifsc_code: ledgerForm.ifsc_code.trim().toUpperCase(),
      };

      const response = await api.post<{ id: number }>('/ledgers/', payload);
      setSelectedLedgerId(String(response.data.id));
      resetForm();
      closeLedgerCreateModal();
      setFeedbackSuccess(`${counterparty.label} added and selected for this bill.`);
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    } catch (err) {
      if (isDuplicateGstinError(err, ledgerForm.gst)) {
        const ledger = await findLedgerByGstin(ledgerForm.gst);
        // A lookup for an earlier value must not offer the wrong customer after editing.
        if (currentGst.current === ledgerForm.gst) {
          setDuplicateGstin({ gst: ledgerForm.gst, ledger });
          gstInput.current?.focus();
        }
      } else {
        setSubmitError(getApiErrorMessage(err, `Unable to add ${counterparty.noun}`)
          .replace(/\bledger\b/gi, counterparty.noun).replace(/\bGST\b/g, 'GSTIN'));
      }
    } finally {
      setLedgerSubmitting(false);
    }
  }

  if (!showLedgerCreateModal) {
    return null;
  }

  return (
    <div className="modal-overlay ledger-quick-create" role="dialog" aria-modal="true" aria-labelledby="ledger-modal-title">
      <div ref={panelRef} tabIndex={-1} className="modal-panel ledger-quick-create__panel" style={{ outline: 'none' }}>
        <div className="panel__header">
          <div>
            <h2 id="ledger-modal-title" className="nav-panel__title">Add {counterparty.noun}</h2>
          </div>
          <div className="panel__header-actions">
            <ModalCloseButton onClick={closeLedgerCreateModal} label={`Close add ${counterparty.noun}`} disabled={ledgerSubmitting} />
          </div>
        </div>

        <form id="ledger-quick-create-form" className="stack ledger-quick-create__form" noValidate onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="modal-ledger-name">{counterparty.label} name *</label>
            <input
              ref={nameInput}
              id="modal-ledger-name"
              className="input"
              value={ledgerForm.name}
              onChange={(event) => {
                setLedgerForm((current) => ({ ...current, name: event.target.value }));
                setNameError(false);
              }}
              onInvalid={(event) => {
                event.preventDefault();
                setNameError(true);
                nameInput.current?.focus();
              }}
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? 'modal-ledger-name-error' : undefined}
              placeholder="e.g. Ramesh Kumar or Sharma Traders"
              autoFocus
              required
            />
            {nameError && <small id="modal-ledger-name-error" className="field-error">Enter the {counterparty.noun}'s name</small>}
          </div>
          <div className="field">
            <label htmlFor="modal-ledger-phone">Phone (optional)</label>
            <input
              id="modal-ledger-phone"
              className="input"
              type="tel"
              inputMode="tel"
              value={ledgerForm.phone_number}
              onChange={(event) => setLedgerForm((current) => ({ ...current, phone_number: event.target.value }))}
              placeholder="98765 43210"
            />
            <small className="field-hint">For WhatsApp bills and payment reminders</small>
          </div>
          <LedgerQuickCreateGstinField
            inputRef={gstInput}
            value={ledgerForm.gst}
            touched={gstTouched}
            duplicate={duplicateGstin?.gst === ledgerForm.gst ? duplicateGstin.ledger : undefined}
            counterparty={counterparty}
            submitting={ledgerSubmitting}
            onChange={(gst) => {
              currentGst.current = gst;
              setLedgerForm((current) => ({ ...current, gst }));
              setDuplicateGstin(null);
            }}
            onBlur={() => setGstTouched(true)}
            onUse={useExistingLedger}
          />
          <button
            type="button"
            className="button button--ghost ledger-quick-create__toggle"
            aria-expanded={detailsExpanded}
            aria-controls="ledger-quick-create-details"
            onClick={() => setDetailsOpen(!detailsExpanded)}
          >
            <span>More details {detailsExpanded ? '▴' : '▾'}</span>
            <small>Address, email, old balance, bank</small>
          </button>
          <div id="ledger-quick-create-details" className="stack ledger-quick-create__details" hidden={!detailsExpanded}>
            <div className="field">
              <label htmlFor="modal-ledger-address">Address</label>
              <textarea
                id="modal-ledger-address"
                className="textarea"
                value={ledgerForm.address}
                onChange={(event) => setLedgerForm((current) => ({ ...current, address: event.target.value }))}
                placeholder="12 MG Road, Pune, Maharashtra 411001"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-email">Email</label>
              <input
                id="modal-ledger-email"
                className="input"
                value={ledgerForm.email}
                onChange={(event) => setLedgerForm((current) => ({ ...current, email: event.target.value }))}
                placeholder="accounts@example.com"
              />
            </div>
            <div className="field field--full">
              <label htmlFor="modal-ledger-opening-balance">Old balance (udhaar)</label>
              <div className="opening-balance-group">
                <div className="opening-balance-group__amount">
                  <input
                    id="modal-ledger-opening-balance"
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={openingBalanceMagnitude(ledgerForm.opening_balance) ?? ''}
                    onChange={(event) =>
                      setLedgerForm((current) => ({
                        ...current,
                        opening_balance: parseOpeningBalanceInput(event.target.value, ledgerOpeningBalanceSide),
                      }))
                    }
                    placeholder="0.00"
                  />
                </div>
                <div className="opening-balance-group__type">
                  <label htmlFor="modal-ledger-opening-balance-side">Who owes whom?</label>
                  <select
                    id="modal-ledger-opening-balance-side"
                    className="select"
                    value={ledgerOpeningBalanceSide}
                    onChange={(event) => {
                      const nextSide = event.target.value as OpeningBalanceSide;
                      setLedgerOpeningBalanceSide(nextSide);
                      setLedgerForm((current) => ({
                        ...current,
                        opening_balance: applyOpeningBalanceSide(current.opening_balance, nextSide),
                      }));
                    }}
                  >
                    <option value="debit">They owe me</option>
                    <option value="credit">I owe them</option>
                  </select>
                </div>
              </div>
              <small className="field-hint">Leave blank if there is no old balance.</small>
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-website">Website</label>
              <input
                id="modal-ledger-website"
                className="input"
                value={ledgerForm.website}
                onChange={(event) => setLedgerForm((current) => ({ ...current, website: event.target.value }))}
                placeholder="https://www.example.com"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-bank-name">Bank name</label>
              <input
                id="modal-ledger-bank-name"
                className="input"
                value={ledgerForm.bank_name}
                onChange={(event) => setLedgerForm((current) => ({ ...current, bank_name: event.target.value }))}
                placeholder="HDFC Bank"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-branch-name">Branch</label>
              <input
                id="modal-ledger-branch-name"
                className="input"
                value={ledgerForm.branch_name}
                onChange={(event) => setLedgerForm((current) => ({ ...current, branch_name: event.target.value }))}
                placeholder="Bandra West"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-account-name">Account holder</label>
              <input
                id="modal-ledger-account-name"
                className="input"
                value={ledgerForm.account_name}
                onChange={(event) => setLedgerForm((current) => ({ ...current, account_name: event.target.value }))}
                placeholder="Sharma Traders"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-account-number">Account number</label>
              <input
                id="modal-ledger-account-number"
                className="input"
                value={ledgerForm.account_number}
                onChange={(event) => setLedgerForm((current) => ({ ...current, account_number: event.target.value }))}
                placeholder="123456789012"
              />
            </div>
            <div className="field">
              <label htmlFor="modal-ledger-ifsc">IFSC</label>
              <input
                id="modal-ledger-ifsc"
                className="input"
                value={ledgerForm.ifsc_code}
                onChange={(event) => setLedgerForm((current) => ({ ...current, ifsc_code: event.target.value }))}
                placeholder="HDFC0001234"
              />
            </div>
          </div>
        </form>
        <div className="ledger-quick-create__footer">
          {submitError && <p className="field-error" role="alert">{submitError}</p>}
          <button
            type="submit"
            form="ledger-quick-create-form"
            data-tour="save-customer"
            className="button button--primary"
            disabled={ledgerSubmitting}
          >
            {ledgerSubmitting ? 'Saving…' : `Save ${counterparty.noun}`}
          </button>
        </div>
      </div>
    </div>
  );
}
