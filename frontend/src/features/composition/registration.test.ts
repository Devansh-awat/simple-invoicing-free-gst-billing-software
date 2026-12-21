import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isRegistrationDirty,
  rateHint,
  registrationError,
  registrationFormFrom,
  registrationPayload,
  shouldScrollToRegistration,
  switchWarning,
} from './registration';

const GSTIN = '29AAPFU0939F1ZV';
const TODAY = '2026-12-18';

describe('GST registration form', () => {
  it('reads an older server (no fields) as regular', () => {
    expect(registrationFormFrom({})).toEqual({ type: 'regular', category: '', rate: '', since: '' });
  });

  it('leaves the rate box blank unless the rate was edited', () => {
    const base = { gst_registration_type: 'composition' as const, composition_category: 'trader' as const };
    expect(registrationFormFrom({ ...base, composition_rate: 1, composition_rate_custom: false }).rate).toBe('');
    expect(registrationFormFrom({ ...base, composition_rate: 0.5, composition_rate_custom: true }).rate).toBe('0.5');
    expect(registrationFormFrom({ ...base, composition_since: '2026-04-01' }).since).toBe('2026-04-01');
  });

  it('needs a GSTIN, a category, a joining date and a sane rate for composition', () => {
    const form = { type: 'composition' as const, category: 'trader' as const, rate: '', since: '2026-04-01' };
    expect(registrationError(form, '', TODAY)).toMatch(/GSTIN/);
    expect(registrationError({ ...form, category: '' }, GSTIN, TODAY)).toMatch(/Pick/);
    expect(registrationError({ ...form, rate: '40' }, GSTIN, TODAY)).toMatch(/above 0 and up to 28/);
    expect(registrationError({ ...form, rate: '0' }, GSTIN, TODAY)).toMatch(/above 0/);
    expect(registrationError({ ...form, rate: 'abc' }, GSTIN, TODAY)).toMatch(/above 0/);
    expect(registrationError({ ...form, since: '' }, GSTIN, TODAY)).toMatch(/date you joined/);
    expect(registrationError({ ...form, since: '2017-06-30' }, GSTIN, TODAY)).toMatch(/01-07-2017/);
    expect(registrationError({ ...form, since: '2027-01-01' }, GSTIN, TODAY)).toMatch(/future/);
    expect(registrationError(form, GSTIN, TODAY)).toBeNull();
    expect(registrationError({ type: 'regular', category: '', rate: '', since: '' }, '', TODAY)).toBeNull();
  });

  it('explains a zero rate', () => {
    expect(rateHint('0')).toMatch(/cannot be 0/);
    expect(rateHint('')).toBeNull();
    expect(rateHint('1')).toBeNull();
  });

  it('stores the default rate as null so rule updates apply', () => {
    expect(registrationPayload({ type: 'composition', category: 'restaurant', rate: '5', since: '2026-04-01' })).toEqual({
      gst_registration_type: 'composition',
      composition_category: 'restaurant',
      composition_rate: null,
      composition_since: '2026-04-01',
    });
    expect(registrationPayload({ type: 'composition', category: 'trader', rate: '0.5', since: '' }).composition_rate).toBe(0.5);
    expect(registrationPayload({ type: 'regular', category: 'trader', rate: '2', since: '2026-04-01' })).toEqual({
      gst_registration_type: 'regular',
      composition_category: null,
      composition_rate: null,
      composition_since: null,
    });
  });

  it('tracks unsaved edits', () => {
    const saved = {
      gst_registration_type: 'composition' as const,
      composition_category: 'trader' as const,
      composition_rate: null,
      composition_since: '2026-04-01',
    };
    const form = { type: 'composition' as const, category: 'trader' as const, rate: '1', since: '2026-04-01' };
    expect(isRegistrationDirty(form, saved)).toBe(false);
    expect(isRegistrationDirty({ ...form, rate: '0.5' }, saved)).toBe(true);
    expect(isRegistrationDirty({ ...form, since: '2026-05-01' }, saved)).toBe(true);
    expect(isRegistrationDirty({ type: 'regular', category: '', rate: '', since: '' }, saved)).toBe(true);
  });

  it('warns about what switching changes', () => {
    expect(switchWarning('regular', 'regular')).toBeNull();
    expect(switchWarning('regular', 'composition')).toMatch(/Bills of Supply/);
    expect(switchWarning('composition', 'regular')).toMatch(/tax invoices/);
  });
});

describe('today for the scheme date', () => {
  const form = { type: 'composition' as const, category: 'trader' as const, rate: '' };

  beforeEach(() => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    vi.useFakeTimers();
    // 00:30 on 21 December in India, still 20 December in UTC.
    vi.setSystemTime(new Date('2026-12-20T19:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('is the local date, so today is accepted just after midnight in India', () => {
    expect(registrationError({ ...form, since: '2026-12-21' }, GSTIN)).toBeNull();
    expect(registrationError({ ...form, since: '2026-12-22' }, GSTIN)).toMatch(/future/);
  });
});

describe('scrolling to the card from #gst-registration', () => {
  const visit = { hash: '#gst-registration', cardShown: true, visit: 'a', scrolledVisit: null };

  it('waits for the card, then scrolls once per visit', () => {
    expect(shouldScrollToRegistration({ ...visit, cardShown: false })).toBe(false);
    expect(shouldScrollToRegistration(visit)).toBe(true);
    expect(shouldScrollToRegistration({ ...visit, scrolledVisit: 'a' })).toBe(false);
    // The badge tapped again while the page is open is a new visit.
    expect(shouldScrollToRegistration({ ...visit, visit: 'b', scrolledVisit: 'a' })).toBe(true);
  });

  it('leaves the page at the top without the hash', () => {
    expect(shouldScrollToRegistration({ ...visit, hash: '' })).toBe(false);
    expect(shouldScrollToRegistration({ ...visit, hash: '#invoice-series' })).toBe(false);
  });
});
