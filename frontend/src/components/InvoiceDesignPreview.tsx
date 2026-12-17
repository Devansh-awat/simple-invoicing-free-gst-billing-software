import { useCallback } from 'react';
import { Download, Printer } from 'lucide-react';
import api from '../api/client';
import type { InvoiceDesignChoice } from '../types/api';
import { INVOICE_DESIGN_PREVIEW_PATH, invoiceDesignPreviewParams } from '../utils/invoiceDesign';
import { PDF_BUSY_LABEL, PDF_BUSY_TITLE, PDF_REQUEST_TIMEOUT_MS } from '../utils/pdfDownload';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { useOverlayClose } from '../hooks/useOverlayClose';
import { usePdfDownload } from '../hooks/usePdfDownload';
import PdfPreview, { usePdfPreview } from './PdfPreview';
import PreviewToolbar from './PreviewToolbar';

type InvoiceDesignPreviewProps = {
  /** The unsaved choices on the page behind the modal. */
  choice: InvoiceDesignChoice;
  onClose: () => void;
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
};

/** A sample bill drawn in the chosen design. Nothing is saved; only Print and Download. */
export default function InvoiceDesignPreview({ choice, onClose, onSuccess, onError }: InvoiceDesignPreviewProps) {
  const params = invoiceDesignPreviewParams(choice);

  useEscapeClose(useCallback(() => onClose(), [onClose]));

  const preview = usePdfPreview({
    path: INVOICE_DESIGN_PREVIEW_PATH,
    params,
    onError,
  });

  const { busy: downloading, download: handleDownload } = usePdfDownload({
    fileName: 'sample-bill.pdf',
    readyUrl: preview.pdfUrl && !preview.loading ? preview.pdfUrl : null,
    fetchBlob: async () => {
      const response = await api.get(INVOICE_DESIGN_PREVIEW_PATH, {
        params,
        responseType: 'blob',
        timeout: PDF_REQUEST_TIMEOUT_MS,
      });
      return response.data as Blob;
    },
    onSuccess,
    onError,
  });

  const overlayClose = useOverlayClose(onClose, false);

  return (
    <div className="modal-overlay" {...overlayClose} role="dialog" aria-modal="true" aria-labelledby="invoice-design-preview-title">
      <div className="modal-panel modal-panel--invoice-preview">
        <PreviewToolbar
          eyebrow="Invoice design"
          titleId="invoice-design-preview-title"
          title="Sample bill (not saved)"
          primary={{
            label: 'Print',
            icon: <Printer size={16} aria-hidden="true" />,
            onClick: preview.print,
            disabled: !preview.canPrint,
            title: 'Print sample bill',
          }}
          secondary={[
            {
              label: 'Download',
              icon: <Download size={16} aria-hidden="true" />,
              onClick: () => { void handleDownload(); },
              title: 'Download sample bill PDF',
              busy: downloading,
              busyLabel: PDF_BUSY_LABEL,
              busyTitle: PDF_BUSY_TITLE,
            },
          ]}
          onClose={onClose}
          closeLabel="Close sample bill preview"
        />
        <PdfPreview preview={preview} title="Sample bill PDF preview" />
      </div>
    </div>
  );
}
