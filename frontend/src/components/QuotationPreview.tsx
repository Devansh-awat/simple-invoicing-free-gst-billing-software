import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, ExternalLink, Printer, Share2 } from 'lucide-react';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useOverlayClose } from '../hooks/useOverlayClose';
import { fetchQuotationPdf } from '../api/quotationPdf';
import ShareModal from './ShareModal';
import PdfLoadFailed from './PdfLoadFailed';
import PreviewToolbar, { type PreviewAction } from './PreviewToolbar';
import PaperSizePicker from './PaperSizePicker';
import PrintPaperStrip from './PrintPaperStrip';
import { usePaperChoice } from '../hooks/usePaperChoice';
import type { Quotation } from '../types/api';
import { QUOTATION_DOCUMENT_LABELS, allowedQuotationActions } from '../utils/quotationStatus';
import { printPdf } from '../utils/printPdf';
import { usePdfDownload } from '../hooks/usePdfDownload';
import { PDF_BUSY_LABEL, PDF_BUSY_TITLE, PDF_DOWNLOAD_FAILED, pdfDownloadErrorMessage, pdfFileNameFor } from '../utils/pdfDownload';

type QuotationPreviewProps = {
  quotation: Quotation;
  /** Status changes and the like, behind the "…" menu. The page owns what they do. */
  menuActions?: PreviewAction[];
  meta?: ReactNode;
  onClose: () => void;
  onError?: (message: string) => void;
  /** Called with "<file>.pdf downloaded. Check your Downloads." after Download saves the PDF. */
  onSuccess?: (message: string) => void;
};

