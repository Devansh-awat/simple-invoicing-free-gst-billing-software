/** Pure form logic for the GST registration card (Settings → Company). */
import type { CompanyProfile, CompositionCategory, GstRegistrationType, GstRegistrationUpdate } from '../../types/api';
import { toIsoDate } from '../../utils/dateRanges';
import { DEFAULT_RATES } from './composition';

export type RegistrationForm = {
  type: GstRegistrationType;
  category: CompositionCategory | '';
  /** The rate input as typed. Empty means "use the category's default". */
  rate: string;
  /** The day the company joined the scheme (YYYY-MM-DD), required for composition. */
  since: string;
};

/** GST began on 1 July 2017; nobody joined the scheme before that. */
export const EARLIEST_SCHEME_DATE = '2017-07-01';

export function registrationFormFrom(company: Partial<CompanyProfile> | null | undefined): RegistrationForm {
  // The server sends the effective rate; only an edited one belongs in the box.
  const custom = company?.composition_rate_custom ?? company?.composition_rate != null;
  return {
    type: company?.gst_registration_type === 'composition' ? 'composition' : 'regular',
    category: company?.composition_category ?? '',
    rate: custom && company?.composition_rate != null ? String(company.composition_rate) : '',
    since: company?.composition_since ?? '',
  };
}

/** A problem to show before saving, or null. */
export function registrationError(
  form: RegistrationForm,
  gstin: string | null | undefined,
  // The local date: in India the UTC one is still yesterday until 05:30.
  today: string = toIsoDate(new Date()),
): string | null {
  if (form.type === 'regular') return null;
  if (!gstin?.trim()) return 'Add your GSTIN above first: a composition dealer is still GST-registered.';
  if (!form.category) return 'Pick what your business does, so the right composition rate is used.';
  if (form.rate.trim() !== '') {
    const rate = Number(form.rate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 28) {
      return 'Enter a rate above 0 and up to 28 (%), or leave it blank for the default.';
    }
  }
  if (!form.since) return 'Enter the date you joined the composition scheme (it is on your GST registration).';
  if (form.since < EARLIEST_SCHEME_DATE) return 'The scheme date cannot be before GST began on 01-07-2017.';
  if (form.since > today) return 'The scheme date cannot be in the future.';
  return null;
}

/** The sidebar badge and the CMP-08 page link to the card with this hash. */
export const REGISTRATION_HASH = '#gst-registration';

/**
 * Whether to scroll to the card now. The browser looks for the hash before the page
 * has drawn the card, so the page does it, once per visit (`visit` is the router's
 * location key, `scrolledVisit` the last one it scrolled for).
 */
export function shouldScrollToRegistration({
  hash,
  cardShown,
  visit,
  scrolledVisit,
}: {
  hash: string;
  cardShown: boolean;
  visit: string;
  scrolledVisit: string | null;
}): boolean {
  return hash === REGISTRATION_HASH && cardShown && visit !== scrolledVisit;
}

/** A hint under the rate box when the typed rate needs one, or null. */
export function rateHint(rate: string): string | null {
  if (rate.trim() !== '' && Number(rate) === 0) {
    return 'A composition rate cannot be 0. Leave the box blank to use the default rate.';
  }
  return null;
}

export function registrationPayload(form: RegistrationForm): GstRegistrationUpdate {
  if (form.type === 'regular') {
    return { gst_registration_type: 'regular', composition_category: null, composition_rate: null, composition_since: null };
  }
  const category = form.category as CompositionCategory;
  const typed = form.rate.trim() === '' ? null : Number(form.rate);
  // A rate equal to the default is stored as "default", so a later rule change in the app applies.
  const rate = typed == null || typed === DEFAULT_RATES[category] ? null : typed;
  return {
    gst_registration_type: 'composition',
    composition_category: category,
    composition_rate: rate,
    composition_since: form.since || null,
  };
}

export function isRegistrationDirty(form: RegistrationForm, company: Partial<CompanyProfile> | null | undefined): boolean {
  const saved = registrationFormFrom(company);
  if (form.type !== saved.type) return true;
  if (form.type === 'regular') return false;
  const a = registrationPayload(form);
  const b = registrationPayload(saved);
  return (
    a.composition_category !== b.composition_category ||
    a.composition_rate !== b.composition_rate ||
    a.composition_since !== b.composition_since
  );
}

/** The confirmation shown before switching, since it changes every new document. */
export function switchWarning(from: GstRegistrationType, to: GstRegistrationType): string | null {
  if (from === to) return null;
  return to === 'composition'
    ? 'From now on, new sales are Bills of Supply with no GST, quotations and challans carry no tax, and GSTR-1 / GSTR-3B are replaced by CMP-08 and GSTR-4. Bills you already made keep their tax.'
    : 'From now on, new sales are tax invoices with GST from each product’s rate, and GSTR-1 / GSTR-3B come back. Bills of Supply you already made stay as they are.';
}
