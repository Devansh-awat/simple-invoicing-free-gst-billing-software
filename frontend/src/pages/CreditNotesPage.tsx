import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus2, Lock, Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { invoiceQueryKeys } from '../features/invoices/queryKeys';
import { cancelCreditNote, createCreditNote, getCreditNote, listCreditNotes } from '../api/creditNotes';
import api, { getApiErrorMessage } from '../api/client';
import CreditNotePreview from '../components/CreditNotePreview';
import ConfirmDialog from '../components/ConfirmDialog';
import { noteDocumentLabel } from '../utils/noteDocument';
import LedgerCombobox from '../components/LedgerCombobox';
import StatusToasts from '../components/StatusToasts';
import KeptDraftNotice from '../components/KeptDraftNotice';
import EmptyState from '../components/EmptyState';
import LoadingState from '../components/LoadingState';
import { LoadFailedPanel } from '../components/LoadFailed';
import { useLoadStatus } from '../hooks/useLoadStatus';
import { LOAD_SAVED_NOT_REFRESHED } from '../utils/loadFailure';
import { loadView } from '../utils/loadStatus';
import ModalCloseButton from '../components/ModalCloseButton';
import SearchInput from '../components/SearchInput';
import { useEscapeClose } from '../hooks/useEscapeClose';
import { creditLineError } from '../utils/creditLineError';
import useDebouncedValue from '../hooks/useDebouncedValue';
import { focusAfterCancelDialog } from '../utils/creditNoteCancelFocus';
import CreditNotesList from './credit-notes/CreditNotesList';
import CreditNoteSerialPicker from './credit-notes/CreditNoteSerialPicker';
import { useCreditNoteDraft } from './credit-notes/useCreditNoteDraft';
import ReturnLineTotal from './credit-notes/ReturnLineTotal';
import { fetchLedgerById, fetchProductById } from '../features/invoices/api';
import { useLineProductFetch } from './invoices/lineProducts';
import { billProductsToFetch, keepFetched, ledgersToFetch, withLedgers, withProducts } from './credit-notes/fetchMissingNames';
import { withLedger } from '../utils/typedLedgerMatch';
import { serialQueryKeys } from '../features/serials/queryKeys';
import {
  isSerialReturnLine,
  refusedSerial,
  refusedSerialMessage,
  returnLineQuantity,
  returnPayloadItems,
} from '../utils/creditNoteSerials';
import { fullyReturnedMeta, invoiceCreditStatusMeta } from '../common/invoiceCreditStatus';
import { isFullyReturned, leftToReturn, soldReturnedText, withLeftDefaults } from '../utils/creditNoteReturns';
import type {
  CompanyProfile,
  CreditNote,
  CreditNoteCreate,
  CreditNoteDirection,
  Invoice,
  PaginatedInvoices,
  PaginatedLedgers,
  PaginatedProducts,
  Ledger,
  Product,
} from '../types/api';
import formatCurrency, { formatDate, plural } from '../utils/formatting';
import { roundMoney } from '../utils/invoiceTotals';
import { backdatedNoteWarning, creditNoteDateChoice as nextCreditNoteDateChoice, creditNoteDateError, shownCreditNoteDate } from '../utils/creditNoteDate';
import { invoicesBeingCredited, lateNoteWarning } from '../utils/creditNoteDeadline';
import LateNoteWarning from './credit-notes/LateNoteWarning';
import EditedBillsNotice from './credit-notes/EditedBillsNotice';
import SupplierNoteFields from './credit-notes/SupplierNoteFields';
import { indiaToday } from '../utils/invoiceRepeat';
import { supplierNoteErrors, type SupplierNoteErrors } from '../utils/supplierNoteErrors';
import {
  editedBillsMarkHolds,
  editedBillsNotice,
  editedTickedBills,
  rememberTickedLines,
  type EditedBillsMark,
  type TickedLines,
} from '../utils/creditNoteEditedBills';
import { creditNoteInvoiceLabels } from '../utils/creditNoteInvoices';
import { CREDIT_NOTE_NOTICE_TITLE, creditNoteSaveLabel, hasSerialTicks, type RestoredCreditNote } from '../utils/creditNoteDraft';
import { creditNoteCancelMessage } from '../utils/creditNoteCancelMessage';
import { creditNoteCreateBlocker } from '../utils/creditNoteCreateBlocker';
import { billedLineAmounts, returnPreviewTotal, type BilledLine } from '../utils/creditNoteAmounts';
import { toIsoDate } from '../utils/dateRanges';
import { exportCreditNotesCsv } from './credit-notes/exports';
import { numericParam, useDeepLinkScroll } from '../utils/deepLink';
import FirstBillEmptyState from '../components/FirstBillEmptyState';
import { fetchAllPages } from '../utils/pagination';
import { useCompanyHasInvoice } from '../features/firstInvoiceTour/useCompanyHasInvoice';
import { isFirstRun } from '../utils/getStarted';

type SelectedLineItem = {
  invoice: Invoice;
  item: Invoice['items'][number];
  productName: string;
  wholeQuantity: boolean;
  quantityKey: string;
  /** A return of a serial-tracked item: the quantity is the serials ticked (#1603). */
  serialLine: boolean;
};

const createCreditNoteTypeLabels: Record<'return' | 'discount', string> = {
  return: 'Goods came back',
  discount: 'Discount after billing',
};

function createQuantityKey(invoiceId: number, invoiceItemId: number) {
  return `${invoiceId}:${invoiceItemId}`;
}

export function clearInvoiceSearchParam(searchParams: URLSearchParams): URLSearchParams {
  if (!searchParams.has('invoice')) return searchParams;
  const next = new URLSearchParams(searchParams);
  next.delete('invoice');
  return next;
}

export function preloadedInvoiceIds(invoice: Pick<Invoice, 'id' | 'status'>): number[] {
  return invoice.status === 'active' ? [invoice.id] : [];
}

export function nextCreditNoteSearchParams(
  searchParams: URLSearchParams,
  {
    formOpen,
    invoicePreloading,
    selectedLedgerId,
    selectedInvoiceIds,
  }: {
    formOpen: boolean;
    invoicePreloading: boolean;
    selectedLedgerId: string;
    selectedInvoiceIds: number[];
  },
): URLSearchParams | null {
  if (!selectedLedgerId || !formOpen || invoicePreloading) return null;
  const currentLedgerId = searchParams.get('ledger') || '';
  const currentInvoiceId = searchParams.get('invoice') || '';
  const nextInvoiceId = selectedInvoiceIds.length === 1 ? String(selectedInvoiceIds[0]) : '';

  if (currentLedgerId === selectedLedgerId && currentInvoiceId === nextInvoiceId) {
    return null;
  }

  const nextParams = new URLSearchParams(searchParams);
  nextParams.set('ledger', selectedLedgerId);
  if (nextInvoiceId) {
    nextParams.set('invoice', nextInvoiceId);
  } else {
    nextParams.delete('invoice');
  }
  return nextParams;
}

