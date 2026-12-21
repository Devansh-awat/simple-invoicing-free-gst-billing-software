import type { ReactNode } from 'react';
import { useRef } from 'react';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useDialogFocus } from '../hooks/useDialogFocus';

type ConfirmDialogProps = {
  /** Message to display in the dialog */
  message: ReactNode;
  /** Called when user confirms the action */
  onConfirm: () => void;
  /** Called when user cancels the action */
  onCancel: () => void;
  /** Optional custom title for the dialog */
  title?: string;
  /** Optional custom confirm button text (defaults to "Delete") */
  confirmText?: string;
  /** Optional custom cancel button text (defaults to "Cancel") */
  cancelText?: string;
  /** Optional danger level - affects confirm button styling */
  danger?: boolean;
  /** Disables the confirm button while the action is in flight */
  confirmDisabled?: boolean;
  /** Error message shown inside a .form-error alert box in place of the confirm prompt */
  error?: ReactNode;
  /** Custom footer actions replacing the default Cancel/Confirm buttons */
  actions?: ReactNode;
};

/**
 * A reusable confirmation dialog component.
 * Displays a modal with a message and Cancel/Confirm buttons.
 * Used for confirming destructive actions like delete.
 */
export default function ConfirmDialog({
  message,
  onConfirm,
  onCancel,
  title = 'Confirm action',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
  confirmDisabled = false,
  error,
  actions,
}: ConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEscapeClose(onCancel);
  useDialogFocus(panelRef, { initialFocus: cancelBtnRef });

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-message"
      onClick={onCancel}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '400px', outline: 'none' }}
      >
        <div className="panel__header">
          <h2 id="confirm-dialog-title" className="nav-panel__title">{title}</h2>
        </div>
        {error ? (
          <div id="confirm-dialog-message" className="form-error" role="alert" style={{ margin: '16px 0' }}>
            {error}
          </div>
        ) : (
          <p id="confirm-dialog-message" style={{ margin: '16px 0' }}>{message}</p>
        )}
        {actions ?? (
          <div className="button-row" style={{ justifyContent: 'flex-end', gap: '12px' }}>
            <button
              ref={cancelBtnRef}
              type="button"
              className="button button--ghost"
              onClick={onCancel}
              title={cancelText}
              aria-label={cancelText}
              data-initial-focus="true"
            >
              {cancelText}
            </button>
            <button
              type="button"
              className={`button ${danger ? 'button--danger' : 'button--primary'}`}
              onClick={onConfirm}
              title={confirmText}
              aria-label={confirmText}
              disabled={confirmDisabled}
            >
              {confirmText}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
