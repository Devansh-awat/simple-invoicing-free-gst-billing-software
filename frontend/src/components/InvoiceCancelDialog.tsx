import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import api, {
  getApiErrorMessage,
  getInvoiceCancelBlockers,
  type InvoiceCancelBlockers,
} from '../api/client';
import ConfirmDialog from './ConfirmDialog';
import StatusToasts from './StatusToasts';
import { markSaved } from '../utils/savedMark';
import { useInvoiceCancelStore } from '../store/useInvoiceCancelStore';
import { invoiceQueryKeys } from '../features/invoices/queryKeys';
import { invoiceCancelConfirmMessage, invoiceToastMessage } from '../utils/invoiceToast';
import { withCancelRepeatLine } from '../utils/invoiceRepeat';

type CancelBlockerLink = {
  key: string;
  label: string;
  to: string;
};

export function formatCancelBlockerError(
  err: unknown,
): { message: string; links: CancelBlockerLink[] } {
  const blockers: InvoiceCancelBlockers | null = getInvoiceCancelBlockers(err);
  if (!blockers) {
    return {
      message: getApiErrorMessage(err, 'Unable to cancel invoice'),
      links: [],
    };
  }

  const { payments, creditNotes } = blockers;
  const links: CancelBlockerLink[] = [
    ...payments.map((p) => ({
      key: `payment-${p.id}`,
      label: p.kind === 'receipt' ? `Open receipt ${p.number}` : `Open payment ${p.number}`,
      to: p.ledger_id ? `/ledgers/${p.ledger_id}?payment_id=${p.id}` : '/cash-bank',
    })),
    ...creditNotes.map((cn) => ({
      key: `cn-${cn.id}`,
      label: `Open credit note ${cn.number}`,
      to: `/credit-notes?cn_id=${cn.id}`,
    })),
  ];

  if (payments.length > 0 && creditNotes.length > 0) {
    return {
      message: "This bill can't be cancelled yet. Clear both of these first, then cancel the bill.",
      links,
    };
  }
  if (payments.length === 1) {
    const p = payments[0];
    const noun = p.kind === 'receipt' ? 'payment receipt' : 'payment';
    const ref = p.kind === 'receipt' ? 'receipt' : 'payment';
    return {
      message: `This bill is part of ${noun} ${p.number}. Remove it from that ${ref} first, then cancel the bill.`,
      links,
    };
  }
  if (payments.length > 1) {
    const allReceipts = payments.every((p) => p.kind === 'receipt');
    const allPayments = payments.every((p) => p.kind === 'payment');
    const noun = allReceipts ? 'payment receipts' : allPayments ? 'payments' : 'payments/receipts';
    const numbers = payments.map((p) => p.number).join(', ');
    return {
      message: `This bill is part of ${noun} ${numbers}. Remove it from them first, then cancel the bill.`,
      links,
    };
  }
  if (creditNotes.length === 1) {
    return {
      message: `This bill has credit note ${creditNotes[0].number} against it. Cancel the credit note first, then cancel the bill.`,
      links,
    };
  }
  if (creditNotes.length > 1) {
    const numbers = creditNotes.map((cn) => cn.number).join(', ');
    return {
      message: `This bill has credit notes ${numbers} against it. Cancel them first, then cancel the bill.`,
      links,
    };
  }

  return {
    message: getApiErrorMessage(err, 'Unable to cancel invoice'),
    links: [],
  };
}

export default function InvoiceCancelDialog() {
  const {
    pendingCancelId,
    pendingCancelNumber,
    pendingCancelLines,
    pendingCancelProducts,
    pendingCancelVoucherType,
    pendingCancelRepeats,
    dismissCancel,
  } = useInvoiceCancelStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [success, setSuccess] = useState('');
  const [cancelError, setCancelError] = useState<{ message: string; links: CancelBlockerLink[] } | null>(null);

  useEffect(() => {
    setCancelError(null);
  }, [pendingCancelId]);

  const cancelMutation = useMutation({
    mutationFn: ({ id }: { id: number; message: string }) => api.delete(`/invoices/${id}`),
    onSuccess: (_res, { message }) => {
      setCancelError(null);
      dismissCancel();
      setSuccess(message);
      // If only the refresh of the Invoice Feed fails, its toast says the cancel was saved (#1778).
      markSaved();
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    },
    onError: (err) => {
      setCancelError(formatCancelBlockerError(err));
    },
  });

  function handleConfirm() {
    if (pendingCancelId === null) return;
    setCancelError(null);
    cancelMutation.mutate({
      id: pendingCancelId,
      message: invoiceToastMessage({
        action: 'cancel',
        voucherType: pendingCancelVoucherType ?? undefined,
        number: pendingCancelNumber,
        lines: pendingCancelLines,
        products: pendingCancelProducts,
      }),
    });
  }

  function handleClose() {
    setCancelError(null);
    dismissCancel();
  }

  function handleOpenBlocker(to: string) {
    setCancelError(null);
    dismissCancel();
    navigate(to);
  }

  const label = pendingCancelNumber ?? (pendingCancelId ? `#${pendingCancelId}` : null);

  let errorActions = undefined;
  if (cancelError) {
    const { links } = cancelError;
    if (links.length === 1) {
      errorActions = (
        <div className="button-row" style={{ justifyContent: 'flex-end', gap: '12px' }}>
          <button type="button" className="button button--ghost" onClick={handleClose}>
            Close
          </button>
          <button
            type="button"
            className="button button--primary"
            onClick={() => handleOpenBlocker(links[0].to)}
          >
            {links[0].label}
          </button>
        </div>
      );
    } else if (links.length > 1) {
      errorActions = (
        <div className="button-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px' }}>
          {links.map((link) => (
            <button
              key={link.key}
              type="button"
              className="button button--secondary"
              onClick={() => handleOpenBlocker(link.to)}
            >
              {link.label}
            </button>
          ))}
          <button type="button" className="button button--ghost" onClick={handleClose}>
            Close
          </button>
        </div>
      );
    } else {
      errorActions = (
        <div className="button-row" style={{ justifyContent: 'flex-end', gap: '12px' }}>
          <button type="button" className="button button--ghost" onClick={handleClose}>
            Close
          </button>
        </div>
      );
    }
  }

  return (
    <>
      {pendingCancelId !== null && (
        <ConfirmDialog
          title="Cancel invoice"
          message={withCancelRepeatLine(invoiceCancelConfirmMessage({
            number: label,
            voucherType: pendingCancelVoucherType,
            lines: pendingCancelLines,
            products: pendingCancelProducts,
          }), pendingCancelRepeats)}
          cancelText="Keep invoice"
          confirmText="Cancel invoice"
          danger
          confirmDisabled={cancelMutation.isPending}
          error={cancelError?.message}
          actions={errorActions}
          onConfirm={handleConfirm}
          onCancel={handleClose}
        />
      )}
      <StatusToasts
        success={success}
        error=""
        onClearSuccess={() => setSuccess('')}
        onClearError={() => {}}
      />
    </>
  );
}
