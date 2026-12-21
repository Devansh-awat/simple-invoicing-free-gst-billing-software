import { describe, expect, it, vi } from 'vitest';
import {
  PENDING_CHECK_EMAIL_KEY,
  PENDING_CHECK_EMAIL_MAX_AGE_MS,
  clearPendingCheckEmail,
  loadPendingCheckEmail,
  mailLinkFor,
  savePendingCheckEmail,
} from './checkEmail';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('mailLinkFor', () => {
  it.each([
    ['a@gmail.com', 'gmail', 'Open Gmail', 'https://mail.google.com/'],
    ['a@googlemail.com', 'gmail', 'Open Gmail', 'https://mail.google.com/'],
    ['A@GMail.com', 'gmail', 'Open Gmail', 'https://mail.google.com/'],
    ['a@outlook.com', 'outlook', 'Open Outlook', 'https://outlook.live.com/mail/'],
    ['a@hotmail.com', 'outlook', 'Open Outlook', 'https://outlook.live.com/mail/'],
    ['a@live.com', 'outlook', 'Open Outlook', 'https://outlook.live.com/mail/'],
    ['a@yahoo.com', 'yahoo', 'Open Yahoo Mail', 'https://mail.yahoo.com/'],
    ['a@yahoo.co.in', 'yahoo', 'Open Yahoo Mail', 'https://mail.yahoo.com/'],
    ['a@ymail.com', 'yahoo', 'Open Yahoo Mail', 'https://mail.yahoo.com/'],
  ])('%s gets %s', (email, provider, label, href) => {
    expect(mailLinkFor(email, false)).toEqual({ provider, label, href });
  });

  it('gives no button for other addresses', () => {
    expect(mailLinkFor('a@example.com', false)).toBeNull();
    expect(mailLinkFor('a@notgmail.com', false)).toBeNull();
    expect(mailLinkFor('a@gmail.com.evil.test', false)).toBeNull();
    expect(mailLinkFor('nonsense', false)).toBeNull();
  });

  it('gives no button inside an in-app browser', () => {
    expect(mailLinkFor('a@gmail.com', true)).toBeNull();
  });
});

describe('pending check-email state', () => {
  it('survives a reload within 24 hours and is cleared by clearPendingCheckEmail', () => {
    const storage = memoryStorage();
    savePendingCheckEmail('a@gmail.com', 1000, storage);
    expect(JSON.parse(storage.getItem(PENDING_CHECK_EMAIL_KEY)!)).toEqual({ email: 'a@gmail.com', sentAt: 1000 });
    expect(loadPendingCheckEmail(1000 + PENDING_CHECK_EMAIL_MAX_AGE_MS - 1, storage)).toBe('a@gmail.com');
    clearPendingCheckEmail(storage);
    expect(loadPendingCheckEmail(2000, storage)).toBeNull();
  });

  it('expires after 24 hours', () => {
    const storage = memoryStorage();
    savePendingCheckEmail('a@gmail.com', 1000, storage);
    expect(loadPendingCheckEmail(1000 + PENDING_CHECK_EMAIL_MAX_AGE_MS, storage)).toBeNull();
  });

  it('keeps the pending screen in localStorage by default, so a new tab sees it', () => {
    const local = memoryStorage();
    const session = memoryStorage();
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });
    try {
      savePendingCheckEmail('a@gmail.com', 1000);
      expect(local.getItem(PENDING_CHECK_EMAIL_KEY)).toBeTruthy();
      expect(session.getItem(PENDING_CHECK_EMAIL_KEY)).toBeNull();
      expect(loadPendingCheckEmail(2000)).toBe('a@gmail.com');
      clearPendingCheckEmail();
      expect(loadPendingCheckEmail(2000)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores missing, broken or malformed state and blocked storage', () => {
    const storage = memoryStorage();
    expect(loadPendingCheckEmail(0, storage)).toBeNull();
    storage.setItem(PENDING_CHECK_EMAIL_KEY, '{nope');
    expect(loadPendingCheckEmail(0, storage)).toBeNull();
    storage.setItem(PENDING_CHECK_EMAIL_KEY, JSON.stringify({ email: 5, sentAt: 'x' }));
    expect(loadPendingCheckEmail(0, storage)).toBeNull();
    expect(loadPendingCheckEmail(0, null)).toBeNull();
    expect(() => savePendingCheckEmail('a@b.c', 0, null)).not.toThrow();
  });
});
