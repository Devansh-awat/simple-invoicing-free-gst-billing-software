import { useEffect, useRef, useState, type FormEvent } from 'react';
import ModalCloseButton from '../../../components/ModalCloseButton';
import { useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../../../api/client';
import { useEscapeClose } from '../../../hooks/useEscapeClose';
import { useDialogFocus } from '../../../hooks/useDialogFocus';
import { busyClass, createSubmitGuard, isConnectionOrServerError, SAVE_FAILED_MESSAGE } from '../../../utils/saveFeedback';
import { invoiceQueryKeys } from '../../../features/invoices/queryKeys';
import { useInvoiceComposerStore } from '../../../store/useInvoiceComposerStore';
import type { Product } from '../../../types/api';
import type { ProductFormState } from '../types';
import GstRateSelect from '../../catalogue/GstRateSelect';
import {
  NO_STOCK_SAVED_NOTE,
  NO_STOCK_WARNING,
  HSN_SKIP_LABEL,
  hsnProblem,
  hsnSavedNote,
  shownHsnError,
  plainProductError,
  productFieldProblems,
  revealFieldError,
  shownFieldErrors,
  startsWithNoStock,
  stockTypedProblem,
  type ProductFieldKey,
} from '../../catalogue/productFormRules';
import { createProductFormTracker } from './productFormEvents';

type ProductQuickCreateModalProps = {
  /**
   * Whether a new product starts with stock counting on: true once the company
   * counts stock for any product (countsStockByDefault). Off for a new company,
   * whose first counted product with 0 in stock would refuse the first invoice.
   */
  countsStockByDefault: boolean;
  /**
   * Shows "Allow decimal quantity" and "Track serial numbers / IMEI". Off until
   * the business has its first invoice (#1267), because a new user who ticks
   * serials cannot bill the product without serial stock. Purchases keep them.
   */
  showSerialAndDecimalOptions: boolean;
};

/** The advanced rows show once the business has an invoice (not while that is loading) or on a purchase. */
export function serialAndDecimalOptionsVisible(companyHasInvoice: boolean | undefined, voucherType: string): boolean {
  return companyHasInvoice === true || voucherType === 'purchase';
}

const UNIT_OPTIONS = ['Pieces', 'Kg', 'g', 'm', 'l', 'Ounce'];
const CUSTOM_UNIT_VALUE = '__custom__';

function RequiredMark() {
  return <span className="required-mark" aria-hidden="true" title="Required">*</span>;
}

export function SerialTrackingHint({ tracked }: { tracked: boolean }) {
  return (
    <>
      {tracked ? (
        <small className="field-warning" role="status">
          You can&apos;t bill this product until you add its serial numbers (on a purchase entry, or with Update stock). Leave this off to bill it now.
        </small>
      ) : null}
      <small className="field-hint">
        Each unit gets its own IMEI or serial number — for phones, appliances, anything with a warranty.
        {!tracked ? ' Receive the units on a purchase entry once the product is saved.' : ''}
      </small>
    </>
  );
}

/* Serial tracking is asked for here and nowhere else in the composer, so it
   rides along locally rather than widening the shared form state. */

function createInitialProductForm(countsStock: boolean): ProductFormState {
  return { name: '', sku: '', hsn_sac: '', price: '', gst_rate: '', unit: 'Pieces', allow_decimal: false, maintain_inventory: countsStock, track_serials: false, initial_quantity: '' };
}

/* What the sheet's form holds each time it opens. It keeps what was typed when
   it was closed without saving, but when serials and decimals are hidden (a
   business with no invoice yet) both are cleared: a box ticked on a purchase
   quick-add must not be saved from a sales one where the user can't see it. */
export function productFormOnOpen(form: ProductFormState, countsStockByDefault: boolean, showSerialAndDecimalOptions: boolean): ProductFormState {
  if (!showSerialAndDecimalOptions) {
    return { ...form, track_serials: false, allow_decimal: false, maintain_inventory: countsStockByDefault };
  }
  return { ...form, maintain_inventory: countsStockByDefault || form.track_serials };
}

/**
 * The sheet opened from a bill line starts with what the line already has: the
 * typed name and, since #1297, the price typed on the line. An empty name
 * leaves the form's name. Opened from a line, the price is always that line's,
 * even empty, so a price from an earlier line never stays; opened elsewhere,
 * the price is left as it was. GST % is never filled in: no silent default.
 */
export function productFormFromLine(form: ProductFormState, name: string, price: string, fromLine: boolean): ProductFormState {
  return {
    ...form,
    ...(name ? { name } : {}),
    ...(fromLine ? { price: price.trim() } : {}),
  };
}

export default function ProductQuickCreateModal({ countsStockByDefault, showSerialAndDecimalOptions }: ProductQuickCreateModalProps) {
  const queryClient = useQueryClient();
  const showProductCreateModal = useInvoiceComposerStore((state) => state.showProductCreateModal);
  const closeProductCreateModal = useInvoiceComposerStore((state) => state.closeProductCreateModal);
  const setFeedbackError = useInvoiceComposerStore((state) => state.setFeedbackError);
  const setFeedbackSuccess = useInvoiceComposerStore((state) => state.setFeedbackSuccess);
  const productCreateName = useInvoiceComposerStore((state) => state.productCreateName);
  const productCreatePrice = useInvoiceComposerStore((state) => state.productCreatePrice);
  const productCreateFromLine = useInvoiceComposerStore((state) => state.productCreateLineId !== null);
  const setCreatedProduct = useInvoiceComposerStore((state) => state.setCreatedProduct);
  const [productForm, setProductForm] = useState<ProductFormState>(() => createInitialProductForm(countsStockByDefault));
  const [productSubmitting, setProductSubmitting] = useState(false);
  // Claimed before the first await, so a second tap cannot create a second
  // product. Released when the sheet opens again, never on the success path.
  const [submitGuard] = useState(createSubmitGuard);
  // A network failure or a 5xx, shown under Save with the typed values kept.
  const [saveFailed, setSaveFailed] = useState(false);
  // Opens, refused Save presses and give-ups, for issue 1853. Field names only.
  const [tracker] = useState(() => createProductFormTracker());

  useEffect(() => {
    if (showProductCreateModal) {
      tracker.opened();
    } else {
      tracker.closed();
    }
  }, [showProductCreateModal, tracker]);

  useEffect(() => {
    if (showProductCreateModal) {
      setProductForm((form) => productFormFromLine(form, productCreateName, productCreatePrice, productCreateFromLine));
    }
  }, [showProductCreateModal, productCreateName, productCreatePrice, productCreateFromLine]);

  /* Set on opening only, so a later change to the product list never flips the
     box under the user's hand. */
  useEffect(() => {
    if (showProductCreateModal) {
      submitGuard.release();
      setSaveFailed(false);
      setHsnRefused(false);
      setOpeningStockBadInput(false);
      setProductForm((form) => productFormOnOpen(form, countsStockByDefault, showSerialAndDecimalOptions));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProductCreateModal]);

  /* Stock is only counted here for a plain tracked product: serials are received
     on a purchase entry, and an untracked product has no stock to open with. */
  const [openingStockBadInput, setOpeningStockBadInput] = useState(false);
  const asksOpeningStock = productForm.maintain_inventory && !productForm.track_serials;
  const stockTypedErr = asksOpeningStock
    ? stockTypedProblem(productForm.initial_quantity, openingStockBadInput)
    : '';
  const openingQuantity = asksOpeningStock && !stockTypedErr ? Number(productForm.initial_quantity || 0) : 0;
  /* Opening stock starts empty, not 0, and must be answered while stock is
     tracked: a prefilled 0 got saved unnoticed, and the first invoice then
     failed on stock. 0 stays allowed, with the warning. */
  const openingStockAnswered = productForm.initial_quantity.trim() !== '';
  const noOpeningStock =
    openingStockAnswered &&
    !stockTypedErr &&
    !productForm.track_serials &&
    startsWithNoStock(productForm.maintain_inventory, openingQuantity);
  // The fields a save was refused for, and the id to bring into view after that render.
  const [flagged, setFlagged] = useState<ProductFieldKey[]>([]);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  // A save was refused for the HSN/SAC code; cleared as soon as the code is edited (#1440).
  const [hsnRefused, setHsnRefused] = useState(false);
  const hsnError = shownHsnError(hsnRefused, productForm.hsn_sac);
  const fieldProblems = productFieldProblems({
    name: productForm.name,
    price: productForm.price,
    gstRate: productForm.gst_rate,
    priceNoun: 'unit price',
    stockMissing: asksOpeningStock && !openingStockAnswered && !stockTypedErr,
  });
  const fieldErrors = shownFieldErrors(flagged, fieldProblems);
  const FIELD_IDS: Record<ProductFieldKey, string> = {
    name: 'modal-product-name',
    price: 'modal-product-price',
    gst: 'modal-product-gst-rate',
    stock: 'modal-product-opening-stock',
  };
  const errorProps = (key: ProductFieldKey) => {
    const active = key === 'stock' ? Boolean(stockTypedErr || fieldErrors.stock) : Boolean(fieldErrors[key]);
    return active ? { 'aria-invalid': true as const, 'aria-describedby': `${FIELD_IDS[key]}-error` } : {};
  };
  const fieldError = (key: ProductFieldKey) =>
    fieldErrors[key] ? (
      <p className="field-error field-error--block" id={`${FIELD_IDS[key]}-error`} role="alert">
        {fieldErrors[key]}
      </p>
    ) : null;

  useEffect(() => {
    if (reveal) revealFieldError(reveal.id);
  }, [reveal]);

  /* Close button and Escape. A save on its way is not a give-up: it may still succeed. */
  function closeWithoutSaving() {
    if (!submitGuard.busy) tracker.abandoned(productForm);
    closeProductCreateModal();
  }

  useEscapeClose(() => {
    if (showProductCreateModal) {
      closeWithoutSaving();
    }
  });

  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef, { active: showProductCreateModal });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return save();
  }

  /* `hsnOverride` is the code to send in place of the typed one: "Save without
     HSN code" passes '' because the state it just cleared is not read yet. */
  async function save(hsnOverride?: string) {
    if (submitGuard.busy) return;
    const hsnCode = hsnOverride ?? productForm.hsn_sac;
    setSaveFailed(false);

    const missing = Object.keys(fieldProblems) as ProductFieldKey[];
    if (missing.length > 0) {
      setFlagged(missing);
      setFeedbackError('');
      setReveal({ id: FIELD_IDS[missing[0]] });
      tracker.refused('missing_fields', missing);
      return;
    }
    setFlagged([]);

    if (stockTypedErr) {
      setFeedbackError('');
      setReveal({ id: FIELD_IDS.stock });
      tracker.refused('opening_stock', ['stock']);
      return;
    }

    if (hsnProblem(hsnCode)) {
      // Said under the HSN field, not as a pop-up the owner has to match to a field.
      setFeedbackError('');
      setHsnRefused(true);
      setReveal({ id: 'modal-product-hsn-sac' });
      tracker.refused('hsn', ['hsn']);
      return;
    }
    setHsnRefused(false);
    if (asksOpeningStock && (Number.isNaN(openingQuantity) || openingQuantity < 0)) {
      setFeedbackError('Opening stock cannot be negative.');
      tracker.refused('negative_stock', ['stock']);
      return;
    }

    if (!submitGuard.claim()) return;
    try {
      setProductSubmitting(true);
      setFeedbackError('');

      const payload = {
        name: productForm.name.trim(),
        sku: productForm.sku.trim().toUpperCase(),
        hsn_sac: hsnCode.trim(),
        price: Number(productForm.price),
        gst_rate: Number(productForm.gst_rate),
        unit: productForm.unit.trim() || 'Pieces',
        allow_decimal: productForm.allow_decimal,
        maintain_inventory: productForm.maintain_inventory,
        track_serials: productForm.track_serials,
        initial_quantity: openingQuantity,
      };

      const created = await api.post<Product>('/products/', payload);
      tracker.saved();
      setProductForm(createInitialProductForm(countsStockByDefault));
      closeProductCreateModal();
      const notes = [hsnSavedNote(hsnCode, created.data.hsn_warning), noOpeningStock ? NO_STOCK_SAVED_NOTE : null].filter(Boolean);
      setCreatedProduct(created.data);
      setFeedbackSuccess(`Product created and added to the invoice.${notes.length ? ` ${notes.join(' ')}` : ''}`);
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.products });
    } catch (err) {
      submitGuard.release();
      if (isConnectionOrServerError(err)) {
        setSaveFailed(true);
      } else {
        setFeedbackError(plainProductError(getApiErrorMessage(err, 'Unable to create product')));
        tracker.refused('server', []);
      }
    } finally {
      setProductSubmitting(false);
    }
  }

  if (!showProductCreateModal) {
    return null;
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
      <div ref={panelRef} tabIndex={-1} className="modal-panel" style={{ outline: 'none' }}>
        <div className="panel__header">
          <div>
            <p className="eyebrow">Quick add</p>
            <h2 id="product-modal-title" className="nav-panel__title">Create product</h2>
          </div>
          {/* Save sits in the pinned header so it is visible at any scroll depth,
              and the walkthrough can always highlight it. */}
          <div className="panel__header-actions">
            <button
              type="submit"
              form="product-quick-create-form"
              data-tour="save-product"
              className={`button button--primary${busyClass(productSubmitting)}`}
              disabled={productSubmitting}
              aria-busy={productSubmitting || undefined}
              aria-describedby={saveFailed ? 'product-quick-create-save-failed' : undefined}
              title="Save product"
              aria-label="Save product"
            >
              {productSubmitting ? 'Saving…' : 'Save'}
            </button>
            <ModalCloseButton onClick={closeWithoutSaving} label="Close create product" disabled={productSubmitting} />
          </div>
        </div>
        {saveFailed ? (
          <p className="field-error save-failed" id="product-quick-create-save-failed" role="alert">{SAVE_FAILED_MESSAGE}</p>
        ) : null}

        <form id="product-quick-create-form" className="stack" onSubmit={handleSubmit} noValidate>
          {/* Nothing can be changed while the save is on its way. */}
          <fieldset className="fieldset-contents" disabled={productSubmitting}>
          <div className="field">
            <label htmlFor="modal-product-name">Product name <RequiredMark /></label>
            <input
              id="modal-product-name"
              className="input"
              value={productForm.name}
              onChange={(event) => setProductForm((current) => ({ ...current, name: event.target.value }))}
              placeholder="e.g., Widget Pro"
              required
              {...errorProps('name')}
            />
            {fieldError('name')}
          </div>
          <div className="field">
            <label htmlFor="modal-product-sku">SKU (optional)</label>
            <input
              id="modal-product-sku"
              className="input"
              value={productForm.sku}
              onChange={(event) => setProductForm((current) => ({ ...current, sku: event.target.value }))}
              placeholder="Leave blank to make one from the name"
            />
          </div>
          <div className="field">
            <label htmlFor="modal-product-hsn-sac">HSN / SAC code (optional)</label>
            <input
              id="modal-product-hsn-sac"
              className="input"
              inputMode="numeric"
              aria-describedby={hsnError ? 'modal-product-hsn-sac-error modal-product-hsn-sac-hint' : 'modal-product-hsn-sac-hint'}
              aria-invalid={hsnError ? true : undefined}
              value={productForm.hsn_sac}
              onChange={(event) => {
                setHsnRefused(false);
                setProductForm((current) => ({ ...current, hsn_sac: event.target.value }));
              }}
            />
            {hsnError ? (
              <>
                <p className="field-error field-error--block" id="modal-product-hsn-sac-error" role="alert">{hsnError}</p>
                <button
                  type="button"
                  className="button button--ghost hsn-skip-button"
                  onClick={() => {
                    setHsnRefused(false);
                    setProductForm((current) => ({ ...current, hsn_sac: '' }));
                    void save('');
                  }}
                >
                  {HSN_SKIP_LABEL}
                </button>
              </>
            ) : null}
            <p className="field-hint" id="modal-product-hsn-sac-hint">
              4, 6 or 8 digits, on your supplier's bill. You can add it later.
            </p>
          </div>
          <div className="field">
            <label htmlFor="modal-product-price">Unit price <RequiredMark /></label>
            <input
              id="modal-product-price"
              className="input"
              type="number"
              step="0.01"
              min="0"
              value={productForm.price}
              onChange={(event) => setProductForm((current) => ({ ...current, price: event.target.value }))}
              placeholder="0.00"
              required
              {...errorProps('price')}
            />
            {fieldError('price')}
          </div>
          <div className="field">
            <label htmlFor="modal-product-gst-rate">GST % <RequiredMark /></label>
            <GstRateSelect id="modal-product-gst-rate" value={productForm.gst_rate} onChange={(rate) => setProductForm((current) => ({ ...current, gst_rate: rate }))} error={fieldErrors.gst} />
          </div>
          <div className="field field--full" style={{ marginBottom: 0 }}>
            <label htmlFor="modal-product-maintain-inventory" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
              <input
                id="modal-product-maintain-inventory"
                type="checkbox"
                aria-describedby="modal-product-inventory-hint"
                checked={productForm.maintain_inventory}
                disabled={productForm.track_serials}
                onChange={(event) => setProductForm((current) => ({ ...current, maintain_inventory: event.target.checked }))}
              />
              Maintain inventory for this product
            </label>
            <small className="field-hint" id="modal-product-inventory-hint">
              {countsStockByDefault
                ? 'Starts on because this company already counts stock. '
                : 'Starts off because this company does not count stock yet. '}
              {productForm.track_serials
                ? 'Always on while serial numbers are tracked — every serial is a unit of stock.'
                : productForm.maintain_inventory
                  ? 'On: a counted item can only be sold while it is in stock. Untick this for services and anything you do not count.'
                  : 'Off: you can bill this item in any quantity. Tick it to keep count of how many you have.'}
            </small>
          </div>
          {asksOpeningStock ? (
            <div className="field">
              <label htmlFor="modal-product-opening-stock">Opening stock <RequiredMark /></label>
              <input
                id="modal-product-opening-stock"
                className="input"
                type="number"
                min="0"
                step={productForm.allow_decimal ? '0.001' : '1'}
                value={productForm.initial_quantity}
                onChange={(event) => {
                  setOpeningStockBadInput(event.target.validity.badInput);
                  setProductForm((current) => ({ ...current, initial_quantity: event.target.value }));
                }}
                placeholder="How many you have now"
                required
                {...errorProps('stock')}
              />
              {stockTypedErr ? (
                <p className="field-error field-error--block" id={`${FIELD_IDS.stock}-error`} role="alert">
                  {stockTypedErr}
                </p>
              ) : (
                <>
                  {fieldError('stock')}
                  {noOpeningStock
                    ? <small className="field-warning" role="status">{NO_STOCK_WARNING}</small>
                    : <small className="field-hint">An invoice can only sell what is in stock.</small>}
                </>
              )}
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="modal-product-unit">Unit</label>
            <select
              id="modal-product-unit"
              className="input"
              value={UNIT_OPTIONS.includes(productForm.unit) ? productForm.unit : CUSTOM_UNIT_VALUE}
              onChange={(event) => {
                const value = event.target.value;
                setProductForm((current) => ({
                  ...current,
                  unit: value === CUSTOM_UNIT_VALUE ? '' : value,
                }));
              }}
            >
              {UNIT_OPTIONS.map((unitOption) => (
                <option key={unitOption} value={unitOption}>{unitOption}</option>
              ))}
              <option value={CUSTOM_UNIT_VALUE}>Other (custom)</option>
            </select>
          </div>
          {UNIT_OPTIONS.includes(productForm.unit) ? null : (
            <div className="field">
              <label htmlFor="modal-product-custom-unit">Custom unit <RequiredMark /></label>
              <input
                id="modal-product-custom-unit"
                className="input"
                value={productForm.unit}
                onChange={(event) => setProductForm((current) => ({ ...current, unit: event.target.value }))}
                placeholder="e.g. cm, ml, pack"
                required
              />
            </div>
          )}
          {showSerialAndDecimalOptions ? (
            <>
            <div className="field field--full" style={{ marginBottom: 0 }}>
              <label htmlFor="modal-product-allow-decimal" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
                <input
                  id="modal-product-allow-decimal"
                  type="checkbox"
                  checked={productForm.allow_decimal}
                  disabled={productForm.track_serials}
                  onChange={(event) => setProductForm((current) => ({ ...current, allow_decimal: event.target.checked }))}
                />
                Allow decimal quantity
              </label>
              <small className="field-hint">
                {productForm.track_serials
                  ? 'Not available while serial numbers are tracked — half a serial number does not exist.'
                  : 'Enable this for fractional stock units like Kg or l.'}
              </small>
            </div>
            <div className="field field--full" style={{ marginBottom: 0 }}>
              <label htmlFor="modal-product-track-serials" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
                <input
                  id="modal-product-track-serials"
                  type="checkbox"
                  checked={productForm.track_serials}
                  onChange={(event) => setProductForm((current) => ({
                    ...current,
                    track_serials: event.target.checked,
                    allow_decimal: event.target.checked ? false : current.allow_decimal,
                    maintain_inventory: event.target.checked ? true : current.maintain_inventory,
                  }))}
                />
                Track serial numbers / IMEI
              </label>
              <SerialTrackingHint tracked={productForm.track_serials} />
            </div>
            </>
          ) : (
            <div className="field field--full" style={{ marginBottom: 0 }}>
              <small className="field-hint">
                Serial numbers (IMEI) and decimal quantities can be turned on later in Catalogue → Products &amp; Stock.
              </small>
            </div>
          )}
          </fieldset>
        </form>
      </div>
    </div>
  );
}
