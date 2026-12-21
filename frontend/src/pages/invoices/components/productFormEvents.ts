import { captureEvent } from '../../../lib/analytics';
import type { ProductFormState } from '../types';

/**
 * Browser events for the bill's quick-add item form (issue 1853): how many
 * people open it, which Save presses it refuses, and who closes it without
 * saving. Only field names go out, never what was typed.
 */

export const PRODUCT_FORM_SOURCE = 'invoice_quick_add';

export type ProductSaveRefusedReason = 'missing_fields' | 'opening_stock' | 'hsn' | 'negative_stock' | 'server';

export type ProductFormFieldName = 'name' | 'price' | 'gst' | 'hsn' | 'stock';

/** The names of the fields that hold something, in the form's order. */
export function filledProductFields(form: ProductFormState): ProductFormFieldName[] {
  const values: Record<ProductFormFieldName, string> = {
    name: form.name,
    hsn: form.hsn_sac,
    price: form.price,
    gst: form.gst_rate,
    stock: form.initial_quantity,
  };
  return (['name', 'hsn', 'price', 'gst', 'stock'] as const).filter((key) => values[key].trim() !== '');
}

export type ProductFormTracker = {
  /** The form opened. Sends one event per open, even if called twice (React StrictMode). */
  opened: () => void;
  /** A Save press was refused before or by the API. */
  refused: (reason: ProductSaveRefusedReason, fields: string[]) => void;
  /** The product was created; closing the form after this is not a give-up. */
  saved: () => void;
  /** Close button or Escape: sends the give-up event unless this open was saved. */
  abandoned: (form: ProductFormState) => void;
  /** The form is gone (any path). Sends nothing; the next open counts again. */
  closed: () => void;
};

export function createProductFormTracker(capture: typeof captureEvent = captureEvent): ProductFormTracker {
  let isOpen = false;
  let wasSaved = false;
  let refusedPresses = 0;

  return {
    opened() {
      if (isOpen) return;
      isOpen = true;
      wasSaved = false;
      refusedPresses = 0;
      capture('product_form_opened', { source: PRODUCT_FORM_SOURCE });
    },
    refused(reason, fields) {
      refusedPresses += 1;
      capture('product_save_refused', { source: PRODUCT_FORM_SOURCE, reason, fields, attempt: refusedPresses });
    },
    saved() {
      wasSaved = true;
    },
    abandoned(form) {
      if (!isOpen || wasSaved) return;
      isOpen = false;
      capture('product_form_abandoned', {
        source: PRODUCT_FORM_SOURCE,
        refused_presses: refusedPresses,
        filled: filledProductFields(form),
      });
    },
    closed() {
      isOpen = false;
    },
  };
}
