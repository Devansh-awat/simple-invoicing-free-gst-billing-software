import { useEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import api, { getApiErrorMessage } from '../../api/client';
import ModalCloseButton from '../../components/ModalCloseButton';
import { busyClass, createSubmitGuard, isConnectionOrServerError, SAVE_FAILED_MESSAGE } from '../../utils/saveFeedback';
import { useEscapeClose } from '../../hooks/useEscapeClose';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import type { Product, ProductCreate } from '../../types/api';
import SerialChips from '../invoices/components/SerialChips';
import type { CatalogueRow } from './types';
import GstRateSelect from './GstRateSelect';
import { saveEditedProduct, stockFailureMessage, type SavedProduct } from './saveProductStock';
import {
  NO_STOCK_SAVED_NOTE,
  NO_STOCK_WARNING,
  CURRENT_STOCK_HELPER,
  CURRENT_STOCK_NOTE,
  CURRENT_STOCK_ZERO_WARNING,
  asksCurrentStock,
  currentStockProblem,
  stockTypedProblem,
  STOCK_NOT_COUNTED_NOTE,
  hsnProblem,
  errorAfterHsnEdit,
  shownHsnError,
  plainProductError,
  productFieldProblems,
  revealFieldError,
  shownFieldErrors,
  startsWithNoStock,
  type ProductFieldKey,
} from './productFormRules';
import {
  ADVANCED_FIELDS,
  ADVANCED_FIELD_LABELS,
  type AdvancedField,
  isAdvancedFieldVisible,
  pinAdvancedFields,
  readProductFormPrefs,
  updateProductFormPrefs,
  usedAdvancedFields,
} from './productFormPrefs';

const UNIT_OPTIONS = ['Pieces', 'Kg', 'g', 'm', 'l', 'Ounce'];
const CUSTOM_UNIT_VALUE = '__custom__';

/**
 * Create and edit a product's attributes.
 *
 * The old Products page kept this form permanently expanded in a sticky column
 * beside the list, where it had its own inner scrollbar next to the page's. As a
 * modal it is summoned when needed, and the catalogue table gets the full width.
 *
 * Stock is deliberately absent except as opening stock on create: an existing
 * product's quantity only ever moves through the audited adjustment flow, so
 * this form cannot be used to overwrite it.
 */

/** All the backfill sheet needs to identify the product it is completing. */
export type BackfillTarget = { id: number; name: string; sku: string };

type ProductFormModalProps = {
  /** The row being edited, or null to create. */
  row: CatalogueRow | null;
  /** When creating, an existing product to start from (the row's Duplicate action). */
  template?: CatalogueRow | null;
  /**
   * 'stock' opens the form scrolled to, and focused on, the "Keep count of
   * stock" checkbox (the "Not tracked · Turn on" cell). Otherwise the first field.
   */
  initialFocus?: 'stock' | null;
  /** `changed` is true when the product was already saved before the form closed. */
  onCancel: (changed?: boolean) => void;
  onSaved: (message: string) => void;
  /**
   * Turning on serial tracking for a product that already holds stock owes one
   * serial per unit on the shelf, so that edit finishes in the backfill sheet.
   * The page owns that modal; this form hands it the pending payload.
   */
  onNeedsSerialBackfill: (product: BackfillTarget, payload: ProductCreate) => void;
  /** Opens the bill-of-materials editor for a saved producable product. */
  onConfigureBom: (productId: number, productName: string) => void;
  /**
   * Whether a brand-new product starts with stock counting on: true once the
   * company counts stock for any product (see countsStockByDefault). Left out
   * while unknown, which keeps the old default of on.
   */
  countsStock?: boolean;
};

type FormState = {
  sku: string;
  name: string;
  description: string;
  hsn_sac: string;
  price: string;
  purchase_price: string;
  gst_rate: string;
  reorder_level: string;
  unit: string;
  allow_decimal: boolean;
  maintain_inventory: boolean;
  track_serials: boolean;
  initial_quantity: string;
  /* Opening stock for a serial-tracked product is the length of this list, not
     a number anyone types. */
  serial_numbers: string[];
  is_producable: boolean;
  production_cost: string;
};

function emptyForm(countsStock: boolean): FormState {
  return {
    sku: '',
    name: '',
    description: '',
    hsn_sac: '',
    price: '',
    purchase_price: '',
    /* Left unchosen on a new product: 0% is a real rate, and a default of 0 is how
       products got created with no GST by accident. */
    gst_rate: '',
    reorder_level: '0',
    unit: 'Pieces',
    allow_decimal: false,
    maintain_inventory: countsStock,
    track_serials: false,
    initial_quantity: '0',
    serial_numbers: [],
    is_producable: false,
    production_cost: '',
  };
}

function formFromRow(row: CatalogueRow): FormState {
  return {
    sku: row.sku,
    name: row.name,
    description: row.description ?? '',
    hsn_sac: row.hsn_sac ?? '',
    price: String(row.selling_price),
    purchase_price: String(row.purchase_price),
    gst_rate: String(row.gst_rate),
    reorder_level: String(row.reorder_level),
    unit: row.unit || 'Pieces',
    allow_decimal: row.allow_decimal,
    maintain_inventory: row.maintain_inventory,
    track_serials: row.track_serials,
    initial_quantity: '0',
    serial_numbers: [],
    is_producable: row.is_producable,
    production_cost: row.production_cost != null ? String(row.production_cost) : '',
  };
}

/**
 * A new product's form, prefilled from an existing one. The SKU is left blank
 * because it must be unique, and the opening stock starts empty: serials name
 * physical units, and the source product's stock is its own. The bill of
 * materials belongs to the source product's id, so a producable copy gets its
 * own from the row menu once saved.
 */
function duplicateForm(source: CatalogueRow): FormState {
  return {
    ...formFromRow(source),
    sku: '',
    initial_quantity: '0',
    serial_numbers: [],
  };
}

function RequiredMark() {
  return (
    <span className="required-mark" aria-hidden="true" title="Required">
      *
    </span>
  );
}

export default function ProductFormModal({
  row,
  template = null,
  initialFocus = null,
  onCancel: onCancelProp,
  onSaved,
  onNeedsSerialBackfill,
  onConfigureBom,
  countsStock = true,
}: ProductFormModalProps) {
  const isEdit = row !== null;
  const source = row ?? template;
  const [form, setForm] = useState<FormState>(() => {
    if (row) return formFromRow(row);
    return template ? duplicateForm(template) : emptyForm(countsStock);
  });
  const [customUnit, setCustomUnit] = useState(() =>
    source && source.unit && !UNIT_OPTIONS.includes(source.unit) ? source.unit : '',
  );
  const [submitting, setSubmitting] = useState(false);
  // Claimed before the first await, so a second tap cannot send a second
  // request. Left claimed on success: the dialog is closing.
  const [submitGuard] = useState(createSubmitGuard);
  const [error, setError] = useState('');
  // A save was refused for the HSN/SAC code; cleared as soon as the code is edited (#1525).
  const [hsnRefused, setHsnRefused] = useState(false);
  const hsnError = shownHsnError(hsnRefused, form.hsn_sac);
  // The fields a save was refused for, and the id to bring into view after that render.
  const [flagged, setFlagged] = useState<ProductFieldKey[]>([]);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  // A network failure or a 5xx, shown under the button with the typed values kept.
  const [saveFailed, setSaveFailed] = useState(false);
  const [prefs, setPrefs] = useState(readProductFormPrefs);
  // Which advanced fields sit in the open part: decided when the form opens and
  // only ever added to, so a ticked checkbox never moves into "More options".
  const [pinned, setPinned] = useState(() => pinAdvancedFields(new Set(), form, prefs));
  const nextPinned = pinAdvancedFields(pinned, form, prefs);
  if (nextPinned !== pinned) setPinned(nextPinned);
  // Whether the product counted stock when the form opened, not now: the
  // quantity field must survive a retry after the product itself saved.
  const [countedAtOpen] = useState(() => row?.maintain_inventory ?? true);
  const [stockNow, setStockNow] = useState('');
  const [stockNowBadInput, setStockNowBadInput] = useState(false);
  const [initialQtyBadInput, setInitialQtyBadInput] = useState(false);
  // What the last product update sent, and what it answered: a retry skips the
  // product calls only when nothing changed since.
  const savedRef = useRef<SavedProduct | null>(null);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);
  const stockCheckRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Decided once on open: the stock checkbox when the cell asked for it and it
  // is not disabled, the first field otherwise. A disabled checkbox is skipped
  // because focusing it does nothing and focus would stay behind the dialog.
  const [openFocusRef] = useState(() =>
    initialFocus === 'stock' && !form.track_serials ? stockCheckRef : firstFieldRef,
  );

  const onCancel = () => onCancelProp(savedRef.current !== null);
  useEscapeClose(onCancel);
  useDialogFocus(panelRef, { initialFocus: openFocusRef });

  useEffect(() => {
    if (reveal) revealFieldError(reveal.id);
  }, [reveal]);

  // Opening from a "Not tracked · Turn on" cell lands on the stock checkbox
  // halfway down the form, so bring it into the middle of the screen.
  useEffect(() => {
    if (initialFocus === 'stock') stockCheckRef.current?.scrollIntoView({ block: 'center' });
    // Only on open: later renders must not pull focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    // Unticking drops the number typed for the stock question.
    if (key === 'maintain_inventory' && value === false) {
      setStockNow('');
      setStockNowBadInput(false);
      setInitialQtyBadInput(false);
    }
    if (key === 'track_serials' && value === true) {
      setInitialQtyBadInput(false);
    }
  }

  /** Serial tracking rules out fractional units and cannot run without stock. */
  function setTrackSerials(checked: boolean) {
    setForm((current) => ({
      ...current,
      track_serials: checked,
      allow_decimal: checked ? false : current.allow_decimal,
      maintain_inventory: checked ? true : current.maintain_inventory,
      serial_numbers: checked ? current.serial_numbers : [],
    }));
  }

  /* A product that does not count stock opens with none: the API refuses a
     quantity for it, so one typed before unticking is dropped. */
  const asksInitialStock = !isEdit && form.maintain_inventory && !form.track_serials;
  const initialQtyProblem = asksInitialStock
    ? stockTypedProblem(form.initial_quantity, initialQtyBadInput)
    : '';

  const openingQuantity = !form.maintain_inventory
    ? 0
    : form.track_serials
      ? form.serial_numbers.length
      : Number(form.initial_quantity || 0);
  const noOpeningStock = !isEdit && !initialQtyProblem && startsWithNoStock(form.maintain_inventory, openingQuantity);

  const shows = (field: AdvancedField) => isAdvancedFieldVisible(field, nextPinned, prefs);
  const hiddenAdvanced = ADVANCED_FIELDS.filter((field) => !shows(field));
  const showsBehaviour = (['maintain_inventory', 'allow_decimal', 'track_serials', 'is_producable'] as const).some(shows);

  function toggleAdvanced(open: boolean) {
    setPrefs((current) => ({ ...current, showAdvanced: open }));
    updateProductFormPrefs({ showAdvanced: open });
  }

  const unitIsCustom = !UNIT_OPTIONS.includes(form.unit) || form.unit === CUSTOM_UNIT_VALUE;
  const resolvedUnit = unitIsCustom ? customUnit.trim() : form.unit;

  const asksStock = isEdit && asksCurrentStock(countedAtOpen, form.maintain_inventory, form.track_serials);
  const stockNowProblem = asksStock
    ? stockTypedProblem(stockNow, stockNowBadInput) ||
      currentStockProblem(stockNow, { allowDecimal: form.allow_decimal, name: row?.name, unit: resolvedUnit || 'Pieces' })
    : '';
  const startingStock = asksStock && !stockNowProblem ? Number(stockNow || 0) : 0;

  function buildPayload(): ProductCreate {
    return {
      sku: form.sku.trim(),
      name: form.name.trim(),
      description: form.description.trim(),
      hsn_sac: form.hsn_sac.trim(),
      price: Number(form.price),
      gst_rate: Number(form.gst_rate),
      unit: resolvedUnit || 'Pieces',
      allow_decimal: form.allow_decimal,
      maintain_inventory: form.maintain_inventory,
      track_serials: form.track_serials,
      is_producable: form.is_producable,
      production_cost: form.production_cost !== '' ? Number(form.production_cost) : null,
      ...(isEdit
        ? {}
        : {
            initial_quantity: openingQuantity,
            ...(form.track_serials ? { serial_numbers: form.serial_numbers } : {}),
          }),
    };
  }

  /** A code GST doesn't list still saves, but the owner should hear it now, not at filing. */
  function savedMessage(message: string, product: Product | null): string {
    const notes = [product?.hsn_warning, !isEdit && noOpeningStock ? NO_STOCK_SAVED_NOTE : null].filter(Boolean);
    return notes.length ? `${message} ${notes.join(' ')}` : message;
  }

  const fieldProblems = productFieldProblems({
    name: form.name,
    price: form.price,
    gstRate: form.gst_rate,
    priceNoun: 'selling price',
  });
  const fieldErrors = shownFieldErrors(flagged, fieldProblems);
  const FIELD_IDS: Record<ProductFieldKey, string> = { name: 'product-name', price: 'product-price', gst: 'product-gst', stock: '' };
  const errorProps = (key: ProductFieldKey, id: string) =>
    fieldErrors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-error` } : {};
  const fieldError = (key: ProductFieldKey, id: string) =>
    fieldErrors[key] ? (
      <p className="field-error field-error--block" id={`${id}-error`} role="alert">
        {fieldErrors[key]}
      </p>
    ) : null;

  /** The rarer checks the server would reject, said inline before a round trip. */
  function validate(): string {
    if (form.purchase_price !== '' && Number(form.purchase_price) < 0) {
      return 'Purchase price cannot be negative.';
    }
    const gst = Number(form.gst_rate);
    if (Number.isNaN(gst) || gst < 0 || gst > 100) return 'GST rate must be between 0 and 100.';
    if (unitIsCustom && !customUnit.trim()) return 'Enter a unit name.';
    if (form.is_producable && form.production_cost !== '' && Number(form.production_cost) < 0) {
      return 'Production cost cannot be negative.';
    }
    if (!isEdit && form.maintain_inventory && !form.track_serials && Number(form.initial_quantity || 0) < 0) {
      return 'Opening stock cannot be negative.';
    }
    return '';
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitGuard.busy) return;
    setSaveFailed(false);

    const missing = (Object.keys(fieldProblems) as ProductFieldKey[]);
    if (missing.length > 0) {
      setFlagged(missing);
      setError('');
      setReveal({ id: FIELD_IDS[missing[0]] });
      return;
    }
    setFlagged([]);

    if (initialQtyProblem) {
      setError('');
      setReveal({ id: 'product-initial-qty' });
      return;
    }

    if (stockNowProblem) {
      setError('');
      setReveal({ id: 'product-current-stock' });
      return;
    }

    if (hsnProblem(form.hsn_sac)) {
      // Said under the HSN field, not as a red box at the bottom of the sheet,
      // which a phone user has to scroll to (#1525, like the quick-add #1440).
      setError('');
      setHsnRefused(true);
      setReveal({ id: 'product-hsn' });
      return;
    }
    setHsnRefused(false);

    const message = validate();
    if (message) {
      setError(message);
      return;
    }

    const payload = buildPayload();

    // Switching tracking on for a product that already has stock: the units on
    // the shelf need serials before the flag can be saved, and both halves
    // travel in the backfill sheet's single PUT.
    if (isEdit && row && form.track_serials && !row.track_serials) {
      onNeedsSerialBackfill({ id: row.id, name: row.name, sku: row.sku }, payload);
      return;
    }

    if (!submitGuard.claim()) return;
    try {
      setSubmitting(true);
      setError('');

      if (isEdit && row) {
        const outcome = await saveEditedProduct({
          api,
          productId: row.id,
          payload,
          extras: {
            purchase_price: form.purchase_price === '' ? 0 : Number(form.purchase_price),
            reorder_level: form.reorder_level === '' ? 0 : Number(form.reorder_level),
          },
          // The typed number is the resulting stock: the server sets it, under its row lock.
          stock: asksStock ? startingStock : null,
          saved: savedRef.current,
          note: CURRENT_STOCK_NOTE,
        });
        savedRef.current = outcome.saved;
        if (outcome.stockError) {
          submitGuard.release();
          setSubmitting(false);
          // Fixed lines only, never the server's sentence: a network or 5xx failure says
          // what to do; a 4xx refusal says to check the number.
          setError(stockFailureMessage(outcome.stockError));
          return;
        }
        const product = outcome.saved.product;
        const madeCode = payload.sku ? '' : ` Item code: ${product.sku}.`;
        const stockNote = startingStock > 0 ? ` ${startingStock} ${resolvedUnit || 'Pieces'} in stock.` : '';
        onSaved(`${savedMessage(`${payload.name} updated.${madeCode}`, product)}${stockNote}`);
      } else {
        const created = await api.post<Product>('/products/', payload);
        // Only a new product records habits: editing one reflects that product.
        updateProductFormPrefs({ used: usedAdvancedFields(form) });
        if (form.purchase_price !== '' || form.reorder_level !== '0') {
          await api.put(`/products/${created.data.id}/with-inventory`, {
            purchase_price: form.purchase_price === '' ? 0 : Number(form.purchase_price),
            reorder_level: form.reorder_level === '' ? 0 : Number(form.reorder_level),
          });
        }
        const madeCode = payload.sku ? '' : ` Item code: ${created.data.sku}.`;
        onSaved(savedMessage(`${payload.name} created.${madeCode}`, created.data));
      }
    } catch (err) {
      submitGuard.release();
      setSubmitting(false);
      if (isConnectionOrServerError(err)) {
        setSaveFailed(true);
        return;
      }
      setError(
        plainProductError(
          getApiErrorMessage(err, isEdit ? 'Unable to update product' : 'Unable to create product'),
        ),
      );
    }
  }

  const titleId = 'product-form-title';
  const errorId = 'product-form-error';
  const saveFailedId = 'product-form-save-failed';

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel modal-panel--product-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        style={{ outline: 'none' }}
      >
        <div className="panel__header">
          <div>
            <p className="eyebrow">{isEdit ? 'Edit' : 'New'}</p>
            <h2 className="nav-panel__title" id={titleId}>
              {isEdit ? `Editing ${row?.name}` : template ? `New product from ${template.name}` : 'Add a product'}
            </h2>
          </div>
          <ModalCloseButton onClick={onCancel} label="Close product form" />
        </div>

        <form className="stack" onSubmit={handleSubmit} noValidate>
          {/* Nothing can be changed while the save is on its way. */}
          <fieldset className="fieldset-contents" disabled={submitting}>
          <div className="field-grid">
            <label className="field" htmlFor="product-name">
              <span>
                Product name <RequiredMark />
              </span>
              <input
                id="product-name"
                ref={firstFieldRef}
                className="input"
                value={form.name}
                onChange={(e) => update('name', e.target.value)}
                placeholder="Widget A"
                required
                {...errorProps('name', 'product-name')}
              />
              {fieldError('name', 'product-name')}
            </label>

            <label className="field" htmlFor="product-sku">
              <span>Item code (SKU) (optional)</span>
              <input
                id="product-sku"
                className="input"
                value={form.sku}
                onChange={(e) => update('sku', e.target.value)}
                placeholder="Made from the name"
                aria-describedby="product-sku-hint"
              />
              <p className="field-hint" id="product-sku-hint">
                Your own code for this item. Leave it blank and we make one from the name, such as WIDGET-A.
              </p>
            </label>

            <label className="field" htmlFor="product-price">
              <span>
                Selling price (₹) <RequiredMark />
              </span>
              <input
                id="product-price"
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.price}
                onChange={(e) => update('price', e.target.value)}
                required
                {...errorProps('price', 'product-price')}
              />
              {fieldError('price', 'product-price')}
            </label>

            <div className="field">
              <label htmlFor="product-gst">
                <span>
                  GST rate <RequiredMark />
                </span>
              </label>
              <GstRateSelect id="product-gst" value={form.gst_rate} onChange={(rate) => update('gst_rate', rate)} error={fieldErrors.gst} />
            </div>

            <label className="field" htmlFor="product-hsn">
              <span>HSN / SAC code (optional)</span>
              <input
                id="product-hsn"
                aria-describedby={hsnError ? 'product-hsn-error product-hsn-hint' : 'product-hsn-hint'}
                aria-invalid={hsnError ? true : undefined}
                className="input"
                inputMode="numeric"
                value={form.hsn_sac}
                onChange={(e) => {
                  update('hsn_sac', e.target.value);
                  setHsnRefused(false);
                  setError(errorAfterHsnEdit);
                }}
              />
              {hsnError ? (
                <p className="field-error field-error--block" id="product-hsn-error" role="alert">
                  {hsnError}
                </p>
              ) : null}
              <p className="field-hint" id="product-hsn-hint">4, 6 or 8 digits, on your supplier's bill. You can add it later.</p>
            </label>

            <label className="field" htmlFor="product-unit">
              <span>Unit</span>
              <select
                id="product-unit"
                className="select"
                value={unitIsCustom ? CUSTOM_UNIT_VALUE : form.unit}
                onChange={(e) => {
                  if (e.target.value === CUSTOM_UNIT_VALUE) {
                    update('unit', CUSTOM_UNIT_VALUE);
                  } else {
                    setCustomUnit('');
                    update('unit', e.target.value);
                  }
                }}
              >
                {UNIT_OPTIONS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
                <option value={CUSTOM_UNIT_VALUE}>Custom…</option>
              </select>
            </label>

            {unitIsCustom ? (
              <label className="field" htmlFor="product-custom-unit">
                <span>Custom unit name</span>
                <input
                  id="product-custom-unit"
                  className="input"
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value)}
                  placeholder="Dozen"
                />
              </label>
            ) : null}
          </div>

          {!isEdit ? (
            <div className="form-section">
              <div className="form-section__header">
                <div>
                  <p className="form-section__eyebrow">Opening stock</p>
                  <h3 className="form-section__title">What is on the shelf today</h3>
                </div>
              </div>
              {form.track_serials ? (
                <>
                  <SerialChips
                    value={form.serial_numbers}
                    onChange={(next) => update('serial_numbers', next)}
                    productId={null}
                    mode="purchase"
                    idPrefix="product-form-serials"
                  />
                  <p className="field-hint">
                    Opening stock is the number of serials entered: {form.serial_numbers.length}.
                  </p>
                </>
              ) : !form.maintain_inventory ? (
                <div className="stack" data-testid="product-stock-not-counted">
                  <p className="field-hint" style={{ margin: 0 }}>
                    {STOCK_NOT_COUNTED_NOTE}
                  </p>
                  <div>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => update('maintain_inventory', true)}
                    >
                      Count stock for this item
                    </button>
                  </div>
                </div>
              ) : (
                <label className="field" htmlFor="product-initial-qty">
                  <span>How many do you have now? (opening quantity)</span>
                  <input
                    id="product-initial-qty"
                    className="input"
                    type="number"
                    step={form.allow_decimal ? '0.001' : '1'}
                    min="0"
                    value={form.initial_quantity}
                    onChange={(e) => {
                      setInitialQtyBadInput(e.target.validity.badInput);
                      update('initial_quantity', e.target.value);
                    }}
                    aria-describedby={initialQtyProblem ? 'product-initial-qty-error' : 'product-initial-qty-hint'}
                    {...(initialQtyProblem ? { 'aria-invalid': true as const } : {})}
                  />
                  {initialQtyProblem ? (
                    <p className="field-error field-error--block" id="product-initial-qty-error" role="alert">
                      {initialQtyProblem}
                    </p>
                  ) : (
                    <p className="field-hint" id="product-initial-qty-hint">
                      After this, stock only moves through an audited adjustment.
                    </p>
                  )}
                </label>
              )}
              {noOpeningStock ? (
                <div className="field-warning field-warning--action" role="status" data-testid="product-no-stock-warning">
                  <p style={{ margin: 0 }}>{NO_STOCK_WARNING}</p>
                  {!form.track_serials ? (
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => update('maintain_inventory', false)}
                    >
                      Stop tracking stock for this item
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {prefs.showAdvanced || hiddenAdvanced.length > 0 ? (
            <label className="form-advanced-toggle" htmlFor="product-more-options">
              <input
                id="product-more-options"
                type="checkbox"
                checked={prefs.showAdvanced}
                onChange={(event) => toggleAdvanced(event.target.checked)}
              />
              <span className="form-advanced-toggle__label">More options</span>
              {hiddenAdvanced.length > 0 ? (
                <span className="form-advanced-toggle__hint">
                  {hiddenAdvanced.map((field) => ADVANCED_FIELD_LABELS[field]).join(', ')}
                </span>
              ) : null}
            </label>
          ) : null}

          {shows('purchase_price') || shows('reorder_level') || shows('description') ? (
            <div className="field-grid">
              {shows('purchase_price') ? (
                <label className="field" htmlFor="product-purchase-price">
                  <span>Purchase price (₹)</span>
                  <input
                    id="product-purchase-price"
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.purchase_price}
                    onChange={(e) => update('purchase_price', e.target.value)}
                  />
                </label>
              ) : null}
              {shows('reorder_level') ? (
                <label className="field" htmlFor="product-reorder">
                  <span>Reorder level</span>
                  <input
                    id="product-reorder"
                    className="input"
                    type="number"
                    step="0.001"
                    min="0"
                    value={form.reorder_level}
                    onChange={(e) => update('reorder_level', e.target.value)}
                  />
                  <p className="field-hint">
                    Stock at or below this flags as low. Leave at 0 to never flag.
                  </p>
                </label>
              ) : null}
              {shows('description') ? (
                <label className="field field--full" htmlFor="product-description">
                  <span>Description</span>
                  <textarea
                    id="product-description"
                    className="textarea"
                    rows={2}
                    value={form.description}
                    onChange={(e) => update('description', e.target.value)}
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          {showsBehaviour ? (
            <div className="form-section">
              <div className="form-section__header">
                <div>
                  <p className="form-section__eyebrow">Behaviour</p>
                  <h3 className="form-section__title">How this product is tracked</h3>
                </div>
              </div>

              <div className="stack">
                {shows('maintain_inventory') ? (
                  <>
                    <label className="inline-check">
                      <input
                        ref={stockCheckRef}
                        type="checkbox"
                        checked={form.maintain_inventory}
                        disabled={form.track_serials}
                        onChange={(e) => update('maintain_inventory', e.target.checked)}
                      />
                      <span>Keep count of stock for this product</span>
                    </label>
                    <p className="field-hint">
                      {form.track_serials
                        ? 'Required while serial tracking is on.'
                        : 'Turn off for services and anything you do not count. If it is on, you can only sell what you have in stock.'}
                    </p>

                    {asksStock ? (
                      <div className="field">
                        <label className="field-question" htmlFor="product-current-stock">
                          How many do you have now?
                        </label>
                        <div className="field-with-unit">
                          <input
                            id="product-current-stock"
                            className="input"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step={form.allow_decimal ? '0.001' : '1'}
                            placeholder="0"
                            value={stockNow}
                            onChange={(e) => {
                              setStockNowBadInput(e.target.validity.badInput);
                              setStockNow(e.target.value);
                            }}
                            aria-describedby={`product-current-stock-unit ${
                              stockNowProblem ? 'product-current-stock-error' : 'product-current-stock-note'
                            }`}
                            {...(stockNowProblem ? { 'aria-invalid': true as const } : {})}
                          />
                          <span className="field-with-unit__unit" id="product-current-stock-unit">{resolvedUnit || 'Pieces'}</span>
                        </div>
                        {stockNowProblem ? (
                          <p className="field-error field-error--block" id="product-current-stock-error" role="alert">
                            {stockNowProblem}
                          </p>
                        ) : startingStock > 0 ? (
                          <p className="field-hint" id="product-current-stock-note">{CURRENT_STOCK_HELPER}</p>
                        ) : (
                          <p className="field-warning" role="status" id="product-current-stock-note" data-testid="product-current-stock-warning">
                            {CURRENT_STOCK_ZERO_WARNING}
                          </p>
                        )}
                      </div>
                    ) : null}
                  </>
                ) : null}

                {shows('allow_decimal') ? (
                  <>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={form.allow_decimal}
                        disabled={form.track_serials}
                        onChange={(e) => update('allow_decimal', e.target.checked)}
                      />
                      <span>Allow fractional quantities</span>
                    </label>
                    <p className="field-hint">
                      {form.track_serials
                        ? 'Unavailable: a serialised unit cannot be split.'
                        : 'For weights and lengths, e.g. 2.5 Kg.'}
                    </p>
                  </>
                ) : null}

                {shows('track_serials') ? (
                  <>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={form.track_serials}
                        onChange={(e) => setTrackSerials(e.target.checked)}
                      />
                      <span>Track individual serial numbers / IMEIs</span>
                    </label>
                    <p className="field-hint">
                      Every unit is scanned in and out by its own identifier.
                    </p>
                  </>
                ) : null}

                {shows('is_producable') ? (
                  <>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={form.is_producable}
                        onChange={(e) => update('is_producable', e.target.checked)}
                      />
                      <span>This product is manufactured in-house</span>
                    </label>
                    <p className="field-hint">Producing it consumes its bill of materials.</p>

                    {form.is_producable ? (
                      <>
                        <label className="field" htmlFor="product-production-cost">
                          <span>Production cost</span>
                          <input
                            id="product-production-cost"
                            className="input"
                            type="number"
                            step="0.01"
                            min="0"
                            value={form.production_cost}
                            onChange={(e) => update('production_cost', e.target.value)}
                          />
                        </label>
                        {isEdit && row ? (
                          <button
                            type="button"
                            className="button button--ghost button--small"
                            onClick={() => onConfigureBom(row.id, row.name)}
                          >
                            <Settings2 size={15} aria-hidden="true" />
                            Configure bill of materials
                          </button>
                        ) : (
                          <p className="field-hint">
                            Save the product first, then set its bill of materials from the row menu.
                          </p>
                        )}
                      </>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          </fieldset>

          {error ? (
            <p className="form-error" id={errorId} role="alert">
              {error}
            </p>
          ) : null}

          <div className="form-action-bar">
            <button type="button" className="button button--secondary" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="submit"
              className={`button button--primary${busyClass(submitting)}`}
              disabled={submitting}
              aria-busy={submitting || undefined}
              aria-describedby={error ? errorId : saveFailed ? saveFailedId : undefined}
            >
              {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Create product'}
            </button>
          </div>
          {saveFailed ? (
            <p className="field-error save-failed" id={saveFailedId} role="alert">{SAVE_FAILED_MESSAGE}</p>
          ) : null}
        </form>
      </div>
    </div>
  );
}
