import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { captureEvent } from '../lib/analytics';
import { mailLinkFor } from '../utils/checkEmail';
import { isInAppBrowser } from '../utils/inAppBrowser';
import { loginPathWithNext } from '../utils/nextPath';

type Props = {
  email: string;
  onChangeAddress: () => void;
  onResend: () => void;
  toasts: ReactNode;
  /** Where sign-in should land afterwards, carried from the sign-up page. */
  next?: string;
  /** Injected by tests; defaults to the browser's own. */
  userAgent?: string;
};

const TAP_HEIGHT = { minHeight: '44px' } as const;

// Shown after email sign-up. The address gets its own line so a typo is easy to
// spot, with a way back to the form (name and email still filled in). The steps
// match the real email: subject in backend/src/services/platform_mail.py, button
// in email_templates/verify_email.html. Change them together.
export default function CheckEmailNotice({
  email,
  onChangeAddress,
  onResend,
  toasts,
  next,
  userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent,
}: Props) {
  const mail = mailLinkFor(email, isInAppBrowser(userAgent));
  return (
    <>
      <div>
        <p className="eyebrow">Almost there</p>
        <h2 className="page-title">Check your email</h2>
        <p className="section-copy">We sent a link to:</p>
        <p className="sent-address">{email}</p>
        <button type="button" className="link-button link-button--tap" onClick={onChangeAddress}>
          Wrong address? Change it
        </button>
        <ol className="section-copy" style={{ listStyle: 'decimal', paddingLeft: '1.25em', display: 'grid', gap: '8px' }}>
          <li>
            Open the email from <strong>Simple Invoicing</strong>: &ldquo;Confirm your email address&rdquo;.
          </li>
          <li>
            Tap <strong>Confirm and choose a password</strong>.
          </li>
          <li>Choose a password. You&rsquo;re in.</li>
        </ol>
      </div>
      {toasts}
      {mail ? (
        <a
          className="button button--primary"
          style={TAP_HEIGHT}
          href={mail.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => captureEvent('check_email_open_mail_clicked', { provider: mail.provider })}
        >
          {mail.label}
        </a>
      ) : null}
      {/* Someone who already has an account gets a "You already have an
          account" email instead of the confirmation steps above, often on a
          second device. The title starts with that email's subject, so a new
          sign-up can tell this box is not for them (#1844). The address goes
          in router state, never the URL, and LoginPage pre-fills it. */}
      <div className="marketplace-note marketplace-note--emphasis in-app-notice">
        <strong className="in-app-notice__title">Got &ldquo;You already have an account&rdquo; instead?</strong>
        <p className="muted-text" style={{ margin: 0 }}>
          This address already has an account. Sign in with your password, or with Google if you used it before.
        </p>
        <Link
          to={loginPathWithNext(next)}
          state={{ email }}
          className="button button--ghost in-app-notice__copy"
        >
          Sign in
        </Link>
      </div>
      <p className="muted-text" style={{ margin: 0 }}>
        Not in your inbox? Look in Spam or Promotions. The link works for 24 hours.
      </p>
      <button type="button" className="button button--ghost" style={TAP_HEIGHT} onClick={onResend}>
        Send the email again
      </button>
    </>
  );
}
