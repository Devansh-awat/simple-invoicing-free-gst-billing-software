import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useOverlayClose } from '../hooks/useOverlayClose';
import { fetchDeliveryChallanPdf } from '../features/deliveryChallans/api';
import CopiesStepper from './CopiesStepper';
import PaperSizePicker from './PaperSizePicker';
import PrintPaperStrip from './PrintPaperStrip';
import PdfLoadFailed from './PdfLoadFailed';
import { usePaperChoice } from '../hooks/usePaperChoice';
import PreviewToolbar, { type PreviewAction } from './PreviewToolbar';
import type { DeliveryChallan } from '../types/api';
import { MAX_CHALLAN_COPIES, challanPdfFileName } from '../utils/deliveryChallan';
import { printPdf } from '../utils/printPdf';
import { usePdfDownload } from '../hooks/usePdfDownload';
import { PDF_BUSY_LABEL, PDF_BUSY_TITLE, PDF_DOWNLOAD_FAILED, pdfDownloadErrorMessage } from '../utils/pdfDownload';

type DeliveryChallanPreviewProps = {
  challan: DeliveryChallan;
  /** Convert, edit, e-way bill and cancel, behind the "…" menu. The page owns what they do. */
  menuActions?: PreviewAction[];
  meta?: ReactNode;
  onClose: () => void;
  onError?: (message: string) => void;
  /** Called with "<file>.pdf downloaded. Check your Downloads." after Download saves the PDF. */
  onSuccess?: (message: string) => void;
};

export default function DeliveryChallanPreview({ challan, menuActions = [], meta, onClose, onError, onSuccess }: DeliveryChallanPreviewProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Bumped by "Try again" to load the preview PDF once more.
  const [reloadKey, setReloadKey] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [copies, setCopies] = useState(1);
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

  const title = `Delivery Challan ${challan.challan_number}`;

  useEscapeClose(useCallback(() => {
    if (menuOpen) { setMenuOpen(false); return; }
    onClose();
  }, [menuOpen, onClose]));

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
        const blob = await fetchDeliveryChallanPdf(challan.id, copies, PDF_DOWNLOAD_FAILED, requestPaper);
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
    // The status is in the key: the PDF prints a mark when it is cancelled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challan.id, challan.status, copies, requestPaper, reloadKey]);

  useEffect(() => {
    if (!focusDownloadRef.current || !pdfUrl || loadingPdf) return;
    focusDownloadRef.current = false;
    viewerRef.current?.closest('.modal-panel')?.querySelector<HTMLButtonElement>('button[title="Download delivery challan PDF"]')?.focus();
  }, [pdfUrl, loadingPdf]);

  const handleRetry = () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    focusDownloadRef.current = true;
    setRetrying(true);
    setReloadKey((key) => key + 1);
  };

  const { busy: downloading, download: handleDownload } = usePdfDownload({
    fileName: challanPdfFileName(challan.challan_number),
    // pdfUrl is cleared whenever the copies or paper size change, so a set one is current.
    readyUrl: pdfUrl && !loadingPdf ? pdfUrl : null,
    fetchBlob: () => fetchDeliveryChallanPdf(challan.id, copies, PDF_DOWNLOAD_FAILED, requestPaper),
    onSuccess,
    onError,
  });

  const handleOpenInNewTab = () => {
    if (pdfUrl) window.open(pdfUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCopiesChange = (nextCopies: number) => {
    focusDownloadRef.current = false;
    setCopies(nextCopies);
  };

  const handlePaperChange = (nextPaper: typeof paper) => {
    focusDownloadRef.current = false;
    setPaper(nextPaper);
  };

  const overlayClose = useOverlayClose(onClose, menuOpen);

  return (
    <div className="modal-overlay" {...overlayClose} role="dialog" aria-modal="true" aria-labelledby="challan-preview-title">
      <div className="modal-panel modal-panel--invoice-preview">
        <PreviewToolbar
          eyebrow="Delivery challan preview"
          titleId="challan-preview-title"
          title={title}
          titleNumber={challan.challan_number}
          phoneNoun="Challan"
          meta={meta}
          primary={{
            label: 'Download',
            icon: <Download size={16} aria-hidden="true" />,
            onClick: () => void handleDownload(),
            title: 'Download delivery challan PDF',
            busy: downloading,
            busyLabel: PDF_BUSY_LABEL,
            busyTitle: PDF_BUSY_TITLE,
          }}
          secondary={[
            {
              label: 'Print',
              icon: <Printer size={16} aria-hidden="true" />,
              onClick: () => {
                printPdf(iframeRef.current, pdfUrl);
              },
              disabled: !pdfUrl || loadingPdf || previewFailed,
              title: 'Print delivery challan',
            },
          ]}
          menuExtra={<><CopiesStepper value={copies} onChange={handleCopiesChange} max={MAX_CHALLAN_COPIES} /><PaperSizePicker value={paper} onChange={handlePaperChange} viewOf="challan" /></>}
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
          closeLabel="Close delivery challan preview"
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
    </div>
  );
}
