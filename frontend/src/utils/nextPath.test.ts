import { describe, expect, it } from 'vitest';
import { afterEach, vi } from 'vitest';
import { hasSignedInBefore, isSafeNextPath, loginPathWithNext, registerPathWithNext, markSignedInBefore, openedFromHomeScreen, sanitizeNextPath, signedOutLandingPath } from './nextPath';

describe('isSafeNextPath', () => {
  it('accepts an ordinary in-app path', () => {
    expect(isSafeNextPath('/')).toBe(true);
    expect(isSafeNextPath('/invoices')).toBe(true);
    expect(isSafeNextPath('/settings/connected-apps')).toBe(true);
  });

  it('accepts the consent URL this whole round trip exists for', () => {
    expect(isSafeNextPath('/oauth/consent?request_id=3f9a-42')).toBe(true);
  });

  it('keeps the query string and hash', () => {
    expect(isSafeNextPath('/invoices-view?invoice_id=12&page=2#totals')).toBe(true);
  });

  it('rejects an absolute URL', () => {
    expect(isSafeNextPath('https://evil.example/steal')).toBe(false);
    expect(isSafeNextPath('http://evil.example')).toBe(false);
    expect(isSafeNextPath('HTTPS://evil.example')).toBe(false);
  });

  it('rejects a protocol-relative URL, which a browser resolves as a host', () => {
    expect(isSafeNextPath('//evil.example')).toBe(false);
    expect(isSafeNextPath('//evil.example/oauth/consent')).toBe(false);
    expect(isSafeNextPath('///evil.example')).toBe(false);
  });

  it('rejects backslashes, which several browsers normalise to /', () => {
    expect(isSafeNextPath('/\\evil.example')).toBe(false);
    expect(isSafeNextPath('\\\\evil.example')).toBe(false);
    expect(isSafeNextPath('/\\/evil.example')).toBe(false);
    expect(isSafeNextPath('/invoices\\..\\..')).toBe(false);
  });

  it('rejects control characters that URL parsers strip rather than reject', () => {
    // '/\t/evil.example' parses as '//evil.example' once the tab is dropped.
    expect(isSafeNextPath('/\t/evil.example')).toBe(false);
    expect(isSafeNextPath('/\n/evil.example')).toBe(false);
    expect(isSafeNextPath('/\r//evil.example')).toBe(false);
    expect(isSafeNextPath('/\x00')).toBe(false);
    expect(isSafeNextPath('/ //evil.example')).toBe(false);
  });

  it('rejects a scheme that is not http', () => {
    expect(isSafeNextPath('javascript:alert(1)')).toBe(false);
    expect(isSafeNextPath('data:text/html,<script>')).toBe(false);
    // Leading whitespace does not buy the scheme a pass either.
    expect(isSafeNextPath(' javascript:alert(1)')).toBe(false);
  });

  it('rejects a relative path with no leading slash', () => {
    expect(isSafeNextPath('invoices')).toBe(false);
    expect(isSafeNextPath('../invoices')).toBe(false);
    expect(isSafeNextPath('?next=/invoices')).toBe(false);
  });

  it('rejects empty, missing, and absurdly long values', () => {
    expect(isSafeNextPath('')).toBe(false);
    expect(isSafeNextPath(null)).toBe(false);
    expect(isSafeNextPath(undefined)).toBe(false);
    expect(isSafeNextPath(`/${'a'.repeat(4096)}`)).toBe(false);
  });
});

describe('sanitizeNextPath', () => {
  it('passes a safe path through', () => {
    expect(sanitizeNextPath('/oauth/consent?request_id=7')).toBe('/oauth/consent?request_id=7');
  });

  it('falls back to the dashboard for anything unsafe', () => {
    expect(sanitizeNextPath('//evil.example')).toBe('/');
    expect(sanitizeNextPath('https://evil.example')).toBe('/');
    expect(sanitizeNextPath(null)).toBe('/');
  });

  it('honours an explicit fallback', () => {
    expect(sanitizeNextPath('//evil.example', '/settings')).toBe('/settings');
  });
});

describe('loginPathWithNext', () => {
  it('encodes the return path so its query survives', () => {
    expect(loginPathWithNext('/oauth/consent?request_id=7')).toBe(
      '/login?next=%2Foauth%2Fconsent%3Frequest_id%3D7',
    );
  });

  it('round-trips through URLSearchParams', () => {
    const from = '/invoices-view?invoice_id=12#totals';
    const search = loginPathWithNext(from).split('?')[1];
    expect(new URLSearchParams(search).get('next')).toBe(from);
  });

  it('omits the parameter for the dashboard, where login already lands', () => {
    expect(loginPathWithNext('/')).toBe('/login');
  });

  it('omits the parameter rather than carrying an unsafe one', () => {
    expect(loginPathWithNext('//evil.example')).toBe('/login');
    expect(loginPathWithNext('https://evil.example')).toBe('/login');
    expect(loginPathWithNext(null)).toBe('/login');
  });
});

describe('loginPathWithNext with a reason', () => {
  it('adds the fixed reason code after next', () => {
    expect(loginPathWithNext('/invoices-view?page=2', 'session_expired')).toBe(
      '/login?next=%2Finvoices-view%3Fpage%3D2&reason=session_expired',
    );
  });

  it('keeps the reason when next is dropped for the home page or is unsafe', () => {
    expect(loginPathWithNext('/', 'session_expired')).toBe('/login?reason=session_expired');
    expect(loginPathWithNext('//evil.com', 'session_expired')).toBe('/login?reason=session_expired');
  });
});

