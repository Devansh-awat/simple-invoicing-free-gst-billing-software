export type MailProvider = 'gmail' | 'outlook' | 'yahoo';

export type MailLink = { provider: MailProvider; label: string; href: string };

const MAIL_LINKS: Record<MailProvider, MailLink> = {
  gmail: { provider: 'gmail', label: 'Open Gmail', href: 'https://mail.google.com/' },
  outlook: { provider: 'outlook', label: 'Open Outlook', href: 'https://outlook.live.com/mail/' },
  yahoo: { provider: 'yahoo', label: 'Open Yahoo Mail', href: 'https://mail.yahoo.com/' },
};

const DOMAIN_PROVIDER: Record<string, MailProvider> = {
  'gmail.com': 'gmail',
  'googlemail.com': 'gmail',
  'outlook.com': 'outlook',
  'hotmail.com': 'outlook',
  'live.com': 'outlook',
  'yahoo.com': 'yahoo',
  'yahoo.co.in': 'yahoo',
  'ymail.com': 'yahoo',
};

/**
 * The webmail button for a "Check your email" screen, or null when there should
 * be none: an address at any other domain, or an in-app browser (Gmail would open
 * signed out inside Instagram, so the steps are enough there).
 */
export function mailLinkFor(email: string, inAppBrowser: boolean): MailLink | null {
  if (inAppBrowser) return null;
  const at = email.trim().toLowerCase().lastIndexOf('@');
  if (at < 0) return null;
  const provider = DOMAIN_PROVIDER[email.trim().toLowerCase().slice(at + 1)];
  return provider ? MAIL_LINKS[provider] : null;
}

export const PENDING_CHECK_EMAIL_KEY = 'si.pendingCheckEmail';
export const PENDING_CHECK_EMAIL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// localStorage, not sessionStorage: someone who comes back in a new tab
// within 24 hours should see "Check your email" again, not an empty
// Create account form (#1844).
function defaultStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Remembers, for this browser, that a confirmation email was just sent to `email`. */
export function savePendingCheckEmail(email: string, now = Date.now(), storage: StorageLike | null = defaultStorage()) {
  try {
    storage?.setItem(PENDING_CHECK_EMAIL_KEY, JSON.stringify({ email, sentAt: now }));
  } catch {
    // Storage can be blocked; the screen then simply does not survive a reload.
  }
}

/** The address a confirmation email went to within the last 24 h in this browser, else null. */
export function loadPendingCheckEmail(now = Date.now(), storage: StorageLike | null = defaultStorage()): string | null {
  try {
    const raw = storage?.getItem(PENDING_CHECK_EMAIL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { email?: unknown; sentAt?: unknown };
    if (typeof parsed.email !== 'string' || !parsed.email || typeof parsed.sentAt !== 'number') return null;
    const age = now - parsed.sentAt;
    if (age < 0 || age >= PENDING_CHECK_EMAIL_MAX_AGE_MS) return null;
    return parsed.email;
  } catch {
    return null;
  }
}

export function clearPendingCheckEmail(storage: StorageLike | null = defaultStorage()) {
  try {
    storage?.removeItem(PENDING_CHECK_EMAIL_KEY);
  } catch {
    // Nothing to clear if storage is blocked.
  }
}
