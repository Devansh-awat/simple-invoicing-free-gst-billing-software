/**
 * What the invoice composer shows in its first screen and what waits behind a
 * tap (#1214): the "More options" disclosure, the per-line "+ Discount or note"
 * link (remembered since #1219), the one-line place of supply and the "Prices
 * include GST" note.
 * Pure, so the rules can be tested without a DOM.
 */
import { GST_STATES } from '../../utils/gstStates';
import type { ComposerVoucherType } from '../../utils/quotationDraft';
import type { InvoiceFormItem } from './types';

export const MORE_OPTIONS_LABEL = 'More options';
export const LINE_DETAILS_LABEL = 'Discount or note';
/** The Items header note while prices are entered with GST in them. */
export const PRICES_INCLUDE_GST_NOTE = 'Prices include GST';

/** Quotes never adjust stock; keep the shortcut on other item-based documents. */
export function showsStockQuickAction(voucherType: ComposerVoucherType): boolean {
  return voucherType !== 'quotation' && voucherType !== 'payment' && voucherType !== 'receipt';
}

/**
 * The closed "More options" row names what is inside. Once something inside is
 * in use it says that instead, so the row is worth reading before opening it.
 */
export function moreOptionsSummary({
  voucherType,
  inUse,
  chargesGst = true,
}: {
  voucherType: ComposerVoucherType;
  inUse: string[];
  /** False on a Bill of Supply and the composition quote before it: there is no GST to include. */
  chargesGst?: boolean;
}): string {
  if (inUse.length > 0) return `In use: ${inUse.join(' · ')}`;
  const quote = voucherType === 'quotation' || voucherType === 'proforma';
  const items = voucherType !== 'payment' && voucherType !== 'receipt';
  const parts = [
    !quote && items ? 'Due date' : '',
    voucherType === 'sales' || voucherType === 'purchase' || quote ? 'reference' : '',
    voucherType === 'sales' || quote ? 'shipping' : '',
    items ? 'round off' : '',
    items && chargesGst ? 'prices include GST' : '',
    showsStockQuickAction(voucherType) ? 'stock' : '',
  ].filter(Boolean);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A line's discount or note is in use, so it is shown open. */
export function lineHasDetails(item: Pick<InvoiceFormItem, 'discount_value' | 'description'>): boolean {
  const discount = item.discount_value.trim();
  return item.description.trim() !== '' || (discount !== '' && Number(discount) !== 0);
}

/**
 * Which lines show their discount and note (#1219). `byDefault` is the last
 * "+ / − Discount or note" choice, remembered as the `showLineExtras` pref, and
 * is what a new line follows. `perLine` holds the lines that were tapped, or
 * that were already on the bill when the choice changed, so one tap never
 * opens or closes the other lines.
 */
export type LineDetailsState = {
  byDefault: boolean;
  perLine: Readonly<Record<number, boolean>>;
};

export function initialLineDetails(byDefault: boolean): LineDetailsState {
  return { byDefault, perLine: {} };
}

/** Discount and description show when the line uses them, or are open for it. */
export function lineDetailsOpen(
  item: Pick<InvoiceFormItem, 'id' | 'discount_value' | 'description'>,
  state: LineDetailsState,
): boolean {
  return lineHasDetails(item) || (state.perLine[item.id] ?? state.byDefault);
}

/**
 * "+ Discount or note" or "− Discount or note" tapped on one line: that line
 * opens or closes, the lines already there keep what they show, and the next
 * new line follows this choice.
 */
export function toggleLineDetails(
  state: LineDetailsState,
  lineIds: readonly number[],
  itemId: number,
  open: boolean,
): LineDetailsState {
  const perLine: Record<number, boolean> = { ...state.perLine };
  for (const id of lineIds) {
    if (!(id in perLine)) perLine[id] = state.byDefault;
  }
  perLine[itemId] = open;
  return { byDefault: open, perLine };
}

/** A line being edited keeps its discount and note open, even when a value is cleared mid-typing. */
export function keepLineDetailsOpen(state: LineDetailsState, itemId: number): LineDetailsState {
  if (state.perLine[itemId] === true) return state;
  return { ...state, perLine: { ...state.perLine, [itemId]: true } };
}

export type PlaceOfSupplyMode = 'none' | 'line' | 'field';

/**
 * How the composer shows the place of supply on a sale by a company with a GSTIN:
 * - `none` until a customer is chosen;
 * - `line`, one line with the tax heads and Change, while it is the customer's
 *   default (their GSTIN state, or the company's own state for a customer
 *   without a GSTIN, as in the mockup);
 * - `field`, today's dropdown, when no state could be worked out, the state was
 *   changed by hand, there is a warning, or Change was tapped.
 */
export function placeOfSupplyMode({
  applies,
  ledgerId,
  placeOfSupply,
  defaultPlaceOfSupply,
  warning,
  changeOpened,
}: {
  /** A sale, by a company with a GSTIN. */
  applies: boolean;
  ledgerId: string;
  /** The place of supply the invoice will be saved with. */
  placeOfSupply: string;
  /** What it would be with no choice made: resolvePlaceOfSupply(null, …). */
  defaultPlaceOfSupply: string;
  warning: string | null;
  /** Change was tapped for this customer. */
  changeOpened: boolean;
}): PlaceOfSupplyMode {
  if (!applies || !ledgerId) return 'none';
  if (!placeOfSupply || placeOfSupply !== defaultPlaceOfSupply || warning || changeOpened) return 'field';
  return 'line';
}

/** "Karnataka (29) · CGST + SGST", or "· IGST" for a sale to another state. */
export function placeOfSupplyLineText(code: string, interstate: boolean, chargesGst = true): string {
  const name = GST_STATES.find((state) => state.code === code)?.name ?? code;
  // A Bill of Supply charges no GST, so naming the tax heads would mislead.
  if (!chargesGst) return `${name} (${code})`;
  return `${name} (${code}) · ${interstate ? 'IGST' : 'CGST + SGST'}`;
}

/** Shown on a composition dealer's Bill of Supply to another state; saving is still allowed. */
export function interstateBillOfSupplyWarning({
  isBillOfSupply,
  interstate,
  placeOfSupply,
  companyGst,
  customer,
}: {
  isBillOfSupply: boolean;
  interstate: boolean;
  placeOfSupply: string;
  companyGst?: string | null;
  customer?: { name: string; gst?: string | null } | null;
}): string | null {
  if (!isBillOfSupply || !interstate) return null;
  const stateName = (code: string) => GST_STATES.find((state) => state.code === code)?.name;
  const place = stateName(placeOfSupply);
  const home = stateName(companyGst?.trim().slice(0, 2) ?? '');
  // Only the customer's own GSTIN says where they are; a place of supply picked by hand does not.
  const customerIsThere = Boolean(customer?.name && customer.gst?.trim().slice(0, 2) === placeOfSupply);
  const where = !place
    ? 'This sale goes to another state.'
    : customerIsThere
      ? `${customer?.name} is in ${place}.`
      : `The place of supply is ${place}.`;
  return `${where} Under the composition scheme you can sell only within ${home ?? 'your state'}. Check the place of supply before you save.`;
}

/** A line's GST rate as shown in its GST column: "5%", "0.25%". */
export function lineGstRate(gstRate: number): string {
  const rate = Number.isFinite(gstRate) ? gstRate : 0;
  return `${Number(rate.toFixed(3))}%`;
}

/** The read-only rate on a line; the tax heads are on the place-of-supply line and in the totals. */
export function lineGstLabel(gstRate: number): string {
  return `GST ${lineGstRate(gstRate)}`;
}
