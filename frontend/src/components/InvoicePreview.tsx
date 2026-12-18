import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, Download, FileJson, IndianRupee, Mail, Printer, Share2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useOverlayClose } from '../hooks/useOverlayClose';
import api from '../api/client';
import type { CompanyAccount, EwayBillSettings, Invoice } from '../types/api';
import { formatInvoiceDateLabel } from '../utils/invoiceDueDate.ts';
import { copyTextToClipboard } from '../utils/clipboard';
import { printPdf } from '../utils/printPdf';
import formatCurrency from '../utils/formatting';
import InvoiceCreditChip from './InvoiceCreditChip';
import SendEmailModal from './SendEmailModal';
import EwayBillModal from './EwayBillModal';
import ShareModal from './ShareModal';
import PreviewToolbar from './PreviewToolbar';
import CopiesStepper from './CopiesStepper';
import PaperSizePicker from './PaperSizePicker';
import PrintPaperStrip from './PrintPaperStrip';
import { usePaperChoice } from '../hooks/usePaperChoice';
import { fetchCompanyProfile } from '../features/invoices/api';
import { fetchSalesPersons, salesPersonQueryKeys } from '../features/salesPersons/api';
import { removedSalesPersonIds, salesPersonLabel } from '../features/salesPersons/salesPersons';
import ReceiptModal from './ReceiptModal';
import { canRecordPayment } from '../utils/invoicePayment';
import { lacksInvoiceBankDetails } from '../utils/invoiceBankNotice';
import BankDetailsNotice from './BankDetailsNotice';
import { useAuth } from '../context/AuthContext';
import { usePdfDownload } from '../hooks/usePdfDownload';
import PdfLoadFailed from './PdfLoadFailed';
import { PDF_BUSY_LABEL, PDF_BUSY_TITLE, PDF_REQUEST_TIMEOUT_MS, pdfDownloadErrorMessage, pdfFileNameFor } from '../utils/pdfDownload';

type InvoicePreviewProps = {
  invoice: Invoice;
  onClose: () => void;
  onError?: (message: string) => void;
  /** Called with "<file>.pdf downloaded. Check your Downloads." after Download saves the PDF. */
  onSuccess?: (message: string) => void;
  /**
   * Offers "Record payment" on unpaid sales invoices. Saving closes the preview
   * and calls this so the page behind can reload; without it the action is
   * left out, since the figures behind the preview would go stale.
   */
  onPaymentRecorded?: (message: string) => void;
};