describe('signedOutLandingPath', () => {
  const base = { pathname: '/', search: '', sessionEnded: false, signedInBefore: false, signupEnabled: true, fromHomeScreen: false };

  it.each([
    ['first-time visitor on home', {}, '/register'],
    ['keeps the UTM query string', { search: '?utm_source=chatgpt.com' }, '/register?utm_source=chatgpt.com'],
    ['has signed in before', { signedInBefore: true }, '/login'],
    ['sign-up is off', { signupEnabled: false }, '/login'],
    ['session ended', { sessionEnded: true }, '/login?reason=session_expired'],
    ['session ended with a query', { sessionEnded: true, search: '?a=1' }, '/login?next=%2F%3Fa%3D1&reason=session_expired'],
    ['deep link', { pathname: '/invoices' }, '/register?next=%2Finvoices'],
    ['deep link with a query', { pathname: '/invoices', search: '?page=2' }, '/register?next=%2Finvoices%3Fpage%3D2'],
    ['ChatGPT deep link', { pathname: '/invoices', search: '?utm_source=chatgpt.com' }, '/register?next=%2Finvoices%3Futm_source%3Dchatgpt.com'],
    ['deep link to one invoice', { pathname: '/invoices/123' }, '/register?next=%2Finvoices%2F123'],
    ['deep link to a report', { pathname: '/gstr1', search: '?utm_source=chatgpt.com' }, '/register?next=%2Fgstr1%3Futm_source%3Dchatgpt.com'],
    ['unknown URL', { pathname: '/no-such-page' }, '/register?next=%2Fno-such-page'],
    ['consent screen', { pathname: '/oauth/consent', search: '?request_id=3f9a' }, '/login?next=%2Foauth%2Fconsent%3Frequest_id%3D3f9a'],
    ['another page under /oauth/', { pathname: '/oauth/authorize', search: '?client_id=x' }, '/login?next=%2Foauth%2Fauthorize%3Fclient_id%3Dx'],
    ['a path that only starts with /oauth', { pathname: '/oauth-callback' }, '/register?next=%2Foauth-callback'],
    ['returning browser on a deep link', { pathname: '/invoices', signedInBefore: true }, '/login?next=%2Finvoices'],
    ['sign-up off on a deep link', { pathname: '/invoices', signupEnabled: false }, '/login?next=%2Finvoices'],
    ['session ended on a deep link', { pathname: '/invoices', sessionEnded: true }, '/login?next=%2Finvoices&reason=session_expired'],
    ['unsafe deep link gets no next', { pathname: '//evil.com' }, '/register'],
    ['a path that only starts with /', { pathname: '/register-now' }, '/register?next=%2Fregister-now'],
    ['opened from the home screen', { fromHomeScreen: true }, '/login'],
    ['opened from the home screen on a deep link', { pathname: '/invoices', fromHomeScreen: true }, '/login?next=%2Finvoices'],
    ['session ended in the home-screen app', { sessionEnded: true, fromHomeScreen: true }, '/login?reason=session_expired'],
    ['home with trailing path', { pathname: '/dashboard' }, '/register?next=%2Fdashboard'],
  ])('%s', (_name, over, expected) => {
    expect(signedOutLandingPath({ ...base, ...over })).toBe(expected);
  });
});

describe('openedFromHomeScreen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['iPhone home-screen app', { navigator: { standalone: true } }, true],
    ['iPhone Safari tab', { navigator: { standalone: false }, matchMedia: () => ({ matches: false }) }, false],
    ['installed app on another phone', { navigator: {}, matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' }) }, true],
    ['normal tab', { navigator: {}, matchMedia: () => ({ matches: false }) }, false],
    ['browser without matchMedia', { navigator: {} }, false],
  ])('%s', (_name, fakeWindow, expected) => {
    vi.stubGlobal('window', fakeWindow);
    expect(openedFromHomeScreen()).toBe(expected);
  });
});

describe('signed-in-before flag', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(data: Record<string, string>) {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (k in data ? data[k] : null),
      setItem: (k: string, v: string) => { data[k] = v; },
    });
  }

  it('is false on an empty browser, true with the flag or leftover tokens', () => {
    stubStorage({});
    expect(hasSignedInBefore()).toBe(false);
    stubStorage({ si_signed_in_before: '1' });
    expect(hasSignedInBefore()).toBe(true);
    stubStorage({ token: 'x' });
    expect(hasSignedInBefore()).toBe(true);
    stubStorage({ refresh_token: 'x' });
    expect(hasSignedInBefore()).toBe(true);
  });

  it('writes the flag', () => {
    const data: Record<string, string> = {};
    stubStorage(data);
    markSignedInBefore();
    expect(data.si_signed_in_before).toBe('1');
  });

  it('treats unreadable or unwritable storage as first-time without throwing', () => {
    const boom = () => { throw new Error('denied'); };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(hasSignedInBefore()).toBe(false);
    expect(() => markSignedInBefore()).not.toThrow();
  });
});


describe('registerPathWithNext', () => {
  it.each([
    '/invoices',
    '/oauth/consent?request_id=7',
    '/oauth/consent?request_id=a%2Fb&scope=invoices+read#confirm',
  ])('round-trips the return path %s', (from) => {
    const path = registerPathWithNext(from);
    expect(path).toBe(`/register?${new URLSearchParams({ next: from })}`);
    expect(new URLSearchParams(path.split('?')[1]).get('next')).toBe(from);
  });

  it.each([
    '/', '', null, undefined, 'https://evil.example', '//evil.example',
    '/\\evil.example', '/\t/evil.example', `/${'a'.repeat(2048)}`,
  ])('omits a redundant or unsafe return path %s', (from) => {
    expect(registerPathWithNext(from)).toBe('/register');
  });
});
