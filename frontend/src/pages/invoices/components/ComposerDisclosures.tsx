import { ChevronDown, Minus, Plus } from 'lucide-react';
import { LINE_DETAILS_LABEL, MORE_OPTIONS_LABEL, PRICES_INCLUDE_GST_NOTE, placeOfSupplyLineText } from '../composerLayout';

/** The id of the "More options" body, which the toggle controls. */
export const MORE_OPTIONS_ID = 'invoice-more-options';

/** "More options" (#1214, was the "Advanced options" checkbox): a disclosure button with a chevron. */
export function MoreOptionsToggle({ open, hint, onToggle }: { open: boolean; hint: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="form-advanced-toggle composer-more-options__toggle"
      aria-expanded={open}
      aria-controls={MORE_OPTIONS_ID}
      onClick={onToggle}
    >
      <span className="form-advanced-toggle__label">{MORE_OPTIONS_LABEL}</span>
      {!open ? <span className="form-advanced-toggle__hint">{hint}</span> : null}
      <ChevronDown size={18} aria-hidden="true" className="composer-more-options__chevron" />
    </button>
  );
}

/** "Place of supply: Karnataka (29) · CGST + SGST · Change" under Customer. */
export function PlaceOfSupplyLine({
  code,
  interstate,
  chargesGst = true,
  onChange,
}: {
  code: string;
  interstate: boolean;
  /** False on a Bill of Supply: the line names the state only, no tax heads. */
  chargesGst?: boolean;
  onChange: () => void;
}) {
  return (
    <p className="muted-text composer-pos-line" data-testid="invoice-place-of-supply-line">
      Place of supply: {placeOfSupplyLineText(code, interstate, chargesGst)}{' '}
      <span className="composer-nowrap">
        ·{' '}
        <button type="button" className="link-button composer-pos-line__change" aria-label="Change place of supply" onClick={onChange}>
          Change
        </button>
      </span>
    </p>
  );
}

/** "Prices include GST · Change" in the Items header, only while that setting is on. */
export function PricesIncludeGstNote({ onChange }: { onChange: () => void }) {
  return (
    <p className="muted-text composer-items-note" data-testid="invoice-prices-include-gst">
      {PRICES_INCLUDE_GST_NOTE}{' '}
      <span className="composer-nowrap">
        ·{' '}
        <button
          type="button"
          className="link-button composer-items-note__change"
          aria-label="Change whether prices include GST"
          onClick={onChange}
        >
          Change
        </button>
      </span>
    </p>
  );
}

/**
 * "+ Discount or note" on a line, "− Discount or note" once open (#1219), 44px
 * tall. A line whose discount or note is in use cannot be closed: hiding them
 * would hide what changes its total.
 */
export function LineDetailsToggle({
  lineNumber,
  open,
  inUse = false,
  controls,
  onToggle,
}: {
  lineNumber: number;
  open: boolean;
  inUse?: boolean;
  /** The id of the discount field it shows, while it is on the page. */
  controls?: string;
  onToggle: () => void;
}) {
  const Icon = open ? Minus : Plus;
  return (
    <button
      type="button"
      className="link-button link-button--tap line-item__details-toggle"
      aria-label={`${LINE_DETAILS_LABEL}, line ${lineNumber}`}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      disabled={open && inUse}
      title={open && inUse ? 'Clear the discount and the note to hide them' : undefined}
      onClick={onToggle}
    >
      <Icon size={13} aria-hidden="true" />
      {LINE_DETAILS_LABEL}
    </button>
  );
}
