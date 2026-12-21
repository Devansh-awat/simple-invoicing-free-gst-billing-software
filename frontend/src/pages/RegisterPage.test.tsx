import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({
  value: { password_signup_enabled: true, password_reset_enabled: true, providers: [{ id: 'google', name: 'Google' }], isLoading: false },
}));
vi.mock('../hooks/useAuthConfig', () => ({ useAuthConfig: () => config.value }));

import RegisterPage from './RegisterPage';
import { PENDING_CHECK_EMAIL_KEY } from '../utils/checkEmail';

function render(entry = '/register') {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[entry]}>
      <RegisterPage />
    </MemoryRouter>,
  ).replace(/<!-- -->/g, '');
}

describe('RegisterPage', () => {
  beforeEach(() => {
    config.value = { password_signup_enabled: true, password_reset_enabled: true, providers: [{ id: 'google', name: 'Google' }], isLoading: false };
  });

  it('says what the app is and that it is free, with the password hint under the button', () => {
    const html = render();
    expect(html).toContain('<p class="eyebrow">Simple Invoicing</p>');
    expect(html).toContain('Free GST billing');
    expect(html).toContain('No credit card · No time limit');
    expect(html).not.toContain('Start invoicing');
    expect(html).not.toContain('then you can set up your company');
    const hint = "We'll email you a link to choose your password.".replace("'", '&#x27;');
    expect(html).toContain(hint);
    expect(html.indexOf('Create account</button>')).toBeLessThan(html.indexOf(hint));
    expect(html.indexOf('No credit card')).toBeLessThan(html.indexOf('Continue with Google'));
  });

  it('shows no password hint when email sign-up is off, but keeps the header', () => {
    config.value = { ...config.value, password_signup_enabled: false };
    const html = render();
    expect(html).toContain('Free GST billing');
    expect(html).toContain('No credit card · No time limit');
    expect(html).not.toContain('choose your password');
    expect(html).not.toContain('<form');
  });

  it('offers Sign in once, under the page text, and says Continue with Google', () => {
    const html = render();
    expect(html.match(/Already have an account\?/g)).toHaveLength(1);
    expect(html.indexOf('Already have an account?')).toBeLessThan(html.indexOf('Continue with Google'));
    expect(html).toContain('Continue with Google');
    expect(html).not.toContain('Sign up with Google');
    expect(html).toContain('Works for new and existing Google accounts.');
    expect(html).toContain('or sign up with your email');
  });

  it('has no Google button or hint when Google is not configured', () => {
    config.value = { ...config.value, providers: [] };
    const html = render();
    expect(html).not.toContain('Google');
    expect(html).toContain('Already have an account?');
  });

  it('carries next through the Sign in link and the Google button', () => {
    const html = render('/register?next=%2Finvoices%3Futm_source%3Dchatgpt.com');
    // A normal link: Sign in never redirects back to Create account, so there
    // is nothing to bounce, and signing in lands on the deep link.
    expect(html).toContain('href="/login?next=%2Finvoices%3Futm_source%3Dchatgpt.com"');
    expect(html).toContain('next=%2Finvoices%3Futm_source%3Dchatgpt.com');
  });

  it('drops next from both when the page was opened directly', () => {
    const html = render();
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('next=%2Finvoices');
  });

  it('drops an unsafe next from both', () => {
    const html = render('/register?next=%2F%2Fevil.com');
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('evil.com');
  });

  describe('coming back in this browser', () => {
    function stubStored(value: string | null) {
      vi.stubGlobal('window', {
        localStorage: { getItem: () => value, setItem: vi.fn(), removeItem: vi.fn() },
      });
    }
    afterEach(() => vi.unstubAllGlobals());

    it('shows Check your email again for an address sent within 24 hours', () => {
      stubStored(JSON.stringify({ email: 'a@example.com', sentAt: Date.now() - 60_000 }));
      const html = render();
      expect(html).toContain('Check your email');
      expect(html).toContain('<p class="sent-address">a@example.com</p>');
      expect(html).not.toContain('<form');
    });

    it('shows the form when the saved state is older than 24 hours or absent', () => {
      stubStored(JSON.stringify({ email: 'a@example.com', sentAt: Date.now() - 25 * 3600_000 }));
      expect(render()).toContain('<form');
      stubStored(null);
      expect(render()).toContain('<form');
      expect(PENDING_CHECK_EMAIL_KEY).toBeTruthy();
    });
  });
});