export default function InvoicePreview({ invoice, onClose, onError, onSuccess, onPaymentRecorded }: InvoicePreviewProps) {
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [showEwayBillModal, setShowEwayBillModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Bumped by "Try again" to load the preview PDF once more.
  const [reloadKey, setReloadKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [copies, setCopies] = useState(1);
  const [paper, setPaper, requestPaper] = usePaperChoice();
  /* Who made the sale (#1483): on screen only, while the company has sales persons on.
     The same query as the paper choice above, so no second request. */
  const { data: companyProfile } = useQuery({ queryKey: ['company', 'profile'], queryFn: fetchCompanyProfile, staleTime: 60_000 });
  const salesPersonsOn = Boolean(companyProfile?.enable_sales_persons);
  /* The same list the Invoice Feed uses, so a removed person reads `Imran (removed)` here too. */
  const { data: salesPersons } = useQuery({
    queryKey: salesPersonQueryKeys.list(true),
    queryFn: () => fetchSalesPersons(true),
    enabled: salesPersonsOn,
  });
  const salesPersonName = salesPersonsOn ? salesPersonLabel(invoice, removedSalesPersonIds(salesPersons)) : '';
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [pdfError, setPdfError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const [ewaySettings, setEwaySettings] = useState<EwayBillSettings | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'idle' | 'copied' | 'error'>('idle');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const retryingRef = useRef(false);
  // Set when "Try again" is pressed: if the PDF then loads, focus moves to Download (the
  // button it was on is gone), so a keyboard user does not drop to the page.
  const focusDownloadRef = useRef(false);
  const copyFeedbackTimer = useRef<number | null>(null);
  const copyAttempt = useRef(0);
  const invoiceLabel = invoice.invoice_number || `#${invoice.id}`;

  useEffect(() => {
    setCopyFeedback('idle');
    return () => {
      copyAttempt.current += 1;
      if (copyFeedbackTimer.current !== null) window.clearTimeout(copyFeedbackTimer.current);
    };
  }, [invoiceLabel]);

  // The email and share modals stacked on top close themselves on Escape;
  // without this guard the same keypress tears down the preview behind them.
  useEscapeClose(useCallback(() => {
    // Escape closes the open menu first, then the preview -- otherwise opening
    // the menu and hitting Escape would dismiss the whole dialog underneath it.
    if (menuOpen) { setMenuOpen(false); return; }
    if (!showEmailModal && !showShareModal && !showEwayBillModal && !showPaymentModal) onClose();
  }, [menuOpen, showEmailModal, showShareModal, showEwayBillModal, showPaymentModal, onClose]));

  // Only sales invoices get a bill, so nothing else needs these settings.
  const ewayEligible = invoice.voucher_type === 'sales' && invoice.status === 'active';
  useEffect(() => {
    if (!ewayEligible) return;
    let isMounted = true;
    api.get<EwayBillSettings>('/eway-bill/settings')
      .then((res) => { if (isMounted) setEwaySettings(res.data); })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [ewayEligible]);
  const { isAdmin } = useAuth();
  const [missingBank, setMissingBank] = useState(false);
  useEffect(() => {
    setMissingBank(false);
    if (!ewayEligible || !isAdmin) return;
    let isMounted = true;
    api.get<CompanyAccount[]>('/company-accounts/')
      .then((res) => { if (isMounted) setMissingBank(lacksInvoiceBankDetails(res.data)); })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [ewayEligible, isAdmin, invoice.id]);
  const ewayThreshold = Number(invoice.igst_amount) > 0
    ? ewaySettings?.eway_interstate_threshold
    : ewaySettings?.eway_local_threshold;
  const showEwayBill = ewayEligible && Boolean(ewaySettings?.eway_enabled) && (
    Boolean(ewaySettings?.eway_always_show_button) || Number(invoice.total_amount) > (ewayThreshold ?? 0)
  );

  useEffect(() => {
    let isMounted = true;
    let objectUrlToRevoke: string | null = null;

    const loadPdf = async () => {
      setLoadingPdf(true);
      // A retry keeps the message and its button on screen, so focus stays on the button.
      if (!retryingRef.current) setPdfError('');
      setPdfUrl(null);
      setPreviewFailed(false);

      try {
        const response = await api.get(`/invoices/${invoice.id}/pdf?copies=${copies}${requestPaper ? `&paper=${requestPaper}` : ''}`, {
          responseType: 'blob',
          timeout: PDF_REQUEST_TIMEOUT_MS,
        });
        const nextUrl = window.URL.createObjectURL(response.data as Blob);
        objectUrlToRevoke = nextUrl;

        if (!isMounted) {
          window.URL.revokeObjectURL(nextUrl);
          return;
        }
        setPdfError('');
        setPdfUrl(nextUrl);
      } catch (err) {
        if (!isMounted) return;
        const message = await pdfDownloadErrorMessage(err);
        if (!isMounted) return;
        setPdfError(message);
        onError?.(message);
      } finally {
        if (isMounted) {
          retryingRef.current = false;
          setRetrying(false);
          setLoadingPdf(false);
        }
      }
    };

    if (copies > 0) {
      loadPdf();
    }

    return () => {
      isMounted = false;
      if (objectUrlToRevoke) {
        window.URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [invoice.id, copies, requestPaper, reloadKey]);

  useEffect(() => {
    if (!focusDownloadRef.current || !pdfUrl || loadingPdf) return;
    focusDownloadRef.current = false;
    viewerRef.current?.closest('.modal-panel')?.querySelector<HTMLButtonElement>('button[title="Download invoice PDF"]')?.focus();
  }, [pdfUrl, loadingPdf]);

  const handleRetry = () => {
    retryingRef.current = true;
    focusDownloadRef.current = true;
    setRetrying(true);
    setReloadKey((key) => key + 1);
  };

  const { busy: downloading, download: handleDownloadPdf } = usePdfDownload({
    fileName: pdfFileNameFor('invoice', invoice.invoice_number || invoice.id),
    // pdfUrl is cleared whenever the copies or paper size change, so a set one is current.
    readyUrl: pdfUrl && !loadingPdf ? pdfUrl : null,
    fetchBlob: async () => {
      const response = await api.get(`/invoices/${invoice.id}/pdf?copies=${copies}${requestPaper ? `&paper=${requestPaper}` : ''}`, {
        responseType: 'blob',
        timeout: PDF_REQUEST_TIMEOUT_MS,
      });
      return response.data as Blob;
    },
    onSuccess,
    onError,
  });

  const handlePrintPdf = () => {
    printPdf(iframeRef.current, pdfUrl);
  };

  const handleOpenInNewTab = () => {
    if (!pdfUrl) return;
    window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCopyInvoiceNumber = async () => {
    const attempt = ++copyAttempt.current;
    const copied = await copyTextToClipboard(invoiceLabel);
    if (attempt !== copyAttempt.current) return;

    setCopyFeedback(copied ? 'copied' : 'error');
    if (copyFeedbackTimer.current !== null) window.clearTimeout(copyFeedbackTimer.current);
    copyFeedbackTimer.current = window.setTimeout(() => {
      if (attempt === copyAttempt.current) setCopyFeedback('idle');
    }, 2000);
  };
  // The backend reads voucher_type off the invoice, so one share button covers
  // both books — only the wording the customer reads has to change.
  const showRecordPayment = Boolean(onPaymentRecorded) && canRecordPayment(invoice);
  const documentNoun = invoice.voucher_type === 'purchase' ? 'Purchase invoice' : invoice.bill_of_supply ? 'Bill of Supply' : 'Invoice';
  const canSend = invoice.status !== 'cancelled';
  const downloadAction = {
    label: 'Download',
    icon: <Download size={16} aria-hidden="true" />,
    onClick: () => void handleDownloadPdf(),
    title: 'Download invoice PDF',
    busy: downloading,
    busyLabel: PDF_BUSY_LABEL,
    busyTitle: PDF_BUSY_TITLE,
  };

  const overlayClose = useOverlayClose(onClose, menuOpen);

  return (
    <div className="modal-overlay" {...overlayClose} role="dialog" aria-modal="true" aria-labelledby="invoice-preview-title">
      <div className="modal-panel modal-panel--invoice-preview">
        <PreviewToolbar
          eyebrow="Invoice preview"
          titleId="invoice-preview-title"
          title={`${documentNoun} ${invoice.invoice_number || `#${invoice.id}`}`}
          titleNumber={invoice.invoice_number || `#${invoice.id}`}
          phoneNoun={invoice.voucher_type === 'purchase' ? 'Purchase' : undefined}
          titleAdornment={
            <span className="invoice-number-copy">
              <button
                type="button"
                className="invoice-number-copy__button"
                onClick={() => void handleCopyInvoiceNumber()}
                title="Copy invoice number"
                aria-label="Copy invoice number"
              >
                {copyFeedback === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              </button>
              <span className="invoice-number-copy__feedback" role="status" aria-live="polite">
                {copyFeedback === 'copied' ? 'Copied' : copyFeedback === 'error' ? 'Unable to copy' : ''}
              </span>
            </span>
          }
          meta={
            <>
              {formatInvoiceDateLabel(invoice.invoice_date)}
              {invoice.due_date ? ` · Due ${formatInvoiceDateLabel(invoice.due_date)}` : ' · No due date'}
              {invoice.source_quotation_number ? (
                <>
                  {' · Created from '}
                  <Link to={`/quotations?search=${encodeURIComponent(invoice.source_quotation_number)}`}>
                    {invoice.source_quotation_number}
                  </Link>
                </>
              ) : null}
              {invoice.source_challan_number ? (
                <>
                  {' · Against challan '}
                  <Link to={`/delivery-challans?search=${encodeURIComponent(invoice.source_challan_number)}`}>
                    {invoice.source_challan_number}
                  </Link>
                  {invoice.source_challan_date ? ` dated ${formatInvoiceDateLabel(invoice.source_challan_date)}` : null}
                </>
              ) : null}
              {salesPersonName ? ` · Sales person: ${salesPersonName}` : null}
              {(invoice.tds_amount ?? 0) > 0 ? (
                <>
                  {' · '}
                  {invoice.voucher_type === 'purchase' ? 'Paid to supplier' : 'Received'}{' '}
                  {formatCurrency(invoice.paid_amount, invoice.company_currency_code || 'INR')}
                  {' · '}
                  {invoice.voucher_type === 'purchase' ? 'TDS deducted' : 'TDS deducted by customer'}{' '}
                  {formatCurrency(invoice.tds_amount ?? 0, invoice.company_currency_code || 'INR')}
                </>
              ) : null}
            </>
          }
          metaExtra={invoice.credit_notes?.length ? (
            <InvoiceCreditChip invoice={invoice} currencyCode={invoice.company_currency_code || 'INR'} className="invoice-credit-chip--view" />
          ) : undefined}
          primary={canSend ? {
            label: 'Share',
            icon: <Share2 size={16} aria-hidden="true" />,
            onClick: () => setShowShareModal(true),
            title: 'Share a link to this invoice',
          } : downloadAction}
          secondary={[
            ...(canSend ? [{
              // Emailing the invoice is one of the two ways it reaches the
              // customer at all, so it belongs in the row beside Share. Folded
              // into the overflow menu it stopped being used entirely — nobody
              // opens a "…" hunting for the thing they came here to do.
              label: 'Email',
              icon: <Mail size={16} aria-hidden="true" />,
              onClick: () => setShowEmailModal(true),
              title: 'Email invoice',
            }] : []),
            {
              label: 'Print',
              icon: <Printer size={16} aria-hidden="true" />,
              onClick: handlePrintPdf,
              disabled: !pdfUrl || loadingPdf || previewFailed,
              title: 'Print invoice',
              overflowOnPhone: true,
            },
            ...(canSend ? [downloadAction] : []),
            ...(showRecordPayment ? [{
              label: 'Record payment',
              icon: <IndianRupee size={16} aria-hidden="true" />,
              onClick: () => setShowPaymentModal(true),
              title: 'Record a payment received for this invoice',
            }] : []),
            // A fourth button, past PreviewToolbar's usual three: people open the
            // preview to do this, and nobody found it behind the "…".
            ...(showEwayBill ? [{
              label: 'E-Way Bill',
              icon: <FileJson size={16} aria-hidden="true" />,
              onClick: () => setShowEwayBillModal(true),
              title: 'Generate E-Way Bill JSON',
              overflowOnPhone: true,
            }] : []),
          ]}
          menuExtra={<><CopiesStepper value={copies} onChange={setCopies} /><PaperSizePicker value={paper} onChange={setPaper} viewOf="invoice" /></>}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
          onClose={onClose}
          closeLabel="Close invoice preview"
        />

        <PrintPaperStrip paper={paper} menuOpen={menuOpen} onOpenMenu={() => setMenuOpen(true)} />

        {missingBank ? <BankDetailsNotice /> : null}

        <div
          ref={viewerRef}
          className={`invoice-pdf-viewer${pdfError && (!loadingPdf || retrying) ? ' invoice-pdf-viewer--message' : ''}`}
          aria-live="polite"
        >
          {loadingPdf && !retrying ? <p className="muted-text">Loading PDF preview...</p> : null}
          {pdfError && (!loadingPdf || retrying) ? (
            <PdfLoadFailed message={pdfError} retrying={retrying} onRetry={handleRetry} />
          ) : null}
          {!loadingPdf && previewFailed && pdfUrl ? (
            <div style={{ display: 'grid', gap: '10px', justifyItems: 'center', textAlign: 'center', padding: '16px' }}>
              <p className="muted-text">PDF preview is unavailable in this browser.</p>
              <button
                type="button"
                className="button button--primary"
                onClick={handleOpenInNewTab}
                title="Open PDF in a new browser tab"
                aria-label="Open PDF in a new browser tab"
              >
                Open in New Tab
              </button>
            </div>
          ) : null}
          {!loadingPdf && pdfUrl && !previewFailed ? (
            <iframe
              ref={iframeRef}
              title={`Invoice ${invoice.invoice_number || invoice.id} PDF preview`}
              src={`${pdfUrl}#navpanes=0&toolbar=1&statusbar=0&messages=0`}
              className="invoice-pdf-viewer__frame"
              onError={() => {
                setPreviewFailed(true);
                onError?.('PDF preview failed. Open the PDF in a new tab.');
              }}
            />
          ) : null}
        </div>
      </div>

      {showEwayBillModal && (
        <EwayBillModal
          invoice={invoice}
          onClose={() => setShowEwayBillModal(false)}
        />
      )}

      {canSend && showEmailModal && (
        <SendEmailModal
          type="invoice"
          entityId={invoice.id}
          defaultTo={invoice.ledger?.email || ''}
          defaultSubject={`Invoice ${invoice.invoice_number || `#${invoice.id}`} from ${invoice.company_name || 'Company'}`}
          onClose={() => setShowEmailModal(false)}
          onSuccess={() => {
            setShowEmailModal(false);
            // Could show success toast here if needed
          }}
          onError={(message) => onError?.(message)}
        />
      )}

      {showPaymentModal && invoice.ledger_id ? (
        <ReceiptModal
          ledgerId={invoice.ledger_id}
          ledgerName={invoice.ledger?.name || invoice.ledger_name || 'customer'}
          currencyCode={invoice.company_currency_code || 'INR'}
          invoiceId={invoice.id}
          invoiceNumber={invoice.invoice_number}
          amountDue={invoice.remaining_amount}
          onClose={() => setShowPaymentModal(false)}
          onSuccess={(message) => {
            setShowPaymentModal(false);
            onClose();
            onPaymentRecorded?.(message);
          }}
          onError={(message) => onError?.(message)}
        />
      ) : null}

      {canSend && showShareModal && (
        <ShareModal
          resourceType="invoice"
          resourceId={invoice.id}
          label={`${documentNoun} ${invoiceLabel}`}
          messageLead={`${documentNoun} ${invoiceLabel}${invoice.company_name ? ` from ${invoice.company_name}` : ''} — ${formatCurrency(invoice.total_amount, invoice.company_currency_code || 'INR')}`}
          phone={invoice.ledger?.phone_number}
          onClose={() => setShowShareModal(false)}
        />
      )}
    </div>
  );
}