export default function QuotationPreview({ quotation, menuActions = [], meta, onClose, onError, onSuccess }: QuotationPreviewProps) {
  const [showShareModal, setShowShareModal] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Bumped by "Try again" to load the preview PDF once more.
  const [reloadKey, setReloadKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [paper, setPaper, requestPaper] = usePaperChoice();
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [pdfError, setPdfError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const retryingRef = useRef(false);
  // Set when "Try again" is pressed: if the PDF then loads, focus moves to Download (the
  // button it was on is gone), so a keyboard user does not drop to the page.
  const focusDownloadRef = useRef(false);

  const label = QUOTATION_DOCUMENT_LABELS[quotation.document_type];
  const title = `${label} ${quotation.quotation_number}`;
  const downloadTitle = `Download ${label.toLowerCase()} PDF`;
  const canShare = allowedQuotationActions(quotation).includes('share');

  useEscapeClose(useCallback(() => {
    if (menuOpen) { setMenuOpen(false); return; }
    if (!showShareModal) onClose();
  }, [menuOpen, showShareModal, onClose]));

  useEffect(() => {
    let isMounted = true;
    let objectUrlToRevoke: string | null = null;
    const isRetry = retryingRef.current;
    retryingRef.current = false;
    if (!isRetry) {
      focusDownloadRef.current = false;
      if (retrying) setRetrying(false);
    }

    (async () => {
      setLoadingPdf(true);
      // A retry keeps the message and its button on screen, so focus stays on the button.
      if (!isRetry) setPdfError('');
      setPdfUrl(null);
      setPreviewFailed(false);
      try {
        const blob = await fetchQuotationPdf(quotation.id, PDF_DOWNLOAD_FAILED, requestPaper);
        const nextUrl = window.URL.createObjectURL(blob);
        objectUrlToRevoke = nextUrl;
        if (!isMounted) {
          window.URL.revokeObjectURL(nextUrl);
          return;
        }
        setPdfError('');
        setPdfUrl(nextUrl);
      } catch (err) {
        const message = await pdfDownloadErrorMessage(err);
        if (!isMounted) return;
        setPdfError(message);
        focusDownloadRef.current = false;
        onError?.(message);
      } finally {
        if (isMounted) {
          setRetrying(false);
          setLoadingPdf(false);
        }
      }
    })();

    return () => {
      isMounted = false;
      if (objectUrlToRevoke) window.URL.revokeObjectURL(objectUrlToRevoke);
    };
    // The status is in the key: the PDF prints a mark when it is cancelled or expired.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotation.id, quotation.status, requestPaper, reloadKey]);

  useEffect(() => {
    if (!focusDownloadRef.current || !pdfUrl || loadingPdf) return;
    focusDownloadRef.current = false;
    viewerRef.current?.closest('.modal-panel')?.querySelector<HTMLButtonElement>(`button[title="${downloadTitle}"]`)?.focus();
  }, [pdfUrl, loadingPdf, downloadTitle]);

  const handleRetry = () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    focusDownloadRef.current = true;
    setRetrying(true);
    setReloadKey((key) => key + 1);
  };

  const { busy: downloading, download: handleDownload } = usePdfDownload({
    fileName: pdfFileNameFor(quotation.document_type, quotation.quotation_number),
    // pdfUrl is cleared whenever the paper size changes, so a set one is current.
    readyUrl: pdfUrl && !loadingPdf ? pdfUrl : null,
    fetchBlob: () => fetchQuotationPdf(quotation.id, PDF_DOWNLOAD_FAILED, requestPaper),
    onSuccess,
    onError,
  });

  const handleOpenInNewTab = () => {
    if (pdfUrl) window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  };

  const downloadAction: PreviewAction = {
    label: 'Download',
    icon: <Download size={16} aria-hidden="true" />,
    onClick: () => void handleDownload(),
    title: downloadTitle,
    busy: downloading,
    busyLabel: PDF_BUSY_LABEL,
    busyTitle: PDF_BUSY_TITLE,
  };

  const overlayClose = useOverlayClose(onClose, menuOpen);

  return (
    <div className="modal-overlay" {...overlayClose} role="dialog" aria-modal="true" aria-labelledby="quotation-preview-title">
      <div className="modal-panel modal-panel--invoice-preview">
        <PreviewToolbar
          menuExtra={<PaperSizePicker value={paper} onChange={(nextPaper) => { focusDownloadRef.current = false; setPaper(nextPaper); }} viewOf="quotation" />}
          eyebrow={`${label} preview`}
          titleId="quotation-preview-title"
          title={title}
          titleNumber={quotation.quotation_number}
          phoneNoun={quotation.document_type === 'proforma' ? 'Proforma' : 'Quotation'}
          meta={meta}
          primary={canShare ? {
            label: 'Share',
            icon: <Share2 size={16} aria-hidden="true" />,
            onClick: () => setShowShareModal(true),
            title: `Share a link to this ${label.toLowerCase()}`,
          } : downloadAction}
          secondary={[
            {
              label: 'Print',
              icon: <Printer size={16} aria-hidden="true" />,
              onClick: () => {
                printPdf(iframeRef.current, pdfUrl);
              },
              disabled: !pdfUrl || loadingPdf || previewFailed,
              title: `Print ${label.toLowerCase()}`,
            },
            ...(canShare ? [downloadAction] : []),
          ]}
          menu={[
            ...menuActions,
            {
              label: 'Open in new tab',
              icon: <ExternalLink size={16} aria-hidden="true" />,
              onClick: handleOpenInNewTab,
              disabled: !pdfUrl,
            },
          ]}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
          onClose={onClose}
          closeLabel={`Close ${label.toLowerCase()} preview`}
        />

        <PrintPaperStrip paper={paper} menuOpen={menuOpen} onOpenMenu={() => setMenuOpen(true)} />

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
              title={`${title} PDF preview`}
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

      {showShareModal ? (
        <ShareModal
          resourceType="quotation"
          resourceId={quotation.id}
          label={title}
          messageLead={`${title}${quotation.company_name ? ` from ${quotation.company_name}` : ''}`}
          // The customer's phone as saved now, not the copy the quotation was made with:
          // a changed number must not get the quote (#1474). No fallback to ledger_phone.
          phone={quotation.ledger?.phone_number}
          onClose={() => setShowShareModal(false)}
        />
      ) : null}
    </div>
  );
}
