import { useRef, useState, type ReactNode } from 'react';
import ModalCloseButton from './ModalCloseButton';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useDialogFocus } from '../hooks/useDialogFocus';
import api, { getApiErrorMessage } from '../api/client';

export type EmailType = 'invoice' | 'statement' | 'reminder' | 'salesReport';

type SendEmailModalProps = {
  type: EmailType;
  entityId: number;
  defaultTo: string;
  defaultSubject: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  fromDate?: string;
  toDate?: string;
  /** Sales report (#1551): the All / Paid / Unpaid chip the PDF follows. */
  status?: 'all' | 'paid' | 'unpaid';
  /** A line under To, e.g. when the recipient has no email saved. */
  toHint?: ReactNode;
  /** A line under Message, e.g. the name of the attached PDF. */
  messageHint?: ReactNode;
  /** Send Email stays off until this says yes; by default any non-empty To. */
  canSendTo?: (to: string) => boolean;
};

type EmailPayload = {
  to: string;
  cc?: string;
  subject: string;
  message?: string;
  from_date?: string;
  to_date?: string;
  status?: string;
};

/** Only shown after the API call has returned success; the send itself is synchronous. */
export function emailSentMessage(type: EmailType, recipient: string) {
  switch (type) {
    case 'invoice':
      return `Invoice emailed to ${recipient}`;
    case 'statement':
      return `Statement emailed to ${recipient}`;
    case 'salesReport':
      return `Sales report emailed to ${recipient}`;
    default:
      return `Payment reminder emailed to ${recipient}`;
  }
}

export default function SendEmailModal({
  type,
  entityId,
  defaultTo,
  defaultSubject,
  onClose,
  onSuccess,
  onError,
  fromDate,
  toDate,
  status,
  toHint,
  messageHint,
  canSendTo = (value) => Boolean(value.trim()),
}: SendEmailModalProps) {
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(defaultSubject);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  // Set only once the API call has succeeded; the dialog then says so instead of vanishing.
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEscapeClose(onClose);

  const panelRef = useRef<HTMLDivElement>(null);
  useDialogFocus(panelRef);

  const getEndpoint = () => {
    switch (type) {
      case 'invoice':
        return `/email/invoice/${entityId}`;
      case 'statement':
        return `/email/ledger-statement/${entityId}`;
      case 'reminder':
        return `/email/payment-reminder/${entityId}`;
      case 'salesReport':
        return `/email/sales-report/${entityId}`;
      default:
        throw new Error(`Unknown email type: ${type}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!to.trim()) {
      onError('Recipient email is required');
      return;
    }

    setSending(true);
    try {
      const payload: EmailPayload = {
        to: to.trim(),
        cc: cc.trim() || undefined,
        subject: subject.trim(),
        message: message.trim() || undefined,
      };
      if ((type === 'statement' || type === 'salesReport') && fromDate && toDate) {
        payload.from_date = fromDate;
        payload.to_date = toDate;
      }
      if (type === 'salesReport') payload.status = status ?? 'all';
      await api.post(getEndpoint(), payload);
      setSentTo(payload.to);
    } catch (err) {
      onError(getApiErrorMessage(err, 'Failed to send email'));
    } finally {
      setSending(false);
    }
  };

  const getSentMessage = (recipient: string) => emailSentMessage(type, recipient);

  const handleDone = () => {
    if (sentTo) onSuccess(getSentMessage(sentTo));
    onClose();
  };

  const getTitle = () => {
    switch (type) {
      case 'invoice':
        return 'Email Invoice';
      case 'statement':
        return 'Email Statement';
      case 'reminder':
        return 'Send Payment Reminder';
      default:
        return 'Send Email';
    }
  };

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="send-email-title">
      <div ref={panelRef} tabIndex={-1} className="modal-panel" onClick={(e) => e.stopPropagation()} style={{ outline: 'none' }}>
        <div className="panel__header">
          <div>
            <p className="eyebrow">Compose email</p>
            <h2 id="send-email-title" className="nav-panel__title">{getTitle()}</h2>
          </div>
          <ModalCloseButton onClick={sentTo ? handleDone : onClose} label="Close compose email" />
        </div>

        {sentTo ? (
          <div className="stack">
            <p role="status" style={{ color: 'var(--color-success-text)', fontWeight: 600 }}>{getSentMessage(sentTo)}</p>
            <div className="button-row">
              <button type="button" className="button button--primary" onClick={handleDone} autoFocus>
                Done
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="stack">
          <div className="field-grid">
            <div className="field">
              <label htmlFor="email-to">To *</label>
              <input
                id="email-to"
                type="email"
                className="input"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                required
                disabled={sending}
                placeholder="recipient@example.com"
              />
              {toHint ? <p className="field-hint" style={{ margin: 0 }}>{toHint}</p> : null}
            </div>

            <div className="field">
              <label htmlFor="email-cc">CC</label>
              <input
                id="email-cc"
                type="email"
                className="input"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                disabled={sending}
                placeholder="cc@example.com"
              />
            </div>
          </div>

          <div className="field--full">
            <label htmlFor="email-subject">Subject</label>
            <input
              id="email-subject"
              type="text"
              className="input"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              disabled={sending}
              required
            />
          </div>

          <div className="field--full">
            <label htmlFor="email-message">Message</label>
            <textarea
              id="email-message"
              className="textarea"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={sending}
              placeholder="Optional custom message..."
            />
            {messageHint ? <p className="field-hint" style={{ margin: 0 }}>{messageHint}</p> : null}
          </div>

          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={onClose}
              disabled={sending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="button button--primary"
              disabled={sending || !canSendTo(to)}
            >
              {sending ? 'Sending...' : 'Send Email'}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