export default function CreditNotesPage() {
  const companyHasInvoice = useCompanyHasInvoice();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryLedgerId = searchParams.get('ledger') || '';
  const queryInvoiceId = searchParams.get('invoice') || '';

  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [allInvoices, setAllInvoices] = useState<Invoice[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNote[]>([]);

  const [selectedLedgerId, setSelectedLedgerId] = useState(queryLedgerId);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const [creditNoteType, setCreditNoteType] = useState<'return' | 'discount'>('return');
  // Which way the note runs. Inward means the supplier issued it: we file
  // nothing, we record theirs and give back the input credit we claimed.
  const [direction, setDirection] = useState<CreditNoteDirection>('outward');
  const [supplierNoteNumber, setSupplierNoteNumber] = useState('');
  const [supplierNoteDate, setSupplierNoteDate] = useState('');
  // The date stays null until the user picks one, so the form sends none and the
  // server dates the note today in India. What it shows follows the clock.
  const [today, setToday] = useState(() => toIsoDate(new Date()));
  const [creditNoteDateChoice, setCreditNoteDateChoice] = useState<string | null>(null);
  const creditNoteDate = shownCreditNoteDate(creditNoteDateChoice, today);
  const [reason, setReason] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  // Line errors show on blur and on submit (#1089): a blur marks the line as
  // seen; a submit marks them all.
  const [lineTouched, setLineTouched] = useState<Record<string, boolean>>({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [discountAmounts, setDiscountAmounts] = useState<Record<string, string>>({});
  // The serials ticked on each serial-tracked return line, keyed like quantities (#1603).
  const [serialTicks, setSerialTicks] = useState<Record<string, string[]>>({});
  // The server's refusal of a serial, shown under that line's list.
  const [serialErrors, setSerialErrors] = useState<Record<string, string>>({});
  // A bill edited after it was ticked is taken off, and the box under the list says so (#1818).
  const [editedMark, setEditedMark] = useState<EditedBillsMark | null>(null);
  // The line ids each ticked bill had when it was ticked (also after a kept draft came back).
  const tickedLinesRef = useRef<TickedLines>({});
  // The form as it is now, for the code that runs after a read of the bills (it must not see an old render).
  const takeOffEditedBillsRef = useRef<(fresh: Invoice[]) => number>(() => 0);
  const formNowRef = useRef({ ticked: [] as number[], ledgerId: '', direction: 'outward' as CreditNoteDirection });
  const editedBoxRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  // The note date is required and cannot be in the future (#1089); the form is
  // noValidate, so both are checked on submit and shown under the field.
  const [dateError, setDateError] = useState<string | null>(null);
  // The same for the number and date on the supplier's own note (#1831).
  const [supplierErrors, setSupplierErrors] = useState<SupplierNoteErrors>({});
  // Their date is checked against the ticked bills, so its error goes when a tick changes.
  const tickedKey = selectedInvoiceIds.join(',');
  useEffect(() => {
    setSupplierErrors((current) => (current.date ? { ...current, date: undefined } : current));
  }, [tickedKey]);

  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [invoicePreloading, setInvoicePreloading] = useState(Boolean(queryInvoiceId));
  // Refs let the preload effect read the current direction and update search
  // params without listing them in its deps (which would re-fetch on URL
  // updates or manual tab switches).
  const setSearchParamsRef = useRef(setSearchParams);
  setSearchParamsRef.current = setSearchParams;
  const load = useLoadStatus();
  const { loading: loadingCreditNotes, failed: listFailed, firstLoadFailed, reason: failReason } = loadView(load.state);
  const { start: startList, succeed: listLoaded, fail: listFailedWith } = load;
  // Set by a reload after a create or a cancel: the rows stay while it runs, and if it fails (#1778).
  const keepRowsOnReload = useRef(false);
  // The customers, bills and products for the form: no toast while the first list load has failed.
  const [bootstrapError, setBootstrapError] = useState('');
  const [bootstrapKey, setBootstrapKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CreditNote | null>(null);
  const cancelInFlight = useRef(false);
  const [previewCreditNote, setPreviewCreditNote] = useState<CreditNote | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [gstWarnings, setGstWarnings] = useState<string[]>([]);

  // The create form is a dialog. A deep link (?invoice= / ?ledger=) opens it at once.
  const [formOpen, setFormOpen] = useState(Boolean(queryLedgerId || queryInvoiceId));
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [counts, setCounts] = useState({ active: 0, cancelled: 0 });

  const [search, setSearch] = useState('');
  // The list and the status counts follow the debounced text, not each keystroke.
  const debouncedSearch = useDebouncedValue(search, 300);
  const [statusFilter, setStatusFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [listPage, setListPage] = useState(1);
  const [listTotalPages, setListTotalPages] = useState(1);
  const [listTotal, setListTotal] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const pageSize = 20;

  // Citation deep link: /credit-notes?cn_id=7. The feed searches on credit note
  // number and not on id, so the number is fetched first and dropped into the
  // search box — that filters the registry down to the one record, on any page
  // and whatever the other filters were left on.
  const deepLinkCreditNoteId = numericParam(searchParams, 'cn_id');
  const [highlightCreditNoteId, setHighlightCreditNoteId] = useState<number | null>(null);
  // The chip on a bill (#1708): /credit-notes?note=7 opens that note's preview;
  // /credit-notes?bill=12 lists only the notes made against that bill.
  const noteParamId = numericParam(searchParams, 'note');
  const billFilterId = numericParam(searchParams, 'bill');

  // A form left open overnight would otherwise still offer yesterday.
  useEffect(() => {
    const refreshToday = () => setToday(toIsoDate(new Date()));
    window.addEventListener('focus', refreshToday);
    document.addEventListener('visibilitychange', refreshToday);
    return () => {
      window.removeEventListener('focus', refreshToday);
      document.removeEventListener('visibilitychange', refreshToday);
    };
  }, []);

  const currencyCode = company?.currency_code || 'INR';
  const hasFilters = Boolean(search || statusFilter || directionFilter || dateFrom || dateTo);

  // A link to the form from another page while this one is open.
  useEffect(() => {
    if (queryLedgerId || queryInvoiceId) setFormOpen(true);
  }, [queryLedgerId, queryInvoiceId]);

  /* An unfinished new credit note is kept in the browser (#870, step 5). */
  const draft = useCreditNoteDraft({
    formOpen,
    ready: !loadingBootstrap && !invoicePreloading && company !== null,
    // The company arrives with the customers and bills, or none of them do.
    listsFailed: !loadingBootstrap && company === null,
    link: { ledgerId: queryLedgerId, invoiceId: queryInvoiceId },
    invoices: allInvoices,
    ledgers,
    onLedgerFound: (ledger) => setLedgers((current) => withLedger(current, ledger)),
    state: {
      direction,
      ledgerId: selectedLedgerId,
      invoiceIds: selectedInvoiceIds,
      noteType: creditNoteType,
      quantities,
      discountAmounts,
      serialTicks,
      reason,
      supplierNoteNumber,
      supplierNoteDate,
      dateChoice: creditNoteDateChoice,
      today,
    },
    apply: applyKeptDraft,
    blank: blankForm,
  });

  function applyKeptDraft(kept: RestoredCreditNote) {
    setDirection(kept.direction);
    setSelectedLedgerId(kept.ledgerId);
    setSelectedInvoiceIds(kept.invoiceIds);
    setCreditNoteType(kept.noteType);
    setQuantities(kept.quantities);
    setDiscountAmounts(kept.discountAmounts);
    setReason(kept.reason);
    setSupplierNoteNumber(kept.supplierNoteNumber);
    setSupplierNoteDate(kept.supplierNoteDate);
    setCreditNoteDateChoice(kept.noteDate);
    setSerialTicks({});
    setSerialErrors({});
    setLineTouched({});
    setSubmitAttempted(false);
    setDateError(null);
    setSupplierErrors({});
    setEditedMark(null);
    unpickedLedgerRef.current = '';
  }

  /* Start fresh: an empty form, with the customer and bill out of the address; the dialog stays open. */
  function blankForm() {
    applyKeptDraft({
      direction: 'outward', ledgerId: '', invoiceIds: [], noteType: 'return', quantities: {}, discountAmounts: {},
      hadSerialTicks: false, reason: '', supplierNoteNumber: '', supplierNoteDate: '', noteDate: null,
      droppedInvoices: 0, editedInvoices: 0, returnedInvoices: 0, customerDropped: false,
    });
    if (searchParams.has('ledger') || searchParams.has('invoice')) {
      const next = new URLSearchParams(searchParams);
      next.delete('ledger');
      next.delete('invoice');
      setSearchParams(next, { replace: true });
    }
  }

  function openForm() {
    setFormOpen(true);
  }

  function closeForm() {
    if (submitting) return;
    setFormOpen(false);
    draft.closing(hasSerialTicks(serialTicks));
    // The units' states are read again next time, so no tick outlives the dialog.
    setSerialTicks({});
    setSerialErrors({});
    if (searchParams.has('ledger') || searchParams.has('invoice')) {
      const next = new URLSearchParams(searchParams);
      next.delete('ledger');
      next.delete('invoice');
      setSearchParams(next, { replace: true });
    }
  }

  // Read through a ref so the listener keeps one identity and never sees a stale closure.
  const escapeHandler = useRef(() => {});
  useEffect(() => {
    escapeHandler.current = () => {
      if (formOpen && !previewCreditNote) closeForm();
    };
  });
  useEscapeClose(useCallback(() => escapeHandler.current(), []));

  // Status chip counts follow the other filters but not the status itself.
  useEffect(() => {
    let cancelled = false;
    const base = {
      page_size: 1,
      search: debouncedSearch,
      direction: (directionFilter || undefined) as CreditNoteDirection | undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      invoice_id: billFilterId ?? undefined,
    };
    (async () => {
      try {
        const [active, cancelledRes] = await Promise.all([
          listCreditNotes({ ...base, status: 'active' }),
          listCreditNotes({ ...base, status: 'cancelled' }),
        ]);
        if (!cancelled) setCounts({ active: active.data.total, cancelled: cancelledRes.data.total });
      } catch {
        // The chips just keep their last numbers; the list reports its own errors.
      }
    })();
    return () => { cancelled = true; };
  }, [billFilterId, dateFrom, dateTo, directionFilter, refreshKey, debouncedSearch]);

  useEffect(() => {
    if (!cancelTarget) return;
    document.querySelector<HTMLButtonElement>('[aria-labelledby="confirm-dialog-title"] button')?.focus();
    return () => focusAfterCancelDialog(document, cancelTarget.id);
  }, [cancelTarget]);

  // A note only ever covers one voucher type, so the picker only ever offers
  // one. Mixing them was possible before and produced a note the ledger, the
  // stock and GSTR-1 each read differently.
  const expectedVoucherType = direction === 'inward' ? 'purchase' : 'sales';

  // The list and CSV need both sales and purchase bill labels. Page through all bills
  // (#1641), then filter the picker locally for its current direction.
  const fetchInvoices = useCallback(
    () => fetchAllPages<Invoice>(async (page, pageSize) => {
      const res = await api.get<PaginatedInvoices>('/invoices/', {
        params: { page, page_size: pageSize, show_cancelled: false },
      });
      return res.data;
    }),
    [],
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setLoadingBootstrap(true);
        const [companyRes, ledgersRes, productsRes, invoicesRes] = await Promise.all([
          api.get<CompanyProfile>('/company/'),
          api.get<PaginatedLedgers>('/ledgers/', { params: { page_size: 500 } }),
          api.get<PaginatedProducts>('/products/', { params: { page_size: 500 } }),
          fetchInvoices(),
        ]);

        if (cancelled) return;

        setCompany(companyRes.data);
        // Keep a customer or item already fetched by id or found by search (#1635).
        setLedgers((current) => keepFetched(ledgersRes.data.items, current));
        setProducts((current) => keepFetched(productsRes.data.items, current));
        takeOffEditedBillsRef.current(invoicesRes);
      } catch (err) {
        if (!cancelled) {
          setBootstrapError(getApiErrorMessage(err, 'Unable to load credit note workspace data'));
        }
      } finally {
        if (!cancelled) {
          setLoadingBootstrap(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchInvoices, bootstrapKey]);

  useEffect(() => {
    if (!queryInvoiceId) {
      setInvoicePreloading(false);
      return;
    }
    let cancelled = false;

    (async () => {
      try {
        const invoiceRes = await api.get<Invoice>(`/invoices/${Number(queryInvoiceId)}`);
        if (cancelled) return;

        if (invoiceRes.data.ledger_id) {
          // Landing on a purchase invoice should open the Purchase tab, not
          // leave the user on Sales staring at an empty invoice list.
          const nextDirection: CreditNoteDirection =
            invoiceRes.data.voucher_type === 'purchase' ? 'inward' : 'outward';
          setDirection(nextDirection);
          setSelectedLedgerId(String(invoiceRes.data.ledger_id));
          setSelectedInvoiceIds(preloadedInvoiceIds(invoiceRes.data));
        }
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, 'Unable to preload invoice for credit note creation'));
          setSearchParamsRef.current(clearInvoiceSearchParam, { replace: true });
        }
      } finally {
        if (!cancelled) {
          setInvoicePreloading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queryInvoiceId]);

  useEffect(() => {
    let cancelled = false;
    const keepRows = keepRowsOnReload.current;
    keepRowsOnReload.current = false;

    (async () => {
      try {
        startList(keepRows);
        const response = await listCreditNotes({
          page: listPage,
          page_size: pageSize,
          search: debouncedSearch,
          status: statusFilter || undefined,
          direction: (directionFilter || undefined) as CreditNoteDirection | undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          invoice_id: billFilterId ?? undefined,
        });

        if (cancelled) return;

        setCreditNotes(response.data.items);
        setListTotal(response.data.total);
        setListTotalPages(response.data.total_pages);
        listLoaded();
      } catch (err) {
        if (!cancelled) {
          // The first load shows only the message, so no toast (#1778).
          setError(listFailedWith(err, 'Unable to load credit notes', keepRows) ?? '');
          if (!keepRows) {
            setCreditNotes([]);
            setListTotal(0);
            setListTotalPages(1);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [billFilterId, dateFrom, dateTo, directionFilter, listPage, refreshKey, debouncedSearch, statusFilter, startList, listLoaded, listFailedWith]);

  useEffect(() => {
    if (noteParamId === null) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const { data } = await getCreditNote(noteParamId);
        if (cancelled) return;
        setPreviewCreditNote(data);
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, `Unable to open credit note #${noteParamId}`));
        }
      } finally {
        if (!cancelled) {
          // One-shot: closing the preview must not leave a link that reopens it.
          setSearchParamsRef.current((current) => {
            const next = new URLSearchParams(current);
            next.delete('note');
            return next;
          }, { replace: true });
        }
      }
    })();

    return () => { cancelled = true; };
  }, [noteParamId]);

  useEffect(() => {
    if (deepLinkCreditNoteId === null) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const { data } = await api.get<CreditNote>(`/credit-notes/${deepLinkCreditNoteId}`);
        if (cancelled) return;
        setSearch(data.credit_note_number);
        setStatusFilter('');
        setDirectionFilter('');
        setDateFrom('');
        setDateTo('');
        setListPage(1);
        setHighlightCreditNoteId(data.id);
      } catch (err) {
        if (!cancelled) {
          setError(getApiErrorMessage(err, `Unable to open credit note #${deepLinkCreditNoteId}`));
        }
      }
    })();

    return () => { cancelled = true; };
  }, [deepLinkCreditNoteId]);

  // The table shows on desktop and the cards on a phone; the hidden one is a no-op.
  useDeepLinkScroll(
    highlightCreditNoteId === null ? null : `credit-note-${highlightCreditNoteId}`,
    !loadingCreditNotes,
  );
  useDeepLinkScroll(
    highlightCreditNoteId === null ? null : `credit-note-${highlightCreditNoteId}-card`,
    !loadingCreditNotes,
  );

  const filteredInvoices = useMemo(() => {
    const numericLedgerId = Number(selectedLedgerId);
    if (!numericLedgerId) return [];
    return allInvoices.filter((invoice) => (
      invoice.ledger_id === numericLedgerId
      && invoice.status === 'active'
      && invoice.voucher_type === expectedVoucherType
    ));
  }, [allInvoices, expectedVoucherType, selectedLedgerId]);

  /* Past the first 500 products or customers, a bill item or a note's customer is not in
     the lists above and showed as "Product #<id>" / "Customer #<id>". Fetch each missing
     one by id and add it to the same list, the way the invoice composer does (#1635).
     The number shows until the answer arrives, and stays if the fetch fails. The fetched
     ledgers also serve the note preview phone number and the cancel question below. */
  const missingBillProductIds = billProductsToFetch(!loadingBootstrap, products, filteredInvoices);
  useLineProductFetch(missingBillProductIds, fetchProductById, (fetched) => {
    setProducts((current) => withProducts(current, fetched));
  });
  const missingLedgerIds = ledgersToFetch(!loadingBootstrap, ledgers, [
    ...creditNotes.map((note) => note.ledger_id),
    Number(selectedLedgerId),
    previewCreditNote?.ledger_id ?? 0,
    cancelTarget?.ledger_id ?? 0,
  ]);
  useLineProductFetch(missingLedgerIds, fetchLedgerById, (fetched) => {
    setLedgers((current) => withLedgers(current, fetched));
  });

  useEffect(() => {
    // Until both the invoice list and any deep-linked invoice preload have
    // finished, selections would either look stale or miss pruning once the
    // list settles (e.g. a cancelled bill).
    if (!selectedLedgerId || loadingBootstrap || invoicePreloading) return;

    setSelectedInvoiceIds((current) => current.filter((invoiceId) =>
      filteredInvoices.some((invoice) => invoice.id === invoiceId)
    ));
    setQuantities((current) => {
      const allowedKeys = new Set(
        filteredInvoices.flatMap((invoice) => invoice.items.map((item) => createQuantityKey(invoice.id, item.id)))
      );
      return Object.fromEntries(Object.entries(current).filter(([key]) => allowedKeys.has(key)));
    });
    setDiscountAmounts((current) => {
      const allowedKeys = new Set(
        filteredInvoices.flatMap((invoice) => invoice.items.map((item) => createQuantityKey(invoice.id, item.id)))
      );
      return Object.fromEntries(Object.entries(current).filter(([key]) => allowedKeys.has(key)));
    });
    setSerialTicks((current) => {
      const allowedKeys = new Set(
        filteredInvoices.flatMap((invoice) => invoice.items.map((item) => createQuantityKey(invoice.id, item.id)))
      );
      return Object.fromEntries(Object.entries(current).filter(([key]) => allowedKeys.has(key)));
    });
  }, [filteredInvoices, invoicePreloading, loadingBootstrap, selectedLedgerId]);

  useEffect(() => {
    const nextParams = nextCreditNoteSearchParams(searchParams, {
      formOpen,
      invoicePreloading,
      selectedLedgerId,
      selectedInvoiceIds,
    });
    if (nextParams) {
      setSearchParams(nextParams, { replace: true });
    }
  }, [formOpen, invoicePreloading, searchParams, selectedInvoiceIds, selectedLedgerId, setSearchParams]);

  const selectedInvoiceMap = useMemo(() => new Set(selectedInvoiceIds), [selectedInvoiceIds]);

  formNowRef.current = { ticked: selectedInvoiceIds, ledgerId: selectedLedgerId, direction };

  // Remember each ticked bill's line ids as they are when it is ticked (or comes back with a kept draft).
  useEffect(() => {
    tickedLinesRef.current = rememberTickedLines(tickedLinesRef.current, selectedInvoiceIds, allInvoices);
  }, [allInvoices, selectedInvoiceIds]);

  // The box belongs to one form: a tick, an untick or another customer ends it.
  const editedNotice = editedBillsMarkHolds(editedMark, { ledgerId: selectedLedgerId, direction, ticked: selectedInvoiceIds })
    ? editedBillsNotice(editedMark?.labels ?? [])
    : null;
  useEffect(() => {
    if (editedMark && !editedNotice) setEditedMark(null);
  }, [editedMark, editedNotice]);
  // Bring the box into view once, when it appears and the form is on screen.
  const scrolledMark = useRef<EditedBillsMark | null>(null);
  useEffect(() => {
    if (!editedNotice || !formOpen || loadingBootstrap || draft.restoring || scrolledMark.current === editedMark) return;
    scrolledMark.current = editedMark;
    editedBoxRef.current?.scrollIntoView({ block: 'center' });
  }, [draft.restoring, editedMark, editedNotice, formOpen, loadingBootstrap]);

  function forgetBillLines(invoiceIds: number[]) {
    const mine = (key: string) => invoiceIds.some((invoiceId) => key.startsWith(`${invoiceId}:`));
    const without = <T,>(existing: Record<string, T>): Record<string, T> => (
      Object.fromEntries(Object.entries(existing).filter(([key]) => !mine(key)))
    );
    setQuantities(without);
    setDiscountAmounts(without);
    setLineTouched(without);
    setSerialTicks(without);
    setSerialErrors(without);
  }

  /*
   * The bills as just read. A ticked bill that was edited since it was ticked is unticked with
   * what was typed for it, and the box says so; the other ticked bills keep their tick and
   * quantity. Returns how many were taken off.
   */
  function takeOffEditedBills(fresh: Invoice[]): number {
    const now = formNowRef.current;
    const edited = editedTickedBills({ ticked: now.ticked, known: tickedLinesRef.current, fresh, ledgerId: now.ledgerId });
    setAllInvoices(fresh);
    if (edited.length === 0) return 0;
    const gone = edited.map((bill) => bill.id);
    const remaining = now.ticked.filter((id) => !gone.includes(id));
    forgetBillLines(gone);
    setSelectedInvoiceIds(remaining);
    setEditedMark({ labels: edited.map((bill) => bill.label), ledgerId: now.ledgerId, direction: now.direction, remaining });
    return edited.length;
  }
  takeOffEditedBillsRef.current = takeOffEditedBills;

  // A goods return can't take a bill with nothing left to return (#1600). A bill
  // ticked for a discount note, or opened from a link, is unticked here.
  const fullyReturnedIds = useMemo(() => new Set(
    creditNoteType === 'return' ? filteredInvoices.filter(isFullyReturned).map((invoice) => invoice.id) : [],
  ), [creditNoteType, filteredInvoices]);
  const firstPickableInvoiceId = filteredInvoices.find((invoice) => !fullyReturnedIds.has(invoice.id))?.id;
  useEffect(() => {
    if (loadingBootstrap || fullyReturnedIds.size === 0) return;
    setSelectedInvoiceIds((current) => {
      const next = current.filter((invoiceId) => !fullyReturnedIds.has(invoiceId));
      return next.length === current.length ? current : next;
    });
  }, [fullyReturnedIds, loadingBootstrap]);

  const selectedLineItems = useMemo<SelectedLineItem[]>(() => {
    return filteredInvoices
      .filter((invoice) => selectedInvoiceMap.has(invoice.id))
      .flatMap((invoice) =>
        invoice.items.map((item) => {
          const matchedProduct = products.find((product) => product.id === item.product_id);
          return {
            invoice,
            item,
            productName: matchedProduct?.name || `Product #${item.product_id}`,
            wholeQuantity: matchedProduct?.allow_decimal === false || matchedProduct?.track_serials === true,
            quantityKey: createQuantityKey(invoice.id, item.id),
            serialLine: isSerialReturnLine({
              creditNoteType,
              direction,
              trackSerials: matchedProduct ? matchedProduct.track_serials === true : null,
              item,
            }),
          };
        })
      );
  }, [creditNoteType, direction, filteredInvoices, products, selectedInvoiceMap]);

  // A typed return line starts at what is left of it (#1600); a cleared field stays empty.
  const returnQuantities = useMemo(
    () => (creditNoteType === 'return' ? withLeftDefaults(quantities, selectedLineItems) : quantities),
    [creditNoteType, quantities, selectedLineItems],
  );

  const payloadItems = useMemo(() => {
    if (creditNoteType === 'discount') {
      return selectedLineItems
        .map((line) => ({
          invoice_id: line.invoice.id,
          invoice_item_id: line.item.id,
          discount_amount_inclusive: Number(discountAmounts[line.quantityKey] || 0),
        }))
        .filter((line) => Number.isFinite(line.discount_amount_inclusive) && line.discount_amount_inclusive > 0);
    }

    // A serial line sends the serials ticked and their count (#1603).
    return returnPayloadItems(
      selectedLineItems.map((line) => ({
        invoiceId: line.invoice.id,
        invoiceItemId: line.item.id,
        quantityKey: line.quantityKey,
        serialLine: line.serialLine,
      })),
      returnQuantities,
      serialTicks,
    );
  }, [creditNoteType, discountAmounts, returnQuantities, selectedLineItems, serialTicks]);

  const createBlocker = creditNoteCreateBlocker({
    hasLedger: Boolean(selectedLedgerId),
    hasAvailableInvoices: filteredInvoices.length > fullyReturnedIds.size,
    hasInvoice: selectedInvoiceIds.length > 0,
    hasLineItems: selectedLineItems.length > 0,
    hasAmount: selectedLineItems.length > 0 && payloadItems.length > 0,
    creditNoteType,
    direction,
    firstLineSerial: selectedLineItems[0]?.serialLine ?? false,
  });

  // What each selected line billed, which is the most notes can credit against it.
  const billedLines = useMemo(() => {
    const totals = new Map<string, BilledLine>();
    const invoices = new Map(selectedLineItems.map((line) => [line.invoice.id, line.invoice]));
    for (const invoice of invoices.values()) {
      for (const [itemId, line] of billedLineAmounts(invoice)) {
        totals.set(createQuantityKey(invoice.id, itemId), line);
      }
    }
    return totals;
  }, [selectedLineItems]);

  // The inline error for a credited quantity or discount that is out of range
  // (#1089): never the browser's validation bubble, which fades away and left
  // the field unmarked while the preview total still counted the line.
  const lineError = useCallback((line: (typeof selectedLineItems)[number]): string | null => {
    if (creditNoteType === 'discount') {
      const billed = billedLines.get(line.quantityKey)?.lineTotal ?? line.item.line_total;
      return creditLineError('discount', discountAmounts[line.quantityKey] ?? '', billed, (n) => formatCurrency(n, currencyCode), { maxDecimals: 2 });
    }
    return creditLineError('quantity', returnLineQuantity(line, returnQuantities, serialTicks), leftToReturn(line.item), String, line.wholeQuantity ? { whole: true } : { maxDecimals: 3 });
  }, [billedLines, creditNoteType, currencyCode, discountAmounts, returnQuantities, serialTicks]);

  const previewTotal = useMemo(() => {
    if (creditNoteType === 'discount') {
      return selectedLineItems.reduce((sum, line) => {
        const discount = Number(discountAmounts[line.quantityKey] || 0);
        if (!Number.isFinite(discount) || discount <= 0) {
          return sum;
        }
        // The preview total leaves out invalid lines (#1089).
        if (lineError(line)) {
          return sum;
        }
        return sum + discount;
      }, 0);
    }

    // What the server will credit: each line's share after the invoice-level
    // discount and round-off, plus the TCS it reverses (#797). Invalid lines
    // (a quantity above what was sold) are left out (#1089).
    return returnPreviewTotal(selectedLineItems
      .filter((line) => !lineError(line))
      .map((line) => ({
        invoice: line.invoice,
        item: line.item,
        quantity: Number(returnLineQuantity(line, returnQuantities, serialTicks) || 0),
      })));
  }, [creditNoteType, discountAmounts, lineError, returnQuantities, selectedLineItems, serialTicks]);

  const discountPreviewSplit = useMemo(() => {
    if (creditNoteType !== 'discount') {
      return { taxable: 0, tax: 0 };
    }

    return selectedLineItems.reduce((acc, line) => {
      const discount = Number(discountAmounts[line.quantityKey] || 0);
      if (!Number.isFinite(discount) || discount <= 0) {
        return acc;
      }
      // An invalid line (over its billed amount, or the wrong shape) is not
      // counted either, so the split agrees with the header total (#1089).
      if (lineError(line)) {
        return acc;
      }

      const gstRate = Number(line.item.gst_rate || 0);
      const taxable = gstRate > 0 ? roundMoney(discount / (1 + (gstRate / 100))) : roundMoney(discount);
      const tax = roundMoney(discount - taxable);

      return {
        taxable: roundMoney(acc.taxable + taxable),
        tax: roundMoney(acc.tax + tax),
      };
    }, { taxable: 0, tax: 0 });
  }, [creditNoteType, discountAmounts, lineError, selectedLineItems]);

  // Clearing the typed amounts also clears their error state, so the next
  // note starts clean and errors show on blur or submit, not while typing
  // (#1089).
  const resetLineAmounts = useCallback(() => {
    setQuantities({});
    setDiscountAmounts({});
    setSerialTicks({});
    setSerialErrors({});
    setLineTouched({});
    setSubmitAttempted(false);
    // The state setters are stable (useState), but the hooks lint rule wants
    // them listed so the memoization is provably preserved.
  }, [setQuantities, setDiscountAmounts, setSerialTicks, setSerialErrors, setLineTouched, setSubmitAttempted]);

  const handleSerialTicks = useCallback((quantityKey: string, picked: string[], refreshed = false) => {
    setSerialTicks((current) => ({ ...current, [quantityKey]: picked }));
    // The user's own tick answers the refusal shown under the list; unticking a
    // unit the refresh found returned is part of showing that refusal.
    if (refreshed) return;
    setSerialErrors((current) => (
      current[quantityKey] === undefined
        ? current
        : Object.fromEntries(Object.entries(current).filter(([key]) => key !== quantityKey))
    ));
  }, [setSerialTicks, setSerialErrors]);

  // Nothing is filed for an inward note, so its date moves no return.
  const backdatedWarning = direction === 'outward' ? backdatedNoteWarning(creditNoteDate, today) : null;

  // A note past the GST deadline says so before saving (#1808), for a customer's note only.
  const lateWarning = useMemo(() => {
    const customerName = ledgers.find((ledger) => String(ledger.id) === selectedLedgerId)?.name || 'this customer';
    return lateNoteWarning(
      creditNoteDate,
      // Like the server, an invoice counts only when the note credits one of its lines.
      invoicesBeingCredited(filteredInvoices.filter((invoice) => selectedInvoiceMap.has(invoice.id)), payloadItems),
      customerName,
      direction,
    );
  }, [creditNoteDate, direction, filteredInvoices, ledgers, payloadItems, selectedInvoiceMap, selectedLedgerId]);

  /* The customer whose name was typed over (#1393): nobody is picked, so Save is off, until a pick or Escape. */
  const unpickedLedgerRef = useRef('');
  function unpickLedger() {
    unpickedLedgerRef.current = selectedLedgerId;
    setSelectedLedgerId('');
  }

  function handleLedgerChange(nextLedgerId: string, ledger?: Ledger) {
    const back = nextLedgerId !== '' && nextLedgerId === unpickedLedgerRef.current;
    unpickedLedgerRef.current = '';
    // Keep what the search found: a customer past the first 500 is not in the list (#1635).
    if (ledger) setLedgers((current) => withLedger(current, ledger));
    setSelectedLedgerId(nextLedgerId);
    /* Escape, or the same name typed back: the invoices and amounts chosen for that customer stay. */
    if (back) return;
    setSelectedInvoiceIds([]);
    resetLineAmounts();
    setReason('');
  }

  function handleToggleInvoice(invoiceId: number) {
    setSelectedInvoiceIds((current) => {
      if (current.includes(invoiceId)) {
        forgetBillLines([invoiceId]);
        return current.filter((value) => value !== invoiceId);
      }
      return [...current, invoiceId];
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (submitting) return;

    if (createBlocker) {
      const target = [createBlocker.targetId, ...(createBlocker.fallbackIds ?? [])]
        .map((id) => document.getElementById(id))
        .find((element) => element !== null);
      target?.scrollIntoView({ block: 'center' });
      target?.focus();
      return;
    }

    // The supplier's number and date, and the note's own date above them, come before the lines in the
    // form. All their errors show at once, and the first one gets the focus (#1831).
    if (direction === 'inward') {
      const problems = supplierNoteErrors(
        { number: supplierNoteNumber, date: supplierNoteDate },
        allInvoices.filter((invoice) => selectedInvoiceIds.includes(invoice.id)),
        indiaToday(),
      );
      setSupplierErrors(problems);
      if (problems.number || problems.date) {
        const noteDateProblem = creditNoteDateError(creditNoteDateChoice, today);
        setDateError(noteDateProblem);
        setSubmitAttempted(true);
        const firstWrong = noteDateProblem ? 'credit-note-date'
          : problems.number ? 'credit-note-supplier-number' : 'credit-note-supplier-date';
        const field = document.getElementById(firstWrong);
        field?.scrollIntoView({ block: 'center' });
        field?.focus();
        return;
      }
    }

    // An invalid line never sends: focus and scroll to the first one (#1089).
    setSubmitAttempted(true);
    const firstInvalid = selectedLineItems.findIndex((line) => lineError(line));
    if (firstInvalid >= 0) {
      const input = document.getElementById(`credit-line-input-${firstInvalid}`) as HTMLInputElement | null;
      input?.scrollIntoView({ block: 'center' });
      input?.focus();
      return;
    }

    // The date field's `required` and `max` are documentation now that the
    // form is noValidate, so both are checked here (#1089).
    const noteDateProblem = creditNoteDateError(creditNoteDateChoice, today);
    if (noteDateProblem) {
      setDateError(noteDateProblem);
      document.getElementById('credit-note-date')?.focus();
      return;
    }

    const payload: CreditNoteCreate = {
      ledger_id: Number(selectedLedgerId),
      invoice_ids: selectedInvoiceIds,
      credit_note_type: creditNoteType,
      direction,
      supplier_credit_note_number: direction === 'inward' ? supplierNoteNumber.trim() : null,
      supplier_credit_note_date: direction === 'inward' ? supplierNoteDate : null,
      credit_note_date: creditNoteDateChoice,
      reason: reason.trim() || null,
      items: payloadItems,
    };

    try {
      setSubmitting(true);
      const response = await createCreditNote(payload);
      setGstWarnings((response.data.gst_warnings || []).map(
        (warning) => `${response.data.credit_note_number}: ${warning}`,
      ));
      setSuccess(
        direction === 'inward'
          ? `Supplier credit note ${supplierNoteNumber.trim()} recorded as ${response.data.credit_note_number}.`
          : `Credit note ${response.data.credit_note_number} created.`,
      );
      draft.saved();
      setEditedMark(null);
      setReason('');
      setSelectedInvoiceIds([]);
      resetLineAmounts();
      // The date returns to today, so its inline error must go with it (#1089).
      setDateError(null);
      setSupplierNoteNumber('');
      setSupplierNoteDate('');
      setCreditNoteDateChoice(null);
      keepRowsOnReload.current = true;
      setRefreshKey((value) => value + 1);
      setFormOpen(false);
      // Returned units are back in stock: every serial list must read them again.
      void queryClient.invalidateQueries({ queryKey: serialQueryKeys.all });
      // The chip on the Invoice Feed reads this note: refetch it (#1708).
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      const next = new URLSearchParams(searchParams);
      next.delete('ledger');
      next.delete('invoice');
      setSearchParams(next, { replace: true });
      await refreshBillsAfterSave();
    } catch (err) {
      const message = getApiErrorMessage(err, 'Unable to create credit note');
      // The bills are read again: a ticked bill that was edited since is taken off and the box says
      // so, instead of the server's message. Any other refusal, or a list that can't be read, keeps it (#1818).
      try {
        if (takeOffEditedBills(await fetchInvoices()) > 0) return;
      } catch {
        // Not read: the server's message stands.
      }
      // A refused serial of a line on screen shows under that line's list, which
      // is read again so the unit shows why; anything else stays a toast (#1603).
      const refusedLine = selectedLineItems.find((line) => (
        line.serialLine && refusedSerial(message, serialTicks[line.quantityKey] ?? []) !== null
      ));
      const refused = refusedLine ? refusedSerial(message, serialTicks[refusedLine.quantityKey] ?? []) : null;
      if (refusedLine && refused) {
        setSerialErrors((current) => ({ ...current, [refusedLine.quantityKey]: refusedSerialMessage(refused, direction, message) }));
        void queryClient.invalidateQueries({ queryKey: serialQueryKeys.allUnits(refusedLine.item.product_id) });
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  // The bills the form offers are read again after a save that worked. If only that read fails,
  // the toast must not read as a failed save (#1778).
  async function refreshBillsAfterSave() {
    try {
      takeOffEditedBills(await fetchInvoices());
    } catch {
      setError(LOAD_SAVED_NOT_REFRESHED);
    }
  }

  async function handleCancelCreditNote(creditNoteId: number) {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    try {
      setError('');
      setCancellingId(creditNoteId);
      const response = await cancelCreditNote(creditNoteId);
      setCreditNotes((current) => current.map((note) => note.id === creditNoteId ? response.data : note));
      setCancelTarget(null);
      setSuccess('Credit note cancelled.');
      keepRowsOnReload.current = true;
      setRefreshKey((value) => value + 1);
      // A cancelled note's chip must leave the Invoice Feed (#1708).
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      setPreviewCreditNote(null);
      await refreshBillsAfterSave();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to cancel credit note'));
    } finally {
      cancelInFlight.current = false;
      setCancellingId(null);
    }
  }

  // Exports every note the current filters select, not just the visible
  // page: the export pages the list endpoint itself (see credit-notes/exports).
  async function handleExportCreditNotesCsv() {
    try {
      setExporting(true);
      setError('');
      await exportCreditNotesCsv(
        {
          search: search || undefined,
          status: statusFilter || undefined,
          direction: (directionFilter || undefined) as CreditNoteDirection | undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          invoice_id: billFilterId ?? undefined,
        },
        ledgers,
        allInvoices,
      );
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to export credit notes as CSV'));
    } finally {
      setExporting(false);
    }
  }

  function retryList() {
    setRefreshKey((value) => value + 1);
    // The form's customers, bills and items failed along with the list: ask for them again too (#1778).
    if (company === null) {
      setBootstrapError('');
      setBootstrapKey((value) => value + 1);
    }
  }

  return (
    <>
      <StatusToasts
        error={error || (firstLoadFailed ? '' : bootstrapError)}
        success={success}
        onClearError={() => { setError(''); setBootstrapError(''); }}
        onClearSuccess={() => setSuccess('')}
      />
      {gstWarnings.length > 0 ? (
        <div className="panel stack" role="alert">
          {gstWarnings.map((warning) => <p className="field-warning" key={warning}>{warning}</p>)}
          <button type="button" className="button button--secondary button--small" onClick={() => setGstWarnings([])}>Dismiss GST warning</button>
        </div>
      ) : null}

      <div className="page-grid">
        <section className="page-hero">
          <div>
            <p className="eyebrow">Sales</p>
            <h1 className="page-title">Credit / Debit Notes</h1>
            <p className="section-copy">
              Money you give back to a customer when goods come back or you allow a discount after billing. Open a note to print or share it.
            </p>
          </div>
          {firstLoadFailed ? null : <div className="button-row">
            <button type="button" className="button button--primary" onClick={openForm}>
              <Plus size={14} aria-hidden="true" /> New credit note
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={loadingCreditNotes || exporting || creditNotes.length === 0}
              onClick={() => void handleExportCreditNotesCsv()}
            >
              {exporting ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>}
        </section>

        {firstLoadFailed ? (
          <LoadFailedPanel page="creditNotes" reason={failReason} onRetry={retryList} />
        ) : (
        <section className="content-grid content-grid--single">
          <article className="panel stack">
            <div className="chip-row" role="group" aria-label="Filter by status">
              {([['', 'All', counts.active + counts.cancelled], ['active', 'Active', counts.active], ['cancelled', 'Cancelled', counts.cancelled]] as const).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  className={`button ${statusFilter === value ? 'button--secondary' : 'button--ghost'}`}
                  aria-pressed={statusFilter === value}
                  onClick={() => { setStatusFilter(value); setListPage(1); }}
                >
                  {listFailed ? label : `${label} (${count})`}
                </button>
              ))}
            </div>

            {billFilterId !== null ? (
              <p className="field-hint" data-testid="credit-note-bill-filter">
                Showing only the notes made against one bill.{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    next.delete('bill');
                    setSearchParams(next, { replace: true });
                    setListPage(1);
                  }}
                >
                  Show all notes
                </button>
              </p>
            ) : null}

            <div className="field-grid">
              <div className="field">
                <SearchInput
                  id="credit-note-search"
                  label="Search credit notes"
                  wrapperClassName="ledger-search"
                  inputClassName="input ledger-search__input"
                  iconClassName="ledger-search__icon"
                  clearClassName="ledger-search__clear"
                  value={search}
                  onChange={(value) => { setSearch(value); setListPage(1); }}
                  placeholder="Number or customer"
                />
              </div>
            </div>

            <div>
              <button
                type="button"
                className="button button--ghost button--small"
                aria-expanded={showMoreFilters}
                onClick={() => setShowMoreFilters((open) => !open)}
              >
                More filters
              </button>
            </div>

            {showMoreFilters ? (
              <div className="field-grid">
                <label>
                  <span>Type</span>
                  <select
                    className="select"
                    value={directionFilter}
                    onChange={(event) => { setDirectionFilter(event.target.value); setListPage(1); }}
                  >
                    <option value="">All</option>
                    <option value="outward">Customer notes</option>
                    <option value="inward">Supplier notes</option>
                  </select>
                </label>
                <label>
                  <span>From</span>
                  <input className="input" type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setListPage(1); }} />
                </label>
                <label>
                  <span>To</span>
                  <input className="input" type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setListPage(1); }} />
                </label>
              </div>
            ) : null}

            <CreditNotesList
              notes={creditNotes}
              ledgers={ledgers}
              invoices={allInvoices}
              currencyCode={currencyCode}
              highlightId={highlightCreditNoteId}
              loading={loadingCreditNotes}
              failed={listFailed}
              failedReason={failReason}
              onRetry={retryList}
              hasFilters={hasFilters}
              firstRun={isFirstRun(companyHasInvoice)}
              onFinishFirstBill={() => navigate('/invoices')}
              page={listPage}
              totalPages={listTotalPages}
              total={listTotal}
              pageSize={pageSize}
              onPageChange={setListPage}
              onView={setPreviewCreditNote}
              onNew={openForm}
            />
          </article>
        </section>
        )}
      </div>

      {formOpen ? (
        <div className="modal-overlay">
          <div
            className="modal-panel modal-panel--credit-note-form"
            role="dialog"
            aria-modal="true"
            aria-labelledby="credit-note-form-title"
            {...draft.interactionProps}
          >
            <div className="panel__header">
              <div>
                <p className="eyebrow">New</p>
                <h2 className="nav-panel__title" id="credit-note-form-title">New credit note</h2>
              </div>
              <div className="panel__header-actions">
                <div style={{ textAlign: 'right' }}>
                  <p className="eyebrow">Credit total</p>
                  <strong>{formatCurrency(previewTotal, currencyCode)}</strong>
                </div>
                <ModalCloseButton onClick={closeForm} label="Close credit note form" disabled={submitting} />
              </div>
            </div>

          {loadingBootstrap || draft.restoring ? <LoadingState message="Loading customers, invoices, and products..." /> : null}

          {!loadingBootstrap && !draft.restoring ? (
            <form className="stack" onSubmit={handleSubmit} noValidate>
              {draft.notice ? (
                <KeptDraftNotice
                  title={CREDIT_NOTE_NOTICE_TITLE}
                  savedAt={draft.notice.savedAt}
                  saveLabel={creditNoteSaveLabel(direction)}
                  droppedItems={0}
                  customerDropped={draft.notice.customerDropped}
                  extraLines={draft.notice.extraLines}
                  onStartFresh={draft.startFresh}
                />
              ) : null}
              <div className="field-grid">
                <label>
                  <span>This note is for *</span>
                  <select
                    id="credit-note-direction"
                    className="select"
                    value={direction}
                    onChange={(event) => {
                      setDirection(event.target.value as CreditNoteDirection);
                      setSelectedInvoiceIds([]);
                      resetLineAmounts();
                      setSupplierNoteNumber('');
                      setSupplierNoteDate('');
                      setSupplierErrors({});
                    }}
                  >
                    <option value="outward">A customer (we give a credit)</option>
                    <option value="inward">A supplier (they gave us a credit)</option>
                  </select>
                </label>
                <label>
                  <span>{direction === 'inward' ? 'Supplier *' : 'Customer *'}</span>
                  <LedgerCombobox
                    key={draft.freshStart}
                    id="credit-note-ledger"
                    ledgers={ledgers}
                    value={selectedLedgerId}
                    onChange={handleLedgerChange}
                    onUnpick={unpickLedger}
                    required
                  />
                </label>
                <label>
                  <span>What happened? *</span>
                  <select
                    className="select"
                    value={creditNoteType}
                    onChange={(event) => {
                      const nextType = event.target.value as 'return' | 'discount';
                      setCreditNoteType(nextType);
                      resetLineAmounts();
                    }}
                  >
                    {Object.entries(createCreditNoteTypeLabels).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Date *</span>
                  <input
                    id="credit-note-date"
                    className="input"
                    type="date"
                    required
                    max={today}
                    value={creditNoteDate}
                    aria-invalid={dateError ? 'true' : undefined}
                    aria-describedby={dateError ? 'credit-note-date-error' : undefined}
                    onChange={(event) => {
                      setDateError(null);
                      setCreditNoteDateChoice(nextCreditNoteDateChoice(event.target.value, today));
                    }}
                  />
                  {dateError ? <p className="field-error" id="credit-note-date-error" role="alert" style={{ margin: 0 }}>{dateError}</p> : null}
                </label>
              </div>
              {backdatedWarning ? <p className="field-warning" role="alert">{backdatedWarning}</p> : null}

              {direction === 'inward' ? (
                <>
                  <p className="hint" style={{ margin: 0 }}>
                    Nothing is filed for this note — the supplier declares it and it reaches
                    you in GSTR-2B. Record their number and date so the two can be matched.
                  </p>
                  <SupplierNoteFields
                    number={supplierNoteNumber}
                    date={supplierNoteDate}
                    maxDate={indiaToday()}
                    errors={supplierErrors}
                    onNumberChange={(value) => {
                      setSupplierErrors((current) => ({ ...current, number: undefined }));
                      setSupplierNoteNumber(value);
                    }}
                    onDateChange={(value) => {
                      setSupplierErrors((current) => ({ ...current, date: undefined }));
                      setSupplierNoteDate(value);
                    }}
                  />
                </>
              ) : null}

              <label>
                <span>Note (optional)</span>
                <textarea
                  className="textarea"
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="For example: damaged goods"
                />
              </label>

              <div className="stack" style={{ gap: '12px' }}>
                <div className="panel" style={{ padding: '16px' }}>
                  <div className="panel__header">
                    <div>
                      <p className="eyebrow">Step 1</p>
                      <h3 className="nav-panel__title" style={{ fontSize: '1rem' }}>Pick the invoices</h3>
                    </div>
                    {selectedLedgerId ? (
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                        {direction === 'inward'
                          ? `${filteredInvoices.length} purchase ${filteredInvoices.length === 1 ? 'bill' : 'bills'} from this supplier`
                          : `${filteredInvoices.length} ${filteredInvoices.length === 1 ? 'invoice' : 'invoices'} for this customer`}
                      </span>
                    ) : null}
                  </div>

                  {filteredInvoices.length === 0 ? (
                    <EmptyState message={
                      !selectedLedgerId
                        ? direction === 'inward'
                          ? 'Pick the supplier above to see their purchase bills.'
                          : 'Pick the customer above to see their invoices.'
                        : direction === 'inward'
                          ? 'This supplier has no bills to credit yet.'
                          : 'This customer has no invoices to credit yet.'
                    } />
                  ) : null}

                  <div className="stack" style={{ gap: '10px' }}>
                    {filteredInvoices.map((invoice) => {
                      // Nothing left to return (#1600): greyed, can't be ticked, its own badge.
                      const fullyReturned = fullyReturnedIds.has(invoice.id);
                      const creditStatus = fullyReturned ? fullyReturnedMeta : invoiceCreditStatusMeta[invoice.credit_status];
                      const checked = selectedInvoiceMap.has(invoice.id);
                      return (
                        <label
                          key={invoice.id}
                          style={{
                            display: 'flex',
                            gap: '12px',
                            padding: '12px',
                            border: checked ? '1px solid var(--accent)' : '1px solid var(--border)',
                            borderRadius: '12px',
                            alignItems: 'flex-start',
                            cursor: fullyReturned ? 'not-allowed' : 'pointer',
                            ...(fullyReturned ? { opacity: 0.6, background: 'var(--bg-soft)' } : {}),
                          }}
                        >
                          <input
                            type="checkbox"
                            id={invoice.id === firstPickableInvoiceId ? 'credit-note-first-invoice' : undefined}
                            disabled={fullyReturned}
                            checked={checked}
                            onChange={() => handleToggleInvoice(invoice.id)}
                            style={{ marginTop: '4px' }}
                          />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                              <div>
                                <strong>{invoice.invoice_number || `#${invoice.id}`}</strong>
                                {invoice.supplier_invoice_number ? (
                                  <p style={{ margin: '4px 0 0', fontWeight: 600, overflowWrap: 'anywhere' }}>
                                    Supplier's bill {invoice.supplier_invoice_number}
                                  </p>
                                ) : null}
                                <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>Date {formatDate(invoice.invoice_date)} • {plural(invoice.items.length, 'item')}</p>
                                {fullyReturned ? (
                                  <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: '0.8rem' }}>Nothing left to return.</p>
                                ) : null}
                              </div>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                <span style={{ padding: '4px 10px', borderRadius: '999px', background: creditStatus.background, color: creditStatus.color, fontSize: '0.8rem', fontWeight: 600 }}>
                                  {creditStatus.label}
                                </span>
                                <span style={{ fontWeight: 600 }}>{formatCurrency(invoice.total_amount, invoice.company_currency_code || currencyCode)}</span>
                              </div>
                            </div>
                            <p style={{ margin: '8px 0 0', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                              {(invoice.items || []).slice(0, 3).map((item) => {
                                const matchedProduct = products.find((product) => product.id === item.product_id);
                                return `${matchedProduct?.name || `Product #${item.product_id}`} x${item.quantity}`;
                              }).join(', ')}
                              {(invoice.items || []).length > 3 ? ' +' : ''}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  <EditedBillsNotice notice={editedNotice} boxRef={editedBoxRef} />
                  {lateWarning ? <LateNoteWarning warning={lateWarning} /> : null}
                </div>

                <div className="panel" style={{ padding: '16px' }}>
                  <div className="panel__header">
                    <div>
                      <p className="eyebrow">Step 2</p>
                      <h3 className="nav-panel__title" style={{ fontSize: '1rem' }}>
                        {creditNoteType === 'discount' ? 'Discount to give (incl. GST)' : 'How much to give back'}
                      </h3>
                    </div>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>{plural(payloadItems.length, 'line')} selected</span>
                  </div>

                  {creditNoteType === 'discount' ? (
                    <p style={{ margin: '0 0 8px', color: 'var(--text-muted)' }}>
                      Auto split: Taxable {formatCurrency(discountPreviewSplit.taxable, currencyCode)} + Tax {formatCurrency(discountPreviewSplit.tax, currencyCode)}
                    </p>
                  ) : null}

                  {selectedLineItems.length === 0 ? <EmptyState message="Tick an invoice above to see its items." /> : null}

                  <div className="stack" style={{ gap: '10px' }}>
                    {selectedLineItems.map((line, lineIndex) => {
                      const discountAmount = Number(discountAmounts[line.quantityKey] || 0);
                      const gstRate = Number(line.item.gst_rate || 0);
                      const taxableSplit = gstRate > 0 ? roundMoney(discountAmount / (1 + (gstRate / 100))) : roundMoney(discountAmount);
                      const taxSplit = roundMoney(discountAmount - taxableSplit);
                      const billedLine = billedLines.get(line.quantityKey);
                      const billedLineTotal = billedLine?.lineTotal ?? line.item.line_total;
                      // The inline error shows on blur and on submit (#1089).
                      const error = lineError(line);
                      const errorShown = Boolean(error && (submitAttempted || lineTouched[line.quantityKey]));
                      // A goods return shows what came back and caps at what is left (#1600).
                      const left = leftToReturn(line.item);
                      const allReturned = creditNoteType === 'return' && left === 0;

                      return (
                      <div
                        key={line.quantityKey}
                        className="credit-line"
                        style={allReturned ? { opacity: 0.6, background: 'var(--bg-soft)' } : undefined}
                      >
                        <div className="credit-line__name">
                          <strong>{line.productName}</strong>
                          <p className="credit-line__meta">
                            Invoice {line.invoice.invoice_number || `#${line.invoice.id}`} • {creditNoteType === 'discount' ? `Qty ${line.item.quantity} • ` : null}GST {line.item.gst_rate}%
                          </p>
                          {creditNoteType === 'return' ? (
                            <p className="credit-line__meta">
                              {soldReturnedText(line.item)}<strong>Left {left}</strong>
                            </p>
                          ) : null}
                        </div>
                        {creditNoteType === 'return' ? (
                          <ReturnLineTotal
                            selection={{
                              invoice: line.invoice,
                              item: line.item,
                              quantity: Number(returnLineQuantity(line, returnQuantities, serialTicks) || 0),
                            }}
                            billedLineTotal={billedLineTotal}
                            billedLine={billedLine}
                            invalid={Boolean(error)}
                            currencyCode={line.invoice.company_currency_code || currencyCode}
                          />
                        ) : (
                        <div className="credit-line__total">
                          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.85rem' }}>Line total</p>
                          <strong>{formatCurrency(billedLineTotal, line.invoice.company_currency_code || currencyCode)}</strong>
                          {creditNoteType === 'discount' && discountAmount > 0 && !error ? (
                            <p style={{ margin: '6px 0 0', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                              Split {formatCurrency(taxableSplit, line.invoice.company_currency_code || currencyCode)} + {formatCurrency(taxSplit, line.invoice.company_currency_code || currencyCode)}
                            </p>
                          ) : null}
                        </div>
                        )}
                        {allReturned ? (
                          <div>
                            <span style={{ display: 'block', marginBottom: '4px' }}>Credit qty</span>
                            <strong>All returned</strong>
                          </div>
                        ) : (
                        <label>
                          <span style={{ display: 'block', marginBottom: '4px' }}>
                            {creditNoteType === 'discount' ? 'Discount (incl tax)' : 'Credit qty'}
                            {line.serialLine ? <Lock size={11} className="field__lock" aria-hidden="true" /> : null}
                          </span>
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={creditNoteType === 'discount' ? billedLineTotal : left}
                            step={creditNoteType === 'discount' ? '0.01' : line.wholeQuantity ? '1' : '0.001'}
                            id={`credit-line-input-${lineIndex}`}
                            // A serial line's quantity is the serials ticked below (#1603).
                            disabled={line.serialLine}
                            title={line.serialLine ? 'Credit qty follows the serial numbers you tick' : undefined}
                            value={creditNoteType === 'discount'
                              ? (discountAmounts[line.quantityKey] || '')
                              : returnLineQuantity(line, returnQuantities, serialTicks)}
                            aria-invalid={errorShown ? 'true' : undefined}
                            aria-describedby={errorShown ? `credit-line-error-${lineIndex}` : undefined}
                            onBlur={() => setLineTouched((current) => ({ ...current, [line.quantityKey]: true }))}
                            onChange={(event) => {
                              if (creditNoteType === 'discount') {
                                setDiscountAmounts((current) => ({
                                  ...current,
                                  [line.quantityKey]: event.target.value,
                                }));
                                return;
                              }

                              setQuantities((current) => ({
                                ...current,
                                [line.quantityKey]: event.target.value,
                              }));
                            }}
                            placeholder="0"
                          />
                        </label>
                        )}
                        {errorShown && error ? (
                          <p className="field-error credit-line__error" id={`credit-line-error-${lineIndex}`} role="alert">
                            {error}
                          </p>
                        ) : null}
                        {line.serialLine && !allReturned ? (
                          <CreditNoteSerialPicker
                            idPrefix={`credit-line-serials-${lineIndex}`}
                            productId={line.item.product_id}
                            invoiceId={line.invoice.id}
                            direction={direction}
                            billSerials={line.item.serial_numbers ?? []}
                            picked={serialTicks[line.quantityKey] ?? []}
                            error={serialErrors[line.quantityKey] ?? null}
                            onChange={(picked, refreshed) => handleSerialTicks(line.quantityKey, picked, refreshed)}
                          />
                        ) : null}
                      </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {!submitting && createBlocker ? (
                <p
                  id="credit-note-create-hint"
                  className="field-hint"
                  role="status"
                  style={{ fontSize: '0.85rem', margin: '0 0 8px' }}
                >
                  {createBlocker.message}
                </p>
              ) : null}
              <div className="button-row">
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={submitting}
                  aria-disabled={!submitting && createBlocker ? 'true' : undefined}
                  aria-describedby={!submitting && createBlocker ? 'credit-note-create-hint' : undefined}
                >
                  <FilePlus2 size={16} />
                  {submitting
                    ? (direction === 'inward' ? 'Saving...' : 'Creating...')
                    : creditNoteSaveLabel(direction)}
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => {
                    setSelectedInvoiceIds([]);
                    resetLineAmounts();
                    setReason('');
                    setCreditNoteType('return');
                    setDirection('outward');
                    setSupplierNoteNumber('');
                    setSupplierNoteDate('');
                    // The date returns to today, so its inline error must go too (#1089).
                    setDateError(null);
                    setSupplierErrors({});
                    setCreditNoteDateChoice(null);
                  }}
                >
                  Reset form
                </button>
              </div>
            </form>
          ) : null}
          </div>
        </div>
      ) : null}

      {/* After the preview in the DOM, so the confirmation stacks above it. */}
      {previewCreditNote ? (
        <CreditNotePreview
          creditNoteId={previewCreditNote.id}
          creditNoteNumber={previewCreditNote.credit_note_number}
          documentLabel={noteDocumentLabel(previewCreditNote.direction)}
          canShare={previewCreditNote.status === 'active'}
          ledgerPhone={ledgers.find((entry) => entry.id === previewCreditNote.ledger_id)?.phone_number}
          companyName={company?.name}
          onClose={() => { if (!cancelTarget) setPreviewCreditNote(null); }}
          onError={(message) => setError(message)}
          onCancelNote={previewCreditNote.status === 'active' ? () => setCancelTarget(previewCreditNote) : undefined}
          cancelling={cancellingId === previewCreditNote.id}
        />
      ) : null}

      {cancelTarget ? (
        <ConfirmDialog
          title={`Cancel ${cancelTarget.credit_note_number}?`}
          message={creditNoteCancelMessage(
            cancelTarget,
            ledgers.find((ledger) => ledger.id === cancelTarget.ledger_id)?.name || (cancelTarget.direction === 'inward' ? 'this supplier' : 'this customer'),
            creditNoteInvoiceLabels(cancelTarget.invoice_ids, allInvoices),
            currencyCode,
          )}
          confirmText={cancellingId === cancelTarget.id ? 'Cancelling...' : 'Cancel credit note'}
          cancelText="Keep it"
          danger
          confirmDisabled={cancellingId !== null}
          onConfirm={() => void handleCancelCreditNote(cancelTarget.id)}
          onCancel={() => { if (!cancelInFlight.current) setCancelTarget(null); }}
        />
      ) : null}
    </>
  );
}
