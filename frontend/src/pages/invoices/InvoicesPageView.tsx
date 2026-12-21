import { useEffect, useRef, useState } from 'react';
import { invoiceToastMessage } from '../../utils/invoiceToast';
import { invoiceSaveWarningMessage } from '../../utils/invoiceSaveWarnings';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { shouldResetQuotationEntry } from '../../utils/quotationNavigation';
import { Boxes, Lock, Plus, Repeat, Trash2 } from 'lucide-react';
import axios from 'axios';
import api, { getApiErrorCode, getApiErrorMessage } from '../../api/client';
import { showsComposerLoadError } from './composerLoadError';
import type { CompanyAccount, CompanyProfile, DiscountMode, Invoice, InvoiceCreate, Ledger, LedgerAddress, Payment, PaymentCreate, Product, DeliveryChallanConversionDraft, Quotation, QuotationConversionDraft, QuotationFields } from '../../types/api';
import InvoicePreview from '../../components/InvoicePreview';
import QuotationPreview from '../../components/QuotationPreview';
import ConfirmDialog from '../../components/ConfirmDialog';
import ScanBar, { type ScanOutcome, type ScanResolution } from '../../components/ScanBar';
import StatusToasts from '../../components/StatusToasts';
import ProductCombobox from '../../components/ProductCombobox';
import LedgerCombobox from '../../components/LedgerCombobox';
import TaxInclusiveToggle from '../../components/TaxInclusiveToggle';
import { prefersReducedMotion, revealComposerSetting } from '../../utils/composerSettingTarget';
import formatCurrency from '../../utils/formatting';
import { computeInvoiceTotals, computeLineTotal, gstHeads, priceColumnLabel, priceIncludesGstExample, type InvoiceTotalLine } from '../../utils/invoiceTotals';
import { tcsLabel } from '../../utils/tcs';
import { toIsoDate } from '../../utils/dateRanges';
import { isInterstateSupply } from '../../utils/invoiceTax';
import { LAST_BILL_PLACE_OF_SUPPLY_HINT, conversionTaxSplitNotice, isInterstatePlaceOfSupply, showsServerTaxSplitWarning, lastPlaceOfSupplyLookups, looksUpLastPlaceOfSupply, resolvePlaceOfSupply, showsLastBillHint, stalePlaceOfSupplyWarning, takesPlaceOfSupply, type PlaceOfSupplyChoice } from '../../utils/gstStates';
import PlaceOfSupplyField from '../../components/PlaceOfSupplyField';
import { createDueDateFormState, formatInvoiceDateLabel, resolveDueDate, type DueDateMode } from '../../utils/invoiceDueDate.ts';
import {
  readInvoiceComposerPrefs,
  updateInvoiceComposerPrefs,
} from '../../utils/invoiceComposerPrefs.ts';
import { fetchSalesPersons, salesPersonQueryKeys } from '../../features/salesPersons/api';
import {
  canManageSalesPersons,
  composerSalesPerson,
  noSalesPersonsHint,
  LAST_BILL_SALES_PERSON_HINT,
  salesPersonPayload,
  withSavedSalesPerson,
  type KeptSalesPerson,
} from '../../features/salesPersons/salesPersons';
import { useFY } from '../../context/FYContext';
import FYDateWarning from '../../components/FYDateWarning';
import { useShortcuts } from '../../context/ShortcutsContext';
import { fetchBillsDueToRepeat, fetchInvoiceById, fetchInvoiceComposerData, fetchLastSalesBill, fetchLedgerAddresses, fetchLedgerById, fetchProductById, fetchTcsSections } from '../../features/invoices/api';
import RepeatControl from './components/RepeatControl';
import {
  DUE_CARD_ID,
  alreadyMadeMessage,
  composerDueLink,
  defaultRepeatDay,
  indiaToday,
  moreOptionsRepeatPrefix,
  repeatControlShown,
  repeatNotice,
  repeatSavedNote,
  repeatUntilProblem,
  scrollComposerToTop,
  type RepeatSource,
} from '../../utils/invoiceRepeat';
import { EMPTY_TCS_FORM, buildTcsPayload, effectiveTcsRate, findTcsSection, reconcileTcsSection, tcsFormForCopy, tcsFormFromDocument, tcsFormOnBuyerChange, tcsTotalsInput, type TcsFormState } from './tcsForm';
import { editingInvoiceTitle } from './editingTitle';
import { billCarriesTax, BILL_OF_SUPPLY, isComposition } from '../../features/composition/composition';
import { duplicatedFromFields } from './duplicatedFrom';
import { lineNeedsSerials, unserialedProductIds } from './serialLines';
import TcsFields from './components/TcsFields';
import ComposerTotals from './components/ComposerTotals';
import { BILL_DISCOUNT_ID, billDiscountHint, copiedDiscountValue, copiedDocumentNote, oldDocumentNote } from './composerTotalsText';
import { createQuotation, fetchConversionDraft, fetchQuotationById, updateQuotation } from '../../features/quotations/api';
import { quotationQueryKeys } from '../../features/quotations/queryKeys';
import { convertDeliveryChallan, fetchChallanConversionDraft } from '../../features/deliveryChallans/api';
import { deliveryChallanQueryKeys } from '../../features/deliveryChallans/queryKeys';
import { useComposerOrder } from '../../utils/composerOrder';
import { activeCompanyId, blocksKeptDraft, hasComposerDocumentParam, isFirstRun, opensQuotationComposer, showBillTypeRow, urlPicksBillType, voucherTypeOptions } from '../../utils/getStarted';
import { challanQuantityNotes, challanReferenceText, readChallanAlreadyInvoiced } from '../../utils/challanConversion';
import {
  composerDocumentName,
  conversionDateDefaults,
  conversionDraftToFormItems,
  conversionLineShortfalls,
  conversionPayload,
  defaultValidUntil,
  formItemToQuotationLine,
  isQuotationVoucher,
  isSaleLikeVoucher,
  quotationToFormItems,
  type ComposerVoucherType,
} from '../../utils/quotationDraft';
import { invoiceQueryKeys } from '../../features/invoices/queryKeys';
import { missingQuantity, readStockShortage } from '../../features/invoices/stockShortage';
import { useFirstInvoiceTourStore } from '../../store/useFirstInvoiceTourStore';
import ComposerNextStep from '../../components/ComposerNextStep';
import { BillTypeRow, COMPOSER_SUBMIT_HINT_ID, ComposerInvoiceCount, ComposerSubmitHint, FirstCustomerHint, FirstItemButton, VoucherTypeSelect } from '../../components/ComposerFirstRun';
import { useCompanyHasInvoice } from '../../features/firstInvoiceTour/useCompanyHasInvoice';
import { FIRST_INVOICE_QUERY_KEY, showComposerSubmitHint } from '../../features/firstInvoiceTour/tourSteps';
import { useInvoiceComposerStore } from '../../store/useInvoiceComposerStore';
import LedgerQuickCreateModal from './components/LedgerQuickCreateModal';
import ProductQuickCreateModal, { serialAndDecimalOptionsVisible } from './components/ProductQuickCreateModal';
import { countsStockByDefault } from '../catalogue/productFormRules';
import SerialChips from './components/SerialChips';
import SerialPickerModal from './components/SerialPickerModal';
import StockUpdateModal from './components/StockUpdateModal';
import ReceiptModal from '../../components/ReceiptModal';
import { counterpartyFor } from './counterparty';
import { hasFinePointer, shouldAutofocusCustomer, urlBlocksCustomerAutofocus } from './customerAutofocus';
import { billingAsLine, isDefaultEntry, savedDocumentsLabel, savedDocumentsRoute, totalBarLabel } from './composerMobile';
import {
  initialLineDetails,
  interstateBillOfSupplyWarning,
  keepLineDetailsOpen as keptLineDetailsOpen,
  lineDetailsOpen,
  lineGstLabel,
  lineHasDetails,
  moreOptionsSummary,
  showsStockQuickAction,
  placeOfSupplyMode,
  toggleLineDetails,
  type LineDetailsState,
} from './composerLayout';
import { billHasUnsavedWork, lineDroppedOnSave, lineEnterAction, lineEnterField, linesToSave } from './lineEntry';
import { reportUnsavedBill } from '../../lib/pageCompany';
import { LineDetailsToggle, MORE_OPTIONS_ID, MoreOptionsToggle, PlaceOfSupplyLine, PricesIncludeGstNote } from './components/ComposerDisclosures';
import { FieldError, useFormFieldErrors } from '../../hooks/useFormFieldErrors';
import { matchTypedItem, type TypedItemMatch } from '../../components/typedItemMatch';
import { runAfterPress, pressInProgress } from './afterPointerRelease';
import { useSavedLedgerFetch } from '../../utils/useSavedLedgerFetch';
import { keepProductsInUse, lineProductsToFetch, useLineProductFetch } from './lineProducts';
import { customerProblem, keepPickedLedger, ledgersMayBePartial, matchTypedLedger, needsServerLookup, savedLedgerToFetch, withLedger, type LedgerLookup } from '../../utils/typedLedgerMatch';
import CustomerNotice from './components/CustomerNotice';
import { itemNotice, itemProblem, linePickedWith, lineUnpicked, nextUnsavedLineId, priceAfterAdd, recheckTypedLines, sheetPriceFromLine, type TypedItemCheck } from './typedItem';
import TypedItemNotice from './components/TypedItemNotice';
import BilledRateNote from './components/BilledRateNote';
import { billedRateChange, lineAtCurrentRate, lineGstRateFor as billedLineGstRate, savedLineGstRate, savedRateAfterPick, withEditGstRates } from './billedRate';
import { createItem, lineDiscountType, type InvoiceFormItem } from './types';
import { allowDecimalsPayload, canEditProducts } from './allowDecimals';
import { useAuth } from '../../context/AuthContext';
import { useAuthStore } from '../../store/useAuthStore';
import KeptDraftNotice from '../../components/KeptDraftNotice';
import { clearFormDraft, formDraftKey, localDraftStorage, readFormDraft, writeFormDraft } from '../../utils/formDraft';
import { draftFormName, draftKindOf, draftIsKept, hasRealInput, keptNoticeStays, isOfferKind, keptNoticeTitle, newInvoiceDraftFrom, newInvoiceDraftSnapshot, restoredValidUntil, restoresOnSwitch, restoreNewInvoiceDraft, switchesComposer, type DraftKind, type NewInvoiceDraft } from '../../utils/newInvoiceDraft';
import { defaultPaymentAccountId } from '../../utils/cashBank';
import {
  billDiscountProblem,
  billTotalProblem,
  checkProblem,
  composerSubmitReason,
  discountProblem,
  fieldProblemMessage,
  formatMoneyLimit,
  isZeroTotalBill,
  lineAmountProblem,
  priceProblem,
  quantityProblem,
  zeroTotalBillCopy,
  type ComposerProblem,
  offersAllowDecimals,
  wholeQuantityAdminNote,
  type ComposerProblemKind,
  type LineField,
  type ProblemProduct,
} from './composerProblems';

const LINE_FIELDS: LineField[] = ['product', 'quantity', 'price', 'discount'];

/** A new invoice copied from a document that took its bill discount after GST (#1154). */
type CopiedAfterGst = {
  source: 'quotation' | 'invoice';
  total: number;
  /** Its flat discount was above the subtotal, so the copy's came down to the subtotal. */
  cut: { was: number; now: number } | null;
};

function lineFieldId(field: LineField, itemId: number): string {
  if (field === 'product') return `invoice-product-${itemId}`;
  if (field === 'quantity') return `invoice-quantity-${itemId}`;
  if (field === 'price') return `invoice-price-${itemId}`;
  return `item-disc-value-${itemId}`;
}

/**
 * Publishes the fixed Create invoice bar's rendered height as --composer-bar-height
 * on the page, so the walkthrough card can ride above it. The bar is only fixed
 * below 768px (it is `display: contents` above that), so wider screens read 0.
 */
function useComposerBarHeight(): (element: HTMLElement | null) => void {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!bar) return undefined;
    const publish = () => {
      const fixed = window.getComputedStyle(bar).position === 'fixed';
      root.style.setProperty('--composer-bar-height', `${fixed ? bar.getBoundingClientRect().height : 0}px`);
    };
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    observer?.observe(bar);
    window.addEventListener('resize', publish);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty('--composer-bar-height');
    };
  }, [bar]);
  return setBar;
}

export default function InvoicesPage() {
  const composerBarRef = useComposerBarHeight();
  const { activeFY } = useFY();
  const queryClient = useQueryClient();
  const { companyRole, userRole } = useAuth();
  const mayEditProducts = canEditProducts(companyRole ?? userRole);
  /* "Allow decimals for this product" (#1243): the line being saved, the line whose save failed,
     and the line that was just changed (its product, for the hint under Qty). */
  const [allowingItemId, setAllowingItemId] = useState<number | null>(null);
  const [allowFailedItemId, setAllowFailedItemId] = useState<number | null>(null);
  const [decimalsHint, setDecimalsHint] = useState<{ itemId: number; productId: string; name: string } | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  /* First run (#1134): read once at mount, because ?new= is removed from the URL once applied. */
  const [urlPicksDocument] = useState(() => hasComposerDocumentParam(searchParams));
  const [openedAsQuote, setOpenedAsQuote] = useState(() => opensQuotationComposer(searchParams));
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousLocationKey = useRef(location.key);
  /* Copied and repeated bills (#1242) keep the Bill type row; other document params show the dropdown. */
  const [urlPicksType] = useState(() => urlPicksBillType(searchParams));
  const [billTypeChanged, setBillTypeChanged] = useState(false);
  const companyHasInvoice = useCompanyHasInvoice();
  const selectedLedgerId = useInvoiceComposerStore((state) => state.selectedLedgerId);
  const setSelectedLedgerId = useInvoiceComposerStore((state) => state.setSelectedLedgerId);
  const openLedgerCreateModal = useInvoiceComposerStore((state) => state.openLedgerCreateModal);
  const openProductCreateModal = useInvoiceComposerStore((state) => state.openProductCreateModal);
  const openProductCreateFromLine = useInvoiceComposerStore((state) => state.openProductCreateFromLine);
  const createdProduct = useInvoiceComposerStore((state) => state.createdProduct);
  const setCreatedProduct = useInvoiceComposerStore((state) => state.setCreatedProduct);
  const openStockUpdateModal = useInvoiceComposerStore((state) => state.openStockUpdateModal);
  const stockShortage = useInvoiceComposerStore((state) => state.stockShortage);
  const setStockShortage = useInvoiceComposerStore((state) => state.setStockShortage);
  const feedbackError = useInvoiceComposerStore((state) => state.feedbackError);
  const feedbackSuccess = useInvoiceComposerStore((state) => state.feedbackSuccess);
  const clearFeedbackError = useInvoiceComposerStore((state) => state.clearFeedbackError);
  const clearFeedbackSuccess = useInvoiceComposerStore((state) => state.clearFeedbackSuccess);
  /* Settings the user picks the same way on most invoices are restored here.
     Read in an initializer rather than an effect so a remembered choice is
     already applied on first paint instead of flipping in after it. */
  const [initialPrefs] = useState(readInvoiceComposerPrefs);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [companyAccounts, setCompanyAccounts] = useState<CompanyAccount[]>([]);
  /* ?new=quotation|proforma opens as that type from the first render, so no sales draft is read for it (#870). */
  const [voucherType, setVoucherType] = useState<ComposerVoucherType>(() => {
    const documentType = searchParams.get('new');
    return documentType === 'quotation' || documentType === 'proforma' ? documentType : 'sales';
  });
  const isQuote = isQuotationVoucher(voucherType);
  const isSaleLike = isSaleLikeVoucher(voucherType);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showZeroBillConfirm, setShowZeroBillConfirm] = useState(false);
  const zeroBillOkRef = useRef(false);
  const [taxInclusive, setTaxInclusive] = useState(initialPrefs.taxInclusive);
  const [applyRoundOff, setApplyRoundOff] = useState(initialPrefs.applyRoundOff);
  const [invoiceDiscountType, setInvoiceDiscountType] = useState<'percentage' | 'net'>(initialPrefs.invoiceDiscountType);
  const [invoiceDiscountValue, setInvoiceDiscountValue] = useState('');
  /* The bill discount comes off before GST on every new document (#1154). A document
     saved before then with a discount after GST keeps that way when edited, unless the
     user switches it (savedAfterGst is the note and its link). */
  const [discountMode, setDiscountMode] = useState<DiscountMode>('before_tax');
  const [savedAfterGst, setSavedAfterGst] = useState(false);
  /** A new invoice copied from a document that took its discount after GST: the source, its total,
      and its flat discount when that was above the subtotal and came down to it (cut). */
  const [copiedAfterGst, setCopiedAfterGst] = useState<CopiedAfterGst | null>(null);
  /** "+ Add discount" was tapped, or the document has a discount: the amount box shows. */
  const [billDiscountOpen, setBillDiscountOpen] = useState(false);
  const billDiscountInputRef = useRef<HTMLInputElement | null>(null);
  const focusBillDiscountRef = useRef(false);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  /* TCS (#769): section, rate and amount as picked. The rate and amount follow
     the suggestion and the computed value until they are typed over. */
  const [tcsForm, setTcsForm] = useState<TcsFormState>(EMPTY_TCS_FORM);
  /** The document being edited, duplicated or converted already carries TCS, so the block stays even if the company setting is off. */
  const [tcsHadSaved, setTcsHadSaved] = useState(false);
  const [tcsNotice, setTcsNotice] = useState('');
  /* Sales person (#1483), sales bills only, while the company has it on. Null: not
     chosen on this bill, so the box follows the customer, starting at the person of
     their last bill (#1815). An edit shows the bill's own, kept even when that person
     was removed. */
  const [salesPersonPick, setSalesPersonPick] = useState<string | null>(null);
  const [keptSalesPerson, setKeptSalesPerson] = useState<KeptSalesPerson>(null);
  const [referenceNotes, setReferenceNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [selectedPaymentAccountId, setSelectedPaymentAccountId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(toIsoDate(new Date()));
  const [placeOfSupplyChoice, setPlaceOfSupplyChoice] = useState<PlaceOfSupplyChoice | null>(null);
  // What the invoice being edited or duplicated was saved with.
  const [savedPlaceOfSupply, setSavedPlaceOfSupply] = useState<PlaceOfSupplyChoice | null>(null);
  /* The place of supply taken from the customer's last sales bill (#1463), for a
     customer with no GSTIN. It is set as placeOfSupplyChoice too; this copy says
     where it came from, so the hint shows until the user picks a state. */
  const [lastBillPlace, setLastBillPlace] = useState<PlaceOfSupplyChoice | null>(null);
  /* The same place as the lookup found it, which a hand pick leaves: a converted
     quotation's notice that its tax heads changed stays until the bill is saved,
     or until the place of supply is set back to the shop's own state. */
  const [lastBillFound, setLastBillFound] = useState<PlaceOfSupplyChoice | null>(null);
  const lastPlaceLookupsRef = useRef(lastPlaceOfSupplyLookups());
  const placeOfSupplyChoiceRef = useRef(placeOfSupplyChoice);
  useEffect(() => {
    placeOfSupplyChoiceRef.current = placeOfSupplyChoice;
  }, [placeOfSupplyChoice]);
  const [dueDateMode, setDueDateMode] = useState<DueDateMode>(initialPrefs.dueDateMode);
  const [dueDate, setDueDate] = useState('');
  const [dueDateDays, setDueDateDays] = useState(initialPrefs.dueDateDays);
  /* Repeat every month (#1225). A fact about one invoice, never a remembered pref:
     every new bill starts with it off. */
  const [repeatOn, setRepeatOn] = useState(false);
  /** null: the invoice date's day. A number: the day the user picked, which a date change leaves alone. */
  const [repeatDayPicked, setRepeatDayPicked] = useState<number | null>(null);
  const [repeatUntil, setRepeatUntil] = useState('');
  /** The due bill this one is made from (?repeat=<id>), shown in the notice and sent on save. */
  const [repeatSource, setRepeatSource] = useState<RepeatSource | null>(null);
  /** The bill the Duplicate button copied (?duplicate=<id>); analytics only, sent on save. */
  const [duplicatedFromId, setDuplicatedFromId] = useState<number | null>(null);
  /** Another tab or login made this month's bill first (a 409), or the link is stale. */
  const [repeatAlreadyMade, setRepeatAlreadyMade] = useState<string | null>(null);
  const [items, setItems] = useState<InvoiceFormItem[]>([createItem(1)]);
  const [nextItemId, setNextItemId] = useState(2);
  const [flashItemId, setFlashItemId] = useState<number | null>(null);
  /** What the page found for the name each line's item box was left with (#1297), by line id. */
  const [itemChecks, setItemChecks] = useState<Record<number, TypedItemCheck>>({});
  /** One server search per typed name, for a catalogue the page only partly loaded (#1297). */
  const itemLookupsRef = useRef(new Map<string, Promise<Product[] | null>>());
  const [pickerItemId, setPickerItemId] = useState<number | null>(null);
  /** Tracked lines a submit attempt found empty, so the block is stated where
   *  the fix is rather than in a toast at the top of the page. */
  const [serialBlockIds, setSerialBlockIds] = useState<number[]>([]);
  const [billTotalBlocked, setBillTotalBlocked] = useState(false);
  const [scanTargetItemId, setScanTargetItemId] = useState<number | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<number | null>(null);
  const [editingInvoiceNumber, setEditingInvoiceNumber] = useState<string | null>(null);
  /* What the invoice being edited was when it was saved: a bill of supply stays one, and
     an old tax invoice keeps its tax even after the company moved to the composition scheme. */
  const [editingSavedKind, setEditingSavedKind] = useState<Pick<Invoice, 'id' | 'voucher_type' | 'bill_of_supply'> | null>(null);
  /** Products the invoice being edited billed without serials (#1104). Read only while editing. */
  const [editUnserialedProductIds, setEditUnserialedProductIds] = useState<number[]>([]);
  /** The form follows the backend: on an edit, a product the invoice billed without serials takes none. */
  const unserialedOnEdit = editingInvoiceId ? editUnserialedProductIds : undefined;
  /* Quotation and proforma modes. The voucher select is locked in both of these:
     a saved document's type is fixed, and a conversion can only make a sale. */
  const [editingQuotation, setEditingQuotation] = useState<Quotation | null>(null);
  const [conversion, setConversion] = useState<QuotationConversionDraft | null>(null);
  const [alreadyConverted, setAlreadyConverted] = useState<{ message: string; invoiceNumber: string | null } | null>(null);
  /** The quotation changed after this conversion opened, and the save was refused. */
  const [conversionOutOfDate, setConversionOutOfDate] = useState(false);
  /* Converting a delivery challan is a second conversion, never open together with the first. */
  const [challanConversion, setChallanConversion] = useState<DeliveryChallanConversionDraft | null>(null);
  const [challanAlreadyInvoiced, setChallanAlreadyInvoiced] = useState<{ message: string; invoiceNumber: string | null } | null>(null);
  const [challanConversionOutOfDate, setChallanConversionOutOfDate] = useState(false);
  /** Number of the delivery challan the invoice being edited was made from. */
  const [editingFromChallan, setEditingFromChallan] = useState<string | null>(null);
  const [validUntil, setValidUntil] = useState(() => defaultValidUntil(toIsoDate(new Date())));
  /** Follows the document date until someone sets it by hand. */
  const validUntilEditedRef = useRef(false);
  const [previewQuotation, setPreviewQuotation] = useState<Quotation | null>(null);
  /* The shipping reset below runs after a prefill that changes the ledger, and
     would wipe what the prefill just set. This hands it what to restore. */
  const pendingShippingRef = useRef<{ id: number | null; label: string; address: string } | null>(null);
  /** "More options" (#1214): everything that is not needed to write an ordinary
   *  invoice lives behind this. It opens itself when a value inside it is
   *  actually in use — editing an invoice that uses one must not hide it. */
  const [showMoreOptions, setShowMoreOptions] = useState(initialPrefs.showMoreOptions);
  /** Which lines show "Discount or note" open (#1219). New lines follow the last
   *  tap, remembered as the showLineExtras pref; a line with a discount or a
   *  note shows them anyway. */
  const [lineDetails, setLineDetails] = useState<LineDetailsState>(() => initialLineDetails(initialPrefs.showLineExtras));
  /* Another tab switching company asks before this tab reloads, and says so when
     this bill would be lost (#1313). */
  const editingSavedBill = editingInvoiceId !== null;
  // A saved bill opened for editing always warns, even before anything is edited.
  const unsavedBill = editingSavedBill || billHasUnsavedWork(selectedLedgerId, items);
  useEffect(() => {
    reportUnsavedBill('invoice-composer', unsavedBill, editingSavedBill);
    return () => reportUnsavedBill('invoice-composer', false);
  }, [unsavedBill, editingSavedBill]);
  /** The customer whose place of supply "Change" was tapped: the full field shows for them. */
  const [placeOfSupplyChangeFor, setPlaceOfSupplyChangeFor] = useState<string | null>(null);
  /** A control that a tap just revealed, focused once it is on the page. */
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusTargetId) return;
    document.getElementById(focusTargetId)?.focus();
    setFocusTargetId(null);
  }, [focusTargetId]);
  /** The price-includes-GST "Change" tapped (counts taps): once More options has rendered, the
   *  setting is centred, flashed and focused with a ring (#1238). */
  const [taxInclusiveReveal, setTaxInclusiveReveal] = useState(0);
  useEffect(() => {
    if (taxInclusiveReveal === 0) return;
    const row = document.getElementById('invoice-tax-inclusive-row');
    const input = document.getElementById('invoice-tax-inclusive');
    if (row && input) revealComposerSetting(row, input, prefersReducedMotion());
  }, [taxInclusiveReveal]);
  // Shipping address state (sales invoices only)
  const [ledgerAddresses, setLedgerAddresses] = useState<LedgerAddress[]>([]);
  const [shippingSameAsBilling, setShippingSameAsBilling] = useState(true);
  const [selectedShippingAddressId, setSelectedShippingAddressId] = useState<number | null>(null);
  const [newShippingLabel, setNewShippingLabel] = useState('');
  const [newShippingAddress, setNewShippingAddress] = useState('');
  const showCancelled = false;
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /* The save buttons stay enabled; a click on one marks what is missing.
     The composer scrolls to its first problem itself: serials count too. */
  const fieldErrors = useFormFieldErrors({ revealFirst: false });
  const composerFormRef = useRef<HTMLFormElement>(null);
  const stockShortageRef = useRef<HTMLDivElement>(null);
  const stockShortageButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!stockShortage) return;
    const timer = window.setTimeout(() => {
      stockShortageRef.current?.scrollIntoView({
        block: 'center',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
      stockShortageButtonRef.current?.focus({
        preventScroll: true,
        focusVisible: true,
      } as FocusOptions);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [stockShortage]);
  const counterparty = counterpartyFor(voucherType);
  const [error, setError] = useState('');
  /* Adding stock from the "not enough stock" notice is the answer to that error,
     so it should not sit beside the confirmation. */
  useEffect(() => {
    if (feedbackSuccess) setError('');
  }, [feedbackSuccess]);
  const [success, setSuccess] = useState('');
  const invoicePage = 1;
  const [invoiceTotal, setInvoiceTotal] = useState(0);
  const invoiceSearch = '';
  const invoicePageSize = 20;
  const financialYearId = activeFY?.id;
  const { registerAction } = useShortcuts();

  /* A scanner fires codes faster than React repaints, and each one has to see
     the lines the one before it produced — otherwise the second handset of a
     burst opens a second line for a product that already has one. These refs
     are the synchronous copy the scan handlers read; every render re-syncs them
     so an edit made with the mouse is never lost. */
  const itemsRef = useRef(items);
  const nextItemIdRef = useRef(nextItemId);
  const scanTargetRef = useRef<number | null>(scanTargetItemId);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    itemsRef.current = items;
    nextItemIdRef.current = nextItemId;
  });

  const composerQuery = useQuery({
    queryKey: invoiceQueryKeys.composer(invoicePage, invoicePageSize, invoiceSearch, showCancelled, financialYearId),
    queryFn: () =>
      fetchInvoiceComposerData({
        page: invoicePage,
        pageSize: invoicePageSize,
        search: invoiceSearch,
        showCancelled,
        financialYearId,
      }),
  });

  async function loadInvoicePageData() {
    const res = await composerQuery.refetch();
    if (res.error) {
      throw res.error;
    }
  }

  async function refreshInvoicesAfterMutation() {
    await queryClient.invalidateQueries({
      queryKey: invoiceQueryKeys.all,
      refetchType: 'none',
    });
    /* With the customers, the list their sales persons are picked from: one added on
       another device would otherwise show as None, and saving would clear them (#1815). */
    void queryClient.invalidateQueries({ queryKey: salesPersonQueryKeys.list(false) });
    await loadInvoicePageData();
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get<CompanyAccount[]>('/company-accounts/');
        if (cancelled) return;
        setCompanyAccounts(res.data);
        // Start on the company's Cash account rather than Unallocated.
        setSelectedPaymentAccountId((current) => current || String(defaultPaymentAccountId(res.data) ?? ''));
      } catch {
        // Keep payment voucher flow usable even when accounts fail to load.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* A real handler, registered where the box lives. create_invoice is declared
     in shortcutDefaults with no handler anywhere, so that combo does nothing today. */
  useEffect(() => registerAction('focus_scan', () => scanInputRef.current?.focus()), [registerAction]);
  /* Ctrl+S (⌘S on a Mac) saves like the Create invoice button (#1219). The
     shortcut listener has already stopped the browser's "Save page". Not while
     a sheet is open over the composer, and not while a save is running. */
  useEffect(() => registerAction('save_invoice', () => {
    if (document.querySelector('[aria-modal="true"]')) return;
    const button = composerFormRef.current?.querySelector<HTMLButtonElement>('.composer-submit > .button');
    if (button && !button.disabled) button.click();
  }), [registerAction]);

  useEffect(() => () => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
  }, []);

  // A fresh composer starts with nobody chosen, even if the last session left a ledger in the
  // store. Opening a saved invoice or quotation sets its own ledger once it loads.
  useEffect(() => {
    const opensSavedDocument = ['edit', 'duplicate', 'repeat', 'edit_quotation', 'from_quotation', 'from_challan'].some((key) => searchParams.has(key));
    if (!opensSavedDocument) setSelectedLedgerId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);

  useEffect(() => {
    if (!composerQuery.data) {
      return;
    }

    const loadedProducts = composerQuery.data.products;
    /* A product a line still uses must not drop out of the list, or the totals leave the line out (#1585). */
    setProducts((current) => keepProductsInUse(loadedProducts, current, itemsRef.current));
    const loadedLedgers = composerQuery.data.ledgers;
    /* A customer picked from the server lookup while this loaded must not drop out of the list (#1350). */
    setLedgers((current) => keepPickedLedger(loadedLedgers, current, useInvoiceComposerStore.getState().selectedLedgerId));
    setInvoiceTotal(composerQuery.data.invoiceTotal);
    setCompany(composerQuery.data.company);
    // No customer or product is chosen for the user: a pre-picked first ledger could be invoiced unnoticed.
  }, [composerQuery.data]);

  // The dashboard's first customer step uses this sheet too. Consume the
  // request so a refresh or a later visit does not reopen it after saving.
  useEffect(() => {
    if (searchParams.get('add') !== 'customer') return;
    openLedgerCreateModal();
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams, openLedgerCreateModal]);

  // The dashboard's "Add a product" step: the product goes on Line 1, like the one made from Line 1's button.
  useEffect(() => {
    if (searchParams.get('add') !== 'product') return;
    if (!composerQuery.data) return;
    const firstLine = itemsRef.current[0];
    if (firstLine) openProductCreateFromLine('', firstLine.id);
    else openProductCreateModal();
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams, composerQuery.data, openProductCreateFromLine, openProductCreateModal]);

  // Fetch ledger addresses when ledger selection changes (for shipping address UI)
  useEffect(() => {
    if (!selectedLedgerId) {
      setLedgerAddresses([]);
      return;
    }
    let cancelled = false;
    fetchLedgerAddresses(Number(selectedLedgerId))
      .then((addrs) => { if (!cancelled) setLedgerAddresses(addrs); })
      .catch(() => { if (!cancelled) setLedgerAddresses([]); });
    return () => { cancelled = true; };
  }, [selectedLedgerId]);

  /* A quotation opened to edit or convert names its customer by id. When the customer is past the
     first page of ledgers the composer loads, fetch that one and add it to the list, so the box,
     the place of supply and the tax work as for a customer picked by search (#1486). */
  const openedQuotation = editingQuotation !== null || conversion !== null;
  const missingLedgerId = openedQuotation
    ? savedLedgerToFetch(Boolean(composerQuery.data), [...(composerQuery.data?.ledgers ?? []), ...ledgers], selectedLedgerId)
    : null;
  useSavedLedgerFetch(missingLedgerId, fetchLedgerById, (ledger) => setLedgers((current) => withLedger(current, ledger)));

  /* A saved bill opened to edit, copy or repeat, or a quotation or challan converted, names each
     line's item by id. An item past the first 500 products is fetched and added to the list, so
     the line counts in the total and shows its name, unit and rate (#1585). */
  const missingLineProductIds = lineProductsToFetch(Boolean(composerQuery.data), [...(composerQuery.data?.products ?? []), ...products], items);
  useLineProductFetch(missingLineProductIds, fetchProductById, (fetched) => adoptProducts(fetched));

  // Reset shipping selection when ledger changes
  useEffect(() => {
    const pending = pendingShippingRef.current;
    pendingShippingRef.current = null;
    setShippingSameAsBilling(pending === null);
    setSelectedShippingAddressId(pending?.id ?? null);
    setNewShippingLabel(pending?.label ?? '');
    setNewShippingAddress(pending?.address ?? '');
  }, [selectedLedgerId]);

  // Handle ?edit=<id> query param — triggered from invoice feed or any other page
  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId || editingInvoiceId) return;
    fetchInvoiceById(Number(editId))
      .then(startEditingInvoice)
      .catch(() => setError('Unable to load invoice for editing.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?duplicate=<id> query param — pre-fill create form from existing invoice
  useEffect(() => {
    const duplicateId = searchParams.get('duplicate');
    if (!duplicateId || editingInvoiceId) return;
    fetchInvoiceById(Number(duplicateId))
      .then((invoice) => { if (startDuplicatingInvoice(invoice)) setDuplicatedFromId(invoice.id); })
      .catch(() => setError('Unable to load invoice for duplication.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?repeat=<id> (#1225) — "Create bill" on a bill due to repeat: a copy dated today
  useEffect(() => {
    const repeatId = searchParams.get('repeat');
    if (!repeatId || editingInvoiceId) return;
    fetchInvoiceById(Number(repeatId))
      .then((invoice) => {
        startRepeatingInvoice(invoice);
        scrollComposerToTop();
      })
      .catch(() => setError('Unable to load this bill to repeat.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?new=quotation|proforma — start a fresh document of that type
  useEffect(() => {
    const documentType = searchParams.get('new');
    if (documentType !== 'quotation' && documentType !== 'proforma') return;
    setOpenedAsQuote(true);
    changeVoucherType(documentType);
    setSearchParams((prev) => { prev.delete('new'); return prev; }, { replace: true, state: { keepQuoteEntry: true } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?edit_quotation=<id>
  useEffect(() => {
    const quotationId = searchParams.get('edit_quotation');
    if (!quotationId || editingQuotation) return;
    fetchQuotationById(Number(quotationId))
      .then(startEditingQuotation)
      .catch((err) => setError(getApiErrorMessage(err, 'Unable to load this document for editing.')));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?from_quotation=<id> — convert it through this same composer
  useEffect(() => {
    const quotationId = searchParams.get('from_quotation');
    if (!quotationId || conversion) return;
    fetchConversionDraft(Number(quotationId))
      .then(startConverting)
      .catch((err) => {
        setError(getApiErrorMessage(err, 'Unable to load this document for conversion.'));
        setSearchParams((prev) => { prev.delete('from_quotation'); return prev; }, { replace: true });
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?from_challan=<id> — convert a delivery challan through this same composer
  useEffect(() => {
    const challanId = searchParams.get('from_challan');
    if (!challanId || challanConversion) return;
    fetchChallanConversionDraft(Number(challanId))
      .then(startConvertingChallan)
      .catch((err) => {
        /* A stale link or bookmark to a challan that has since been invoiced: say where the
           invoice is, as a save that lost the race does, rather than leave a blank form. */
        const alreadyInvoiced = readChallanAlreadyInvoiced(err);
        if (alreadyInvoiced) {
          setChallanAlreadyInvoiced(alreadyInvoiced);
        } else {
          setError(getApiErrorMessage(err, 'Unable to load this delivery challan for conversion.'));
        }
        setSearchParams((prev) => { prev.delete('from_challan'); return prev; }, { replace: true });
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  /* A failed background refetch keeps the data it had and shows nothing (#1733). */
  useEffect(() => {
    if (!showsComposerLoadError(composerQuery.error, composerQuery.data !== undefined)) {
      return;
    }
    setError(getApiErrorMessage(composerQuery.error, 'Unable to load invoice data'));
  // Only a new error raises the toast; data arriving later must not re-raise an old one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerQuery.error]);

  const activeCurrencyCode = company?.currency_code || 'INR';
  const selectedLedger = ledgers.find((entry) => entry.id === Number(selectedLedgerId));
  const placeOfSupply = resolvePlaceOfSupply(placeOfSupplyChoice, selectedLedgerId, company?.gst, selectedLedger?.gst);
  const placeOfSupplyWarning = stalePlaceOfSupplyWarning(
    savedPlaceOfSupply?.ledgerId === selectedLedgerId ? savedPlaceOfSupply.code : null,
    placeOfSupply,
    selectedLedger?.gst,
    composerDocumentName(voucherType),
  );
  const lastPlaceLookupWanted = looksUpLastPlaceOfSupply({
    voucherType,
    editing: editingInvoiceId !== null || editingQuotation !== null,
    companyGst: company?.gst,
    ledgerId: selectedLedgerId,
    ledgerGst: selectedLedger ? (selectedLedger.gst ?? null) : undefined,
    choice: placeOfSupplyChoice,
  });
  /* A customer with no GSTIN starts at the place of supply of their last sales
     bill (#1463). A change of customer, or anything that sets the place of
     supply first, cancels a lookup still running; a failed one changes nothing. */
  useEffect(() => {
    const lookups = lastPlaceLookupsRef.current;
    if (!lastPlaceLookupWanted) return undefined;
    void lookups.run({
      ledgerId: selectedLedgerId,
      companyGst: company?.gst,
      fetchBills: fetchLastSalesBill,
      currentChoice: () => placeOfSupplyChoiceRef.current,
      apply: (choice) => {
        /* Against the state as queued, not the ref: an edit, duplicate or challan
           loader may have set a place of supply that no effect has copied yet. */
        setPlaceOfSupplyChoice((cur) => (cur && cur.ledgerId === choice.ledgerId ? cur : choice));
        setLastBillPlace(choice);
        setLastBillFound(choice);
      },
    });
    return () => lookups.cancel();
  }, [lastPlaceLookupWanted, selectedLedgerId, company?.gst]);
  /* A quotation or proforma quotes the tax its bill will charge, so it takes the
     place of supply as a sales bill does (#1583). */
  const composerInterstateSupply = takesPlaceOfSupply(voucherType) && placeOfSupply
    ? isInterstatePlaceOfSupply(placeOfSupply, company?.gst)
    : isInterstateSupply(company?.gst, selectedLedger?.gst);

  /* Composition scheme: a bill of supply (and its quotation) charges no GST, whatever
     the product's rate. Every total, line amount and hint below reads the rate here. */
  const savedKind = editingSavedKind && editingSavedKind.id === editingInvoiceId ? editingSavedKind : null;
  const chargesGst = billCarriesTax({ voucherType, isQuote, company, existing: savedKind });
  const isBillOfSupply = !chargesGst && voucherType === 'sales' && !isQuote;
  const interstateBillWarning = interstateBillOfSupplyWarning({
    isBillOfSupply,
    interstate: composerInterstateSupply,
    placeOfSupply,
    companyGst: company?.gst,
    customer: selectedLedger,
  });
  const lineGstRateFor = (line: Parameters<typeof billedLineGstRate>[0], product: Parameters<typeof billedLineGstRate>[1]) =>
    chargesGst ? billedLineGstRate(line, product) : 0;

  const firstItem = items[0];
  const firstProduct = products.find((p) => p.id === Number(firstItem?.productId));
  const firstLineGstExample = priceIncludesGstExample({
    unitPrice: firstItem?.unit_price ? Number(firstItem.unit_price) : (firstProduct?.price || 0),
    gstRate: firstItem ? lineGstRateFor(firstItem, firstProduct) : 0,
    taxInclusive,
    interstateSupply: composerInterstateSupply,
    format: (value) => formatCurrency(value, activeCurrencyCode),
  });

  const totalLines = items.flatMap((item): InvoiceTotalLine[] => {
    const product = products.find((entry) => entry.id === Number(item.productId));
    if (!product) return [];
    // A quote names no physical units yet; an invoice uses its selected serials.
    const quantity = lineNeedsSerials(item, product, { isQuote, unserialed: unserialedOnEdit }) ? item.serials.length : Number(item.quantity);
    return [{
      quantity,
      unitPrice: item.unit_price ? Number(item.unit_price) : product.price || 0,
      /* An old line of a bill being edited keeps its billed rate (#1390). */
      gstRate: lineGstRateFor(item, product),
      discountType: item.discount_type,
      // A discount that can't be saved is left out, so no line is capped at 0 or goes negative (#1277).
      discountValue: lineFieldProblem(item, 'discount') ? undefined : Number(item.discount_value),
    }];
  });
  const tcsVisible = (voucherType === 'sales' || isQuote) && Boolean(company?.enable_tcs || tcsHadSaved);
  const salesPersonsOn = Boolean(company?.enable_sales_persons);
  const salesPersonShown = salesPersonsOn && voucherType === 'sales';
  const salesPersonsQuery = useQuery({
    queryKey: salesPersonQueryKeys.list(false),
    queryFn: () => fetchSalesPersons(false),
    enabled: salesPersonsOn,
  });
  const salesPerson = composerSalesPerson({
    picked: salesPersonPick,
    customer: selectedLedger,
    active: salesPersonsQuery.data,
    kept: keptSalesPerson,
    editing: editingInvoiceId !== null,
  });
  const { data: tcsSections } = useQuery({
    queryKey: ['tcs-sections', invoiceDate],
    queryFn: () => fetchTcsSections(invoiceDate),
    enabled: tcsVisible && Boolean(invoiceDate),
    staleTime: 5 * 60 * 1000,
  });
  const tcsSection = tcsVisible ? findTcsSection(tcsForm, tcsSections) : null;
  const tcsInput = tcsSection ? tcsTotalsInput(tcsForm, tcsSection, selectedLedger) : null;
  // A new buyer is suggested their own rate again (PAN or none) unless the rate was typed by hand.
  const previousBuyerRef = useRef(selectedLedger);
  useEffect(() => {
    const previous = previousBuyerRef.current;
    previousBuyerRef.current = selectedLedger;
    if (previous?.id === selectedLedger?.id) return;
    setTcsForm((current) => tcsFormOnBuyerChange(current, tcsSection, previous, selectedLedger));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLedger?.id]);
  const totalsOptions = { taxInclusive, applyRoundOff, interstateSupply: composerInterstateSupply, tcs: tcsInput };
  const typedBillDiscount = { type: invoiceDiscountType, value: Number(invoiceDiscountValue) };
  const totalsAsTyped = computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode, invoiceDiscount: typedBillDiscount });
  /* Before GST the discount comes off the subtotal, so a flat amount can't be more than it.
     A document kept after GST is capped at its total, as it always was. */
  const billSubtotal = totalsAsTyped.subtotal ?? totalsAsTyped.taxableAmount;
  const hasTotalsBlock = voucherType !== 'payment' && voucherType !== 'receipt';
  const billProblem = hasTotalsBlock
    ? billDiscountProblem(invoiceDiscountValue, invoiceDiscountType, discountMode === 'before_tax' ? billSubtotal : Number.POSITIVE_INFINITY)
    : null;
  const billSubtotalText = formatCurrency(billSubtotal, activeCurrencyCode);
  const moneyLimitText = formatMoneyLimit(activeCurrencyCode);
  // While the value can't be used, every row is worked out without it, so none goes negative.
  const totals = billProblem
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode })
    : totalsAsTyped;
  const {
    tcsAmount: tcsPreviewAmount,
    roundOffAmount: roundOffPreviewAmount, total: projectedTotalAmount,
  } = totals;
  const billDiscountShown = discountMode === 'before_tax' ? (totals.billDiscountAmount ?? 0) : totals.invoiceDiscountAmount;
  /* For the notes: this bill both ways, as it now stands. */
  const showsWayNote = savedAfterGst || (copiedAfterGst !== null && discountMode === 'before_tax');
  const afterGstTotal = showsWayNote
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode: 'after_tax', invoiceDiscount: typedBillDiscount }).total
    : 0;
  const beforeGstTotal = showsWayNote
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode: 'before_tax', invoiceDiscount: typedBillDiscount }).total
    : 0;

  /* A section chosen for one date may not be in force on another. */
  useEffect(() => {
    if (!tcsSections) return;
    const result = reconcileTcsSection(tcsForm, tcsSections);
    if (result.cleared) {
      setTcsForm(result.form);
      setTcsNotice('That TCS section is not in force on this date, so it was cleared. Choose another if TCS applies.');
    }
  }, [tcsSections, tcsForm]);

  const resolvedDueDate = resolveDueDate({
    mode: dueDateMode,
    invoiceDate,
    exactDate: dueDate,
    daysFromInvoice: dueDateDays,
  });

  /* Which advanced settings this invoice actually uses. It names them on the
     closed row, so the disclosure is worth reading before opening it. */
  const advancedInUse = [
    !isQuote && dueDateMode !== 'none' ? 'due date' : '',
    supplierInvoiceNumber.trim() || referenceNotes.trim() ? 'reference' : '',
    isSaleLike && !shippingSameAsBilling ? 'shipping address' : '',
    applyRoundOff ? 'round off' : '',
  ].filter(Boolean);
  /* Repeat every month (#1225): sales bills only, new or edited. A conversion saves
     through its own endpoint, so it has none. A serial-tracked line rules it out. */
  const repeatApplies = repeatControlShown(voucherType, conversion !== null || challanConversion !== null);
  const repeatSerialLines = items.some((item) => Boolean(findProduct(Number(item.productId))?.track_serials));
  const repeatDay = repeatDayPicked ?? defaultRepeatDay(invoiceDate);
  const repeatActive = repeatApplies && repeatOn && !repeatSerialLines;
  const repeatUntilMin = repeatSource ? repeatSource.dueDate : invoiceDate;
  const repeatUntilError = repeatActive ? repeatUntilProblem(repeatUntil, repeatUntilMin) : null;
  useEffect(() => {
    // Ticked first, then a serial-tracked line was added: it unticks, and the hint says why.
    if (repeatSerialLines && repeatOn) setRepeatOn(false);
  }, [repeatSerialLines, repeatOn]);
  const moreOptionsHint = moreOptionsRepeatPrefix(repeatActive ? repeatDay : null)
    + moreOptionsSummary({ voucherType, inUse: advancedInUse, chargesGst });
  const { data: dueToRepeat } = useQuery({
    queryKey: invoiceQueryKeys.dueToRepeat,
    queryFn: fetchBillsDueToRepeat,
    enabled: !isQuote,
  });
  const dueToRepeatCount = dueToRepeat?.items.length ?? 0;

  /* Never hide a setting that is in use: an invoice opened for editing can
     carry any of these, and a closed disclosure would put them out of sight
     while they still affect the total. */
  const advancedCount = advancedInUse.length;
  useEffect(() => {
    if (advancedCount > 0) setShowMoreOptions(true);
  }, [advancedCount]);

  useEffect(() => {
    if (!billDiscountOpen || !focusBillDiscountRef.current) return;
    focusBillDiscountRef.current = false;
    billDiscountInputRef.current?.focus();
  }, [billDiscountOpen]);

  /** Opens "More options" and remembers it, as ticking "Advanced options" did. */
  function setMoreOptionsOpen(open: boolean) {
    setShowMoreOptions(open);
    updateInvoiceComposerPrefs({ showMoreOptions: open });
  }

  function openMoreOptions() {
    setMoreOptionsOpen(true);
  }

  /** A line being edited keeps its discount and note open, even when a value is cleared mid-typing. */
  function keepLineDetailsOpen(itemId: number) {
    setLineDetails((current) => keptLineDetailsOpen(current, itemId));
  }

  /** "+ / − Discount or note" tapped: that line opens or closes, and new lines
   *  follow, today and next time (the showLineExtras pref, saved from the tap only). */
  function setLineDetailsOpen(itemId: number, open: boolean) {
    setLineDetails((current) => toggleLineDetails(current, itemsRef.current.map((item) => item.id), itemId, open));
    updateInvoiceComposerPrefs({ showLineExtras: open });
    if (open) setFocusTargetId(`item-disc-value-${itemId}`);
  }

  function addItem() {
    const id = nextItemIdRef.current;
    nextItemIdRef.current = id + 1;
    setItems((current) => [...current, createItem(id)]);
    setNextItemId(id + 1);
    return id;
  }

  /* Enter in a line moves along it instead of submitting the bill (#1219): Qty
     to Price, Price (or an open discount) to the next line's item box, and on
     the last line it adds a line first. Inputs that handle Enter themselves
     (the item box, the serial box) have already called preventDefault. */
  function handleLineKeyDown(event: React.KeyboardEvent<HTMLDivElement>, index: number) {
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (target.tagName !== 'INPUT') return;
    event.preventDefault();
    const action = lineEnterAction(lineEnterField(target.id), index, itemsRef.current.length);
    if (action.kind === 'add-line') {
      setFocusTargetId(`invoice-product-${addItem()}`);
    } else if (action.kind === 'focus') {
      const line = itemsRef.current[action.index];
      if (line) setFocusTargetId(`invoice-${action.field}-${line.id}`);
    }
  }

  function removeItem(id: number) {
    setItems((current) => (current.length === 1 ? current : current.filter((item) => item.id !== id)));
  }

  /** "Use 18%" (#1390): the line is priced at its item's rate today. Focus stays on the line, in its Qty. */
  function applyCurrentRate(itemId: number) {
    setItems((current) => current.map((item) => (item.id === itemId ? lineAtCurrentRate(item) : item)));
    document.getElementById(`invoice-quantity-${itemId}`)?.focus();
  }

  function updateItem(id: number, key: 'productId' | 'quantity' | 'unit_price' | 'description' | 'discount_type' | 'discount_value', value: string) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, [key]: value, autoFilled: false } : item)));
  }

  // ---------------------------------------------------------------------------
  // A name typed into a line's item box and not picked (#1297)
  // ---------------------------------------------------------------------------

  function forgetItemCheck(itemId: number) {
    setItemChecks((current) => {
      if (!(itemId in current)) return current;
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  }

  /* Typing changes the name, so what was said about the old one goes until the box is left again. */
  function setTypedName(itemId: number, text: string) {
    setItems((current) => current.map((item) => (item.id === itemId ? { ...item, typedName: text, autoFilled: false } : item)));
    forgetItemCheck(itemId);
  }

  /**
   * The name in the box was typed over the picked item (#1374): the line has no
   * item any more and works like a name that was never picked. A price still
   * equal to the old item's catalogue price goes, so the new name is never
   * billed at it; a price the person typed stays. Serials belonged to the old
   * item: they wait in `droppedPick` until it comes back, and the line still
   * counts as started, so a save can't drop it. `previous` is null for a
   * saved line's item that isn't in the loaded products.
   */
  function unpickLine(itemId: number, previous: Product | null) {
    setItems((current) => current.map((item) => (item.id === itemId
      ? { ...lineUnpicked(item, previous?.price), autoFilled: false }
      : item)));
    forgetItemCheck(itemId);
  }

  /**
   * Puts a product on a line. Picked from the list, the line takes its catalogue
   * price. Picked by the page (an exact name, `byPage`), a price already typed
   * on the line stays (#1297).
   */
  function pickLineProduct(itemId: number, product: Product, byPage = false) {
    /* The item box also offers the server's search results, so the pick may be missing
       from the composer's products: an item added in the Catalogue while the composer's
       data was still cached, or one past the first 500. Without it the totals leave the
       line out: ₹0.00 and a "Save a bill of ₹0.00?" question for a ₹500 line. */
    adoptProduct(product);
    setItems((current) => current.map((item) => (item.id === itemId
      /* Another item is priced at its own rate today; the same item keeps the billed rate (#1390). */
      ? linePickedWith(item, product, byPage)
      : item)));
    forgetItemCheck(itemId);
  }

  /** The composer loads one page of 500 products, so a longer catalogue may hold a name it does not have. */
  const productsMayBePartial = products.length >= 500;

  /** Null when the search failed: then the line says nothing rather than guess "isn't saved". */
  function lookUpItemName(name: string): Promise<Product[] | null> {
    const key = name.trim().toLowerCase();
    let lookup = itemLookupsRef.current.get(key);
    if (!lookup) {
      lookup = api.get<{ items: Product[] }>('/products/', { params: { page: 1, page_size: 30, search: name.trim() } })
        .then((res) => res.data.items)
        /* A failed search is not "none": it is asked again next time. */
        .catch(() => { itemLookupsRef.current.delete(key); return null; });
      itemLookupsRef.current.set(key, lookup);
    }
    return lookup;
  }

  /**
   * The box was left holding a name, or Create invoice was pressed with one:
   * an exact match is picked; otherwise the line says the name isn't saved, or
   * that several items match. With a partly loaded catalogue and no match, the
   * server is asked once first, and nothing shows until it answers.
   */
  async function checkTypedName(itemId: number, text: string, afterPress = false) {
    const name = text.trim();
    if (!name) return;
    const stillTyped = () => itemsRef.current.some((item) => item.id === itemId && !item.productId && (item.typedName ?? '').trim() === name);
    /* The box was left by a press: it has ended by now, and the line may have changed since. */
    if (afterPress && !stillTyped()) return;
    let match = matchTypedItem(name, products);
    if (match.kind === 'none' && productsMayBePartial) {
      setItemChecks((current) => ({ ...current, [itemId]: { name, result: 'pending' } }));
      const found = await lookUpItemName(name);
      if (!stillTyped()) return;
      if (found === null) { forgetItemCheck(itemId); return; }
      match = matchTypedItem(name, [...found, ...products]);
      /* The answer came while a finger was down: show it once the press ends. */
      if (pressInProgress()) {
        const answered = match;
        runAfterPress(itemId, () => { if (stillTyped()) applyTypedMatch(itemId, name, answered); });
        return;
      }
    }
    applyTypedMatch(itemId, name, match);
  }

  function applyTypedMatch(itemId: number, name: string, match: TypedItemMatch<Product>) {
    if (match.kind === 'exact') {
      adoptProduct(match.product);
      pickLineProduct(itemId, match.product, true);
    } else if (match.kind === 'several') {
      setItemChecks((current) => ({ ...current, [itemId]: { name, result: 'several', count: match.count } }));
    } else if (match.kind === 'none') {
      setItemChecks((current) => ({ ...current, [itemId]: { name, result: 'unsaved' } }));
    }
  }

  // ---------------------------------------------------------------------------
  // A name typed into the Customer box and not picked (#1252)
  // ---------------------------------------------------------------------------

  /** The text in the Customer box while no customer is picked, and what the server said about it. */
  const [customerText, setCustomerText] = useState('');
  const customerTextRef = useRef('');
  /** Set while the box drops its pick because the text was typed over (#1393): the id change must not wipe that text. */
  const customerUnpickRef = useRef(false);
  const [ledgerLookup, setLedgerLookup] = useState<LedgerLookup<Ledger>>();
  const ledgerLookupsRef = useRef(new Map<string, Promise<Ledger[] | null>>());
  const [customerFocus, setCustomerFocus] = useState({ id: 0, open: false });

  /** The composer loads one page of 500 ledgers, so a longer list may hold a name it does not have. Until it has loaded, the list is empty, so a saved name must go to the server too. */
  const ledgersPartial = ledgersMayBePartial(Boolean(composerQuery.data), ledgers.length);

  /* A customer set from outside the box (the add sheet, a saved document) leaves no typed text behind. A pick dropped by typing over it keeps the text that was typed (#1393). */
  useEffect(() => {
    if (customerUnpickRef.current) { customerUnpickRef.current = false; return; }
    customerTextRef.current = '';
    setCustomerText('');
  }, [selectedLedgerId]);

  /**
   * The text in the box was typed over the picked customer (#1393): nobody is
   * picked any more, and the text is a typed name like any other (#1252). The
   * GSTIN line, the ship-to choices and the place of supply line go with the
   * pick. The box calls changeCustomerText with the text right after this.
   */
  function unpickCustomer() {
    if (!useInvoiceComposerStore.getState().selectedLedgerId) return;
    customerUnpickRef.current = true;
    setSelectedLedgerId('');
  }

  function changeCustomerText(text: string) {
    customerTextRef.current = text;
    setCustomerText(text);
    /* The message was about the old text. */
    fieldErrors.dismiss('invoice-ledger');
  }

  /** Null when the search failed: then the box says it could not check the name, and offers no add button (#1252). */
  function lookUpLedgerName(name: string): Promise<Ledger[] | null> {
    const key = name.trim().toLowerCase();
    let lookup = ledgerLookupsRef.current.get(key);
    if (!lookup) {
      lookup = api.get<{ items: Ledger[] }>('/ledgers/', { params: { page: 1, page_size: 30, search: name.trim() } })
        .then((res) => res.data.items)
        .catch(() => { ledgerLookupsRef.current.delete(key); return null; });
      ledgerLookupsRef.current.set(key, lookup);
    }
    return lookup;
  }

  function pickCustomer(ledger: Ledger) {
    setLedgers((current) => withLedger(current, ledger));
    customerTextRef.current = '';
    setCustomerText('');
    setSelectedLedgerId(String(ledger.id));
  }

  /**
   * The box was left holding a name, or Create invoice was pressed with one: an
   * exact name is picked. With a partly loaded list and no match, the server is
   * asked once first, and nothing is said about the name until it answers.
   */
  async function checkTypedCustomer(text: string, afterPress = false) {
    const name = text.trim();
    if (!name || useInvoiceComposerStore.getState().selectedLedgerId) return;
    const stillTyped = () => customerTextRef.current.trim() === name && !useInvoiceComposerStore.getState().selectedLedgerId;
    /* The box was left by a press: it has ended by now, and the text may have changed since (#1373). */
    if (afterPress && !stillTyped()) return;
    let match = matchTypedLedger(name, ledgers);
    if (needsServerLookup(match, ledgersPartial)) {
      setLedgerLookup({ name, found: null });
      const found = await lookUpLedgerName(name);
      if (!stillTyped()) return;
      /* The answer came while a finger was down: show it once the press ends, as the item lines do (#1373). */
      if (pressInProgress()) {
        runAfterPress('customer', () => { if (stillTyped()) applyLedgerAnswer(name, found); });
        return;
      }
      applyLedgerAnswer(name, found);
      return;
    }
    if (match.kind === 'exact') pickCustomer(match.ledger);
  }

  function applyLedgerAnswer(name: string, found: Ledger[] | null) {
    if (found === null) { setLedgerLookup({ name, found: null, failed: true }); return; }
    setLedgerLookup({ name, found });
    const match = matchTypedLedger(name, [...found, ...ledgers]);
    if (match.kind === 'exact') pickCustomer(match.ledger);
  }

  const customerIssue = customerProblem(selectedLedgerId, customerText, ledgers, ledgerLookup, ledgersPartial);

  function lineItemProblem(item: InvoiceFormItem) {
    return itemProblem(item.productId, item.typedName, itemChecks[item.id]);
  }

  // ---------------------------------------------------------------------------
  // Scanning
  // ---------------------------------------------------------------------------

  function findProduct(productId: number) {
    return products.find((product) => product.id === productId);
  }

  function isTrackedLine(item: InvoiceFormItem) {
    return lineNeedsSerials(item, findProduct(Number(item.productId)), { isQuote, unserialed: unserialedOnEdit });
  }

  function lineQuantity(item: InvoiceFormItem) {
    return isTrackedLine(item) ? item.serials.length : Number(item.quantity);
  }

  /** What the whole-number message says about a line's product. Undefined until a product is chosen. */
  function problemProduct(item: InvoiceFormItem): ProblemProduct | undefined {
    const product = findProduct(Number(item.productId));
    if (!product) return undefined;
    return { name: product.name, unit: product.unit || 'Pieces', trackSerials: Boolean(product.track_serials), canEdit: mayEditProducts };
  }

  /** Saves the product with decimals allowed and keeps the rest as it was (#1243). */
  async function allowDecimalsFor(item: InvoiceFormItem) {
    const product = findProduct(Number(item.productId));
    if (!product || allowingItemId !== null) return;
    setAllowingItemId(item.id);
    setAllowFailedItemId(null);
    try {
      const res = await api.put<Product>(`/products/${product.id}`, allowDecimalsPayload(product));
      const saved: Product = { ...product, ...res.data, allow_decimal: true };
      setProducts((current) => current.map((entry) => (entry.id === saved.id ? saved : entry)));
      setDecimalsHint({ itemId: item.id, productId: item.productId, name: saved.name });
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    } catch {
      setAllowFailedItemId(item.id);
    } finally {
      setAllowingItemId(null);
    }
  }

  /** What is wrong with one field of a line, read from the form state. */
  function lineFieldProblem(item: InvoiceFormItem, field: LineField): ComposerProblemKind | null {
    const product = findProduct(Number(item.productId));
    if (field === 'product') return lineItemProblem(item)?.kind ?? null;
    if (field === 'quantity') {
      if (isTrackedLine(item)) return null;
      return quantityProblem(item.quantity, Boolean(product?.allow_decimal)) ?? lineAmountMaxProblem(item);
    }
    if (field === 'price') return priceProblem(item.unit_price, product ? Number(product.price) : null);
    return discountProblem(item.discount_value, item.discount_type, lineAmountBeforeGst(item));
  }

  /**
   * True when a line's total (including GST) or unit price alone reaches the
   * server's ₹10 crore storage limit (#1518). Only checked once the line has a
   * product and no other quantity or price problem.
   */
  function lineAmountMaxProblem(item: InvoiceFormItem): 'line-amount-max' | null {
    const product = findProduct(Number(item.productId));
    if (!product) return null;
    if (isTrackedLine(item) ? item.serials.length === 0 : quantityProblem(item.quantity, Boolean(product.allow_decimal))) return null;
    if (priceProblem(item.unit_price, Number(product.price))) return null;
    const unitPrice = item.unit_price ? Number(item.unit_price) : (product.price || 0);
    const { lineTotal } = computeLineTotal({
      unitPrice,
      quantity: lineQuantity(item),
      gstRate: lineGstRateFor(item, product),
      taxInclusive,
      discountType: item.discount_type,
      discountValue: discountProblem(item.discount_value, item.discount_type, lineAmountBeforeGst(item)) ? undefined : Number(item.discount_value),
      interstateSupply: composerInterstateSupply,
    });
    return lineAmountProblem(lineTotal, unitPrice);
  }

  /**
   * What a line comes to before GST and before its own discount: the number the
   * server compares a flat discount with (#1277). Null while it can't be worked
   * out, so a missing product, quantity or price is reported on its own.
   */
  function lineAmountBeforeGst(item: InvoiceFormItem): number | null {
    const product = findProduct(Number(item.productId));
    if (!product) return null;
    if (isTrackedLine(item) ? item.serials.length === 0 : quantityProblem(item.quantity, Boolean(product.allow_decimal))) return null;
    if (priceProblem(item.unit_price, Number(product.price))) return null;
    return computeLineTotal({
      unitPrice: item.unit_price ? Number(item.unit_price) : product.price || 0,
      quantity: lineQuantity(item),
      gstRate: lineGstRateFor(item, product),
      taxInclusive,
    }).taxableAmount;
  }

  function lineAmountText(item: InvoiceFormItem) {
    return formatCurrency(lineAmountBeforeGst(item) ?? 0, activeCurrencyCode);
  }

  /** A field's problem once a save was refused for it, for as long as it lasts. */
  function shownLineProblem(item: InvoiceFormItem, field: LineField): ComposerProblemKind | null {
    if (!fieldErrors.errors[lineFieldId(field, item.id)]) return null;
    return lineFieldProblem(item, field) ?? checkProblem(field);
  }

  const hasLineAmountMax = items.some((item) => !isTrackedLine(item) && lineAmountMaxProblem(item) !== null);
  const billTotalTooLarge = hasTotalsBlock && billTotalProblem(projectedTotalAmount, hasLineAmountMax) !== null;
  useEffect(() => {
    if (billTotalBlocked && !billTotalTooLarge) setBillTotalBlocked(false);
  }, [billTotalBlocked, billTotalTooLarge]);

  /* Every reason the last save was refused that still holds, in one list
     (#1100). It is worked out from the state on each render, so fixing a field
     moves the strip on to the next problem, and the strip goes with the last. */
  const submitProblems: ComposerProblem[] = [];
  if (fieldErrors.errors['invoice-ledger']) {
    submitProblems.push(customerIssue?.kind === 'customer-unsaved'
      ? { kind: 'customer-unsaved', name: customerIssue.name }
      : customerIssue?.kind === 'customer-ambiguous'
        ? { kind: 'customer-ambiguous', name: customerIssue.name, count: customerIssue.count }
        : customerIssue?.kind === 'customer-lookup-failed'
          ? { kind: 'customer-lookup-failed', name: customerIssue.name }
          : { kind: 'customer' });
  }
  items.forEach((item, index) => {
    LINE_FIELDS.forEach((field) => {
      const kind = shownLineProblem(item, field);
      if (kind) {
        const typed = field === 'product' ? lineItemProblem(item) : null;
        submitProblems.push({
          kind,
          line: index + 1,
          product: kind === 'quantity-whole' ? problemProduct(item) : undefined,
          lineAmount: kind === 'discount-line' ? lineAmountText(item) : undefined,
          name: typed && 'name' in typed ? typed.name : undefined,
          count: typed?.kind === 'item-ambiguous' ? typed.count : undefined,
          moneyLimit: kind === 'line-amount-max' ? moneyLimitText : undefined,
        });
      }
    });
    if (serialBlockIds.includes(item.id) && isTrackedLine(item) && item.serials.length === 0) {
      submitProblems.push({ kind: 'serial', line: index + 1 });
    }
  });
  if (fieldErrors.errors[BILL_DISCOUNT_ID] && billProblem) submitProblems.push({ kind: billProblem, subtotal: billSubtotalText });
  if (billTotalBlocked && billTotalTooLarge) {
    submitProblems.push({
      kind: 'bill-total-max',
      moneyLimit: moneyLimitText,
      documentWord: isQuote ? 'quotation' : 'bill',
    });
  }
  const submitReason = composerSubmitReason(submitProblems, counterparty.noun);

  /**
   * Scrolls to the first problem in page order, clear of the header and the
   * phone's fixed bar (scroll-margin in styles.css). On wider screens a field
   * already in sight is left where it is, so the strip above the button stays
   * in sight too. Only a fine pointer gets focus: on a phone the keyboard would
   * cover the message and the strip. A combobox is only scrolled to, as its
   * list would open over the message.
   */
  function revealFirstProblem() {
    const first = composerFormRef.current?.querySelector<HTMLElement>(
      'input:invalid, select:invalid, textarea:invalid, .serial-line[data-blocked]',
    );
    if (!first) return;
    const phone = window.matchMedia('(max-width: 767px)').matches;
    /* The strip pushed the button down; bring it back before going to the field. */
    if (!phone) composerFormRef.current?.querySelector('.composer-submit > .button')?.scrollIntoView({ block: 'nearest' });
    first.scrollIntoView({ block: phone ? 'center' : 'nearest', behavior: 'smooth' });
    const serialLine = first.classList.contains('serial-line');
    if (serialLine) {
      const lineId = Number(first.closest('.line-item')?.id.replace('invoice-line-', ''));
      if (lineId) flashLine(lineId);
    }
    if (!window.matchMedia('(pointer: fine)').matches) return;
    if (serialLine) {
      first.querySelector<HTMLInputElement>('input[id$="-serial-input"]')?.focus({ preventScroll: true });
    } else if (first.id === 'invoice-ledger') {
      /* Focus without the list, which would cover the message (#1252). */
      setCustomerFocus((current) => ({ id: current.id + 1, open: false }));
    } else if (first.getAttribute('role') !== 'combobox' || first.dataset.focusOnError) {
      first.focus({ preventScroll: true });
    }
  }

  /** Writes to the ref first so the next queued scan reads the new lines. */
  function commitItems(next: InvoiceFormItem[]) {
    itemsRef.current = next;
    setItems(next);
  }

  function takeItemId() {
    const id = nextItemIdRef.current;
    nextItemIdRef.current = id + 1;
    setNextItemId(id + 1);
    return id;
  }

  function setScanTarget(itemId: number) {
    scanTargetRef.current = itemId;
    setScanTargetItemId(itemId);
  }

  function clearSerialBlock(itemId: number) {
    setSerialBlockIds((current) => current.filter((entry) => entry !== itemId));
  }

  /* The line the scan landed on lights up, because the operator is looking at
     the handset in their hand, not at the screen. Dropping the attribute for a
     frame is what lets the same line flash twice in a row — an animation does
     not restart while its selector keeps matching. */
  function flashLine(itemId: number) {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashItemId(null);
    window.requestAnimationFrame(() => setFlashItemId(itemId));
    flashTimerRef.current = setTimeout(() => setFlashItemId(null), 1200);
  }

  /* A serial can name a product that is not in the composer's catalogue page —
     it loads 500 products, a long catalogue has more. Adopting it keeps the
     combobox label, the tax rate and the line total correct. */
  function adoptProduct(product: Product) {
    setProducts((current) => (current.some((entry) => entry.id === product.id) ? current : [...current, product]));
  }

  /* The same, for the items of an opened bill that arrive together: one update for all of them. */
  function adoptProducts(fetched: Product[]) {
    setProducts((current) => {
      const added = fetched.filter((product, at) => !current.some((entry) => entry.id === product.id) && fetched.findIndex((other) => other.id === product.id) === at);
      return added.length > 0 ? [...current, ...added] : current;
    });
  }

  function findLineWithSerial(serialNumber: string) {
    const wanted = serialNumber.trim().toUpperCase();
    return itemsRef.current.findIndex((item) => item.serials.some((entry) => entry.trim().toUpperCase() === wanted));
  }

  /**
   * The line a scanned product belongs on: an existing line for it, else the
   * composer's own seeded line if nobody has touched it, else a new one. Taking
   * the seeded line over is what stops a five-phone invoice starting with a
   * stray line of whatever product happened to be first in the catalogue.
   */
  function lineForProduct(product: Product): { item: InvoiceFormItem; index: number; created: boolean } {
    const current = itemsRef.current;
    const existingIndex = current.findIndex((item) => Number(item.productId) === product.id);
    if (existingIndex >= 0) {
      return { item: current[existingIndex], index: existingIndex, created: false };
    }

    const spareIndex = current.findIndex((item) => item.autoFilled && item.serials.length === 0);
    if (spareIndex >= 0) {
      const spare: InvoiceFormItem = {
        ...current[spareIndex],
        productId: String(product.id),
        unit_price: String(product.price),
        quantity: '1',
        serials: [],
        autoFilled: false,
      };
      const next = [...current];
      next[spareIndex] = spare;
      commitItems(next);
      return { item: spare, index: spareIndex, created: true };
    }

    const fresh: InvoiceFormItem = {
      ...createItem(takeItemId(), String(product.id), String(product.price)),
      autoFilled: false,
    };
    commitItems([...current, fresh]);
    return { item: fresh, index: current.length, created: true };
  }

  /* A product made with "Add a product" goes straight onto the invoice, the way a
     new customer is selected: the first line with no product, else the usual
     place a scan would put it. Left to the dropdown, people typed its name
     without picking it and the line stayed empty. */
  function placeCreatedProduct(product: Product) {
    adoptProduct(product);
    const current = itemsRef.current;
    /* Made from a line's own product box ("+ Add new item"): it goes on that line. */
    const { productCreateLineId: requestedLineId, productCreateFromFix } = useInvoiceComposerStore.getState();
    const requestedIndex = requestedLineId === null ? -1 : current.findIndex((item) => item.id === requestedLineId);
    const emptyIndex = requestedIndex >= 0 ? requestedIndex : current.findIndex((item) => !item.productId);
    let itemId: number;
    if (emptyIndex >= 0) {
      itemId = current[emptyIndex].id;
      /* The line keeps its quantity, discount and note. Its price is the sheet's, except on a purchase, where the typed price is the cost and stays. */
      commitItems(current.map((item, index) => (index === emptyIndex
        ? { ...item, productId: String(product.id), unit_price: priceAfterAdd(item.unit_price, product.price, isSaleLike, Boolean(item.productId)), typedName: '', autoFilled: false, droppedPick: undefined, savedGstRate: savedRateAfterPick(item, product.id) }
        : item)));
    } else {
      itemId = lineForProduct(product).item.id;
    }
    /* Other lines typed with the same name now have it: they are picked, keeping
       their own price, and none still offers to add it again (#1297). Server
       answers from before the save are stale, so they are dropped. */
    itemLookupsRef.current.clear();
    const otherChecks = { ...itemChecks };
    delete otherChecks[itemId];
    const catalogue = [product, ...products.filter((entry) => entry.id !== product.id)];
    const rechecked = recheckTypedLines(itemsRef.current, otherChecks, catalogue);
    if (rechecked.picked.length > 0) commitItems(rechecked.lines);
    setItemChecks(rechecked.checks);
    flashLine(itemId);
    if (productCreateFromFix) focusNextUnsavedLine(itemId, rechecked.lines, rechecked.checks);
  }

  /**
   * Saved from a line's "Add … as a new item" (#1297): the next line whose
   * typed name isn't saved comes into view, centred, with focus on its button,
   * so ten typed lines are tap, GST %, Save, tap… If none is left, focus stays
   * where it goes today.
   */
  function focusNextUnsavedLine(fromId: number, lines: readonly InvoiceFormItem[], checks: Readonly<Record<number, TypedItemCheck>>) {
    const nextId = nextUnsavedLineId(
      lines.map((item) => ({ id: item.id, unsaved: item.id !== fromId && itemProblem(item.productId, item.typedName, checks[item.id])?.kind === 'item-unsaved' })),
      fromId,
    );
    if (nextId === null) return;
    /* After the sheet has closed and the line has re-rendered. */
    window.setTimeout(() => {
      const button = document.getElementById(`invoice-product-${nextId}-fix`);
      if (!button) return;
      button.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      /* focusVisible: the ring shows after a tap on Save too, so the person sees where they are. */
      button.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    }, 0);
  }

  useEffect(() => {
    if (!createdProduct) return;
    setCreatedProduct(null);
    placeCreatedProduct(createdProduct);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per created product
  }, [createdProduct]);

  function serialTail(serialNumber: string) {
    return serialNumber.length > 4 ? `…${serialNumber.slice(-4)}` : serialNumber;
  }

  function attachSerial(item: InvoiceFormItem, index: number, product: Product, serialNumber: string): ScanOutcome {
    const serials = [...item.serials, serialNumber];
    commitItems(itemsRef.current.map((entry) => (entry.id === item.id ? { ...entry, serials, autoFilled: false } : entry)));
    setScanTarget(item.id);
    clearSerialBlock(item.id);
    flashLine(item.id);
    return {
      status: 'ok',
      message: `${product.name} · ${serialTail(serialNumber)} → Line ${index + 1} (qty ${serials.length})`,
    };
  }

  function addProductUnit(product: Product): ScanOutcome {
    const { item, index, created } = lineForProduct(product);
    const quantity = created ? item.quantity : String(Number(item.quantity || '0') + 1);
    commitItems(itemsRef.current.map((entry) => (entry.id === item.id ? { ...entry, quantity, autoFilled: false } : entry)));
    flashLine(item.id);
    return { status: 'ok', message: `${product.name} → Line ${index + 1} (qty ${quantity})` };
  }

  /** Purchase mode registers into a line, so it needs one: the last tracked
   *  line a scan touched, or the only tracked line there is. */
  function resolveScanTarget() {
    const tracked = itemsRef.current
      .map((item, index) => ({ item, index }))
      .filter((entry) => isTrackedLine(entry.item));
    return tracked.find((entry) => entry.item.id === scanTargetRef.current) ?? tracked[tracked.length - 1] ?? null;
  }

  function handleScanResolution(resolution: ScanResolution): ScanOutcome {
    const purchase = voucherType === 'purchase';

    if (resolution.kind === 'product') {
      adoptProduct(resolution.product);
      if (!resolution.product.track_serials || unserialedOnEdit?.includes(resolution.product.id)) {
        return addProductUnit(resolution.product);
      }
      // A tracked product's own barcode cannot add a unit — a unit is a serial.
      const { item, index } = lineForProduct(resolution.product);
      setScanTarget(item.id);
      flashLine(item.id);
      return { status: 'info', message: `Line ${index + 1} · ${resolution.product.name} — scan each serial now.` };
    }

    if (resolution.kind === 'serial') {
      const serial = resolution.serial;
      const onLine = findLineWithSerial(serial.serial_number);
      if (onLine >= 0) {
        flashLine(itemsRef.current[onLine].id);
        return { status: 'info', message: `Already added to line ${onLine + 1}.` };
      }

      if (purchase) {
        const arrival = serial.purchase_invoice
          ? ` on ${serial.purchase_invoice.invoice_number ?? `#${serial.purchase_invoice.id}`}`
          : '';
        return { status: 'error', message: `Already registered to ${serial.product.name}${arrival}.` };
      }

      if (serial.status === 'sold') {
        const ref = serial.sales_invoice;
        if (!ref) {
          return { status: 'error', message: 'This serial has already been sold.' };
        }
        const label = ref.invoice_number ?? `#${ref.id}`;
        return {
          status: 'error',
          message: `Already sold on ${label} (${formatInvoiceDateLabel(ref.invoice_date)})`,
          link: { to: `/invoices-view?search=${encodeURIComponent(label)}`, label: 'Open invoice' },
        };
      }

      adoptProduct(serial.product);
      const product = findProduct(serial.product_id) ?? serial.product;
      const { item, index } = lineForProduct(product);
      return attachSerial(item, index, product, serial.serial_number);
    }

    if (!purchase) {
      return { status: 'error', message: resolution.detail };
    }

    // Purchase: a code nobody has registered is exactly what should be arriving.
    const onLine = findLineWithSerial(resolution.code);
    if (onLine >= 0) {
      flashLine(itemsRef.current[onLine].id);
      return { status: 'info', message: `Already added to line ${onLine + 1}.` };
    }

    const target = resolveScanTarget();
    if (!target) {
      /* Nothing to register into, so the caret goes where the fix is. The scan
         bar leaves it alone from here — it only reclaims focus when nothing
         else holds it. */
      const firstItem = itemsRef.current[0];
      if (firstItem) {
        document.getElementById(`invoice-product-${firstItem.id}`)?.focus();
      }
      return { status: 'error', message: 'Add a serial-tracked product line first — or scan its product barcode.' };
    }

    const product = findProduct(Number(target.item.productId));
    if (!product) {
      return { status: 'error', message: `Choose a product on line ${target.index + 1} first.` };
    }

    return attachSerial(target.item, target.index, product, resolution.code);
  }

  function setLineSerials(itemId: number, serials: string[]) {
    commitItems(itemsRef.current.map((item) => (item.id === itemId ? { ...item, serials, autoFilled: false } : item)));
    if (serials.length > 0) {
      setScanTarget(itemId);
      clearSerialBlock(itemId);
    }
  }

  function resetInvoiceForm() {
    /* The next invoice starts from the user's standing preferences, not from
       hard defaults — otherwise every remembered setting would be lost the
       moment an invoice is created. Read fresh rather than reusing the value
       from mount, since they may have changed during the session. */
    const prefs = readInvoiceComposerPrefs();
    setShowMoreOptions(prefs.showMoreOptions);
    setLineDetails(initialLineDetails(prefs.showLineExtras));
    setPlaceOfSupplyChangeFor(null);
    setEditingInvoiceId(null);
    setEditingQuotation(null);
    setConversion(null);
    setConversionOutOfDate(false);
    setAlreadyConverted(null);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(null);
    setValidUntil(defaultValidUntil(toIsoDate(new Date())));
    validUntilEditedRef.current = false;
    pendingShippingRef.current = null;
    setSupplierInvoiceNumber('');
    setReferenceNotes('');
    setTaxInclusive(prefs.taxInclusive);
    setApplyRoundOff(prefs.applyRoundOff);
    setInvoiceDiscountType(prefs.invoiceDiscountType);
    // Per-invoice, never remembered: a carried-over discount would silently
    // reduce the next invoice's total.
    setInvoiceDiscountValue('');
    setDiscountMode('before_tax');
    setSavedAfterGst(false);
    setCopiedAfterGst(null);
    setBillDiscountOpen(false);
    setTcsForm(EMPTY_TCS_FORM);
    setTcsHadSaved(false);
    setTcsNotice('');
    setSalesPersonPick(null);
    setKeptSalesPerson(null);
    setStockShortage(null);
    setPaymentMode('cash');
    setPaymentReference('');
    setSelectedPaymentAccountId(String(defaultPaymentAccountId(companyAccounts) ?? ''));
    setPaymentAmount('');
    itemsRef.current = [createItem(1)];
    setItems(itemsRef.current);
    setNextItemId(2);
    setSerialBlockIds([]);
    setBillTotalBlocked(false);
    setScanTargetItemId(null);
    scanTargetRef.current = null;
    setPickerItemId(null);
    setInvoiceDate(toIsoDate(new Date()));
    setPlaceOfSupplyChoice(null);
    setSavedPlaceOfSupply(null);
    setLastBillPlace(null);
    setLastBillFound(null);
    lastPlaceLookupsRef.current.cancel();
    setDueDateMode(prefs.dueDateMode);
    setDueDate('');
    setDueDateDays(prefs.dueDateDays);
    setShippingSameAsBilling(true);
    setSelectedShippingAddressId(null);
    setNewShippingLabel('');
    setNewShippingAddress('');
    setRepeatOn(false);
    setRepeatDayPicked(null);
    setRepeatUntil('');
    setRepeatSource(null);
    setDuplicatedFromId(null);
    setRepeatAlreadyMade(null);
  }

  function changeVoucherType(next: ComposerVoucherType) {
    /* The line under Bill type is about the last change only (#1810). */
    setKeptTypeLine(null);
    /* A cleared form already has today's Valid until: the date on screen was the bill's. */
    const cleared = switchKeptDraft(draftKindOf(next), true);
    setVoucherType(next);
    if (!cleared && isQuotationVoucher(next) && !validUntilEditedRef.current) {
      setValidUntil(defaultValidUntil(invoiceDate));
    }
  }

  function changeDocumentDate(next: string) {
    setInvoiceDate(next);
    if (isQuote && !validUntilEditedRef.current) {
      setValidUntil(defaultValidUntil(next));
    }
  }

  /** The saved address by id: anything in the new-address fields adds a ledger row. */
  function prefillShipping(ledgerId: number, id: number | null, label: string, address: string) {
    const usesShipping = id !== null || Boolean(address);
    if (String(ledgerId) !== useInvoiceComposerStore.getState().selectedLedgerId) {
      pendingShippingRef.current = usesShipping ? { id, label, address } : null;
    }
    setShippingSameAsBilling(!usesShipping);
    setSelectedShippingAddressId(id);
    setNewShippingLabel(label);
    setNewShippingAddress(address);
  }

  /**
   * The bill discount of a document being edited, duplicated or converted (#1154).
   * An edit keeps the document's own way; a document saved with a discount after GST
   * says so in a note. A copy is a new document, so before GST, with a note naming
   * the source's total when that took its discount after GST. A document with no
   * discount gives the same figures both ways, so it is before GST from now on.
   */
  function loadBillDiscount(
    document: { discount_type?: string | null; discount_value?: number | null; discount_mode?: DiscountMode },
    { editing, copiedFrom }: {
      editing: boolean;
      /** `discountWas`: the source's own discount, when `document` carries the copy's (lower) one. */
      copiedFrom?: { source: 'quotation' | 'invoice'; total: number; discountWas?: number | null };
    },
  ) {
    const hasDiscount = Number(document.discount_value) > 0;
    const afterGst = hasDiscount && (document.discount_mode ?? 'after_tax') === 'after_tax';
    setInvoiceDiscountType((document.discount_type as 'percentage' | 'net') || 'percentage');
    setInvoiceDiscountValue(document.discount_value != null ? String(document.discount_value) : '');
    setBillDiscountOpen(hasDiscount);
    setDiscountMode(editing && afterGst ? 'after_tax' : 'before_tax');
    setSavedAfterGst(editing && afterGst);
    if (editing || !afterGst || !copiedFrom) {
      setCopiedAfterGst(null);
      return;
    }
    const was = Number(copiedFrom.discountWas);
    const now = Number(document.discount_value);
    setCopiedAfterGst({ source: copiedFrom.source, total: copiedFrom.total, cut: was > now ? { was, now } : null });
  }

  function openBillDiscount() {
    setBillDiscountOpen(true);
    // On a phone the keyboard would jump up over the block.
    focusBillDiscountRef.current = window.matchMedia('(pointer: fine)').matches;
  }

  function startEditingQuotation(quotation: Quotation) {
    setOpenedAsQuote(true);
    setError('');
    setSuccess('');
    setEditingInvoiceId(null);
    setConversion(null);
    setConversionOutOfDate(false);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setEditingFromChallan(null);
    setEditingQuotation(quotation);
    setVoucherType(quotation.document_type);
    setReferenceNotes(quotation.reference_notes ?? '');
    setTaxInclusive(quotation.tax_inclusive);
    setApplyRoundOff(quotation.apply_round_off);
    setTcsForm(tcsFormFromDocument(quotation));
    setTcsHadSaved(quotation.tcs_section_id != null);
    setTcsNotice('');
    setKeptSalesPerson(null);
    loadBillDiscount(quotation, { editing: true });
    setInvoiceDate(quotation.quotation_date);
    /* As saved (#1583). One saved before it has none, so it shows the default:
       for a customer with no GSTIN the shop's own state, which is what it charged. */
    const savedPlace = quotation.place_of_supply ? { ledgerId: String(quotation.ledger_id), code: quotation.place_of_supply } : null;
    setPlaceOfSupplyChoice(savedPlace);
    setSavedPlaceOfSupply(savedPlace);
    setValidUntil(quotation.valid_until ?? '');
    validUntilEditedRef.current = true;
    const nextItems = quotationToFormItems(quotation);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    /* A snapshot whose saved row has since gone falls back to the new-address
       fields, so saving the edit does not quietly drop the shipping address. */
    prefillShipping(
      quotation.ledger_id,
      quotation.shipping_address_id,
      quotation.shipping_address_id === null ? (quotation.shipping_address_label ?? '') : '',
      quotation.shipping_address_id === null ? (quotation.shipping_address ?? '') : '',
    );
    setSelectedLedgerId(String(quotation.ledger_id));
  }

  function startConverting(draft: QuotationConversionDraft) {
    const invoice = draft.invoice;
    setError('');
    setSuccess('');
    setAlreadyConverted(null);
    setConversionOutOfDate(false);
    setEditingInvoiceId(null);
    setEditingQuotation(null);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(null);
    setConversion(draft);
    setVoucherType('sales');
    setSupplierInvoiceNumber('');
    setReferenceNotes(invoice.reference_notes ?? '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    // The server leaves TCS out of the draft when the company has turned it off.
    setTcsForm(tcsFormFromDocument(invoice));
    // The invoice is new: TCS shows and is sent only while the company has TCS on.
    setTcsHadSaved(false);
    setTcsNotice('');
    // A new bill: the box starts at the customer's sales person.
    setSalesPersonPick(null);
    setKeptSalesPerson(null);
    loadBillDiscount(
      { ...invoice, discount_mode: draft.quotation_discount_mode ?? 'after_tax' },
      {
        editing: false,
        copiedFrom: { source: 'quotation', total: draft.quotation_total_amount ?? 0, discountWas: draft.quotation_discount_value },
      },
    );
    const dates = conversionDateDefaults(readInvoiceComposerPrefs());
    setInvoiceDate(dates.invoiceDate);
    setDueDateMode(dates.dueDateMode);
    setDueDate(dates.dueDate);
    setDueDateDays(dates.dueDateDays);
    /* The quotation's own place of supply (#1583), so the bill charges the heads it
       quoted and no last-bill lookup runs. A quotation saved before it has none: the
       bill then starts where a new one for this customer would (#1463). */
    if (invoice.place_of_supply) {
      lastPlaceLookupsRef.current.cancel();
      setPlaceOfSupplyChoice({ ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply });
      setLastBillPlace(null);
      setLastBillFound(null);
    } else {
      setPlaceOfSupplyChoice(null);
    }
    setSavedPlaceOfSupply(null);
    const nextItems = conversionDraftToFormItems(invoice);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    prefillShipping(invoice.ledger_id, invoice.shipping_address_id ?? null, '', '');
    setSelectedLedgerId(String(invoice.ledger_id));
  }

  /** Replaces the form with the quotation as it now stands. */
  async function reloadConversion(quotationId: number) {
    try {
      startConverting(await fetchConversionDraft(quotationId));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load this document for conversion.'));
    }
  }

  function startConvertingChallan(draft: DeliveryChallanConversionDraft) {
    const invoice = draft.invoice;
    setError('');
    setSuccess('');
    setAlreadyConverted(null);
    setChallanAlreadyInvoiced(null);
    setChallanConversionOutOfDate(false);
    setConversionOutOfDate(false);
    setEditingInvoiceId(null);
    setEditingFromChallan(null);
    setEditingQuotation(null);
    setConversion(null);
    setChallanConversion(draft);
    setVoucherType('sales');
    setSupplierInvoiceNumber('');
    setReferenceNotes(invoice.reference_notes ?? '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(tcsFormFromDocument(invoice));
    setTcsHadSaved(false);
    setTcsNotice('');
    setSalesPersonPick(null);
    setKeptSalesPerson(null);
    loadBillDiscount({ ...invoice, discount_mode: 'before_tax' }, { editing: false });
    const dates = conversionDateDefaults(readInvoiceComposerPrefs());
    setInvoiceDate(dates.invoiceDate);
    setDueDateMode(dates.dueDateMode);
    setDueDate(dates.dueDate);
    setDueDateDays(dates.dueDateDays);
    const ledgerKey = String(invoice.ledger_id);
    const placeChoice = invoice.place_of_supply ? { ledgerId: ledgerKey, code: invoice.place_of_supply } : null;
    setPlaceOfSupplyChoice(placeChoice);
    setSavedPlaceOfSupply(null);
    const nextItems = conversionDraftToFormItems(invoice);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    prefillShipping(invoice.ledger_id, invoice.shipping_address_id ?? null, '', '');
    setSelectedLedgerId(ledgerKey);
  }

  /** Replaces the form with the challan as it now stands. */
  async function reloadChallanConversion(challanId: number) {
    try {
      startConvertingChallan(await fetchChallanConversionDraft(challanId));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to load this delivery challan for conversion.'));
    }
  }

  /** Leave a quotation or challan edit or a conversion: the URL is what would bring it back. */
  function clearQuotationParams() {
    if (['edit_quotation', 'from_quotation', 'from_challan'].some((key) => searchParams.has(key))) {
      setSearchParams((prev) => { prev.delete('edit_quotation'); prev.delete('from_quotation'); prev.delete('from_challan'); return prev; }, { replace: true, state: { keepQuoteEntry: true } });
    }
  }

  /** The bill is saved: the kept copy of it is done with (#870). Never from an edit or a copy. */
  function clearKeptDraftAfterSave() {
    setKeptTypeLine(null);
    if (!draftEligible) return;
    draftPendingRef.current = null;
    clearFormDraft(draftKey, localDraftStorage());
    setKeptNotice(null);
    /* The form resets but may keep its customer: that alone is not a new draft. */
    draftSavedSnapshotRef.current = newInvoiceDraftSnapshot(newInvoiceDraftFrom({ ledgerId: selectedLedgerId, items: [createItem(1)], referenceNotes: '', invoiceDate: draftToday, supplierInvoiceNumber: '', validUntil: null, today: draftToday }, draftKind ?? 'sales'));
  }

  async function submitQuotation() {
    try {
      setSubmitting(true);
      setError('');
      setSuccess('');
      const fields: QuotationFields = {
        ledger_id: Number(selectedLedgerId),
        quotation_date: invoiceDate,
        valid_until: validUntil || null,
        place_of_supply: placeOfSupply || null,
        reference_notes: referenceNotes.trim() || null,
        tax_inclusive: chargesGst && taxInclusive,
        apply_round_off: applyRoundOff,
        discount_type: invoiceDiscountType || null,
        discount_value: invoiceDiscountValue ? Number(invoiceDiscountValue) : null,
        discount_mode: discountMode,
        ...(tcsVisible ? buildTcsPayload(tcsForm, tcsSection, selectedLedger, tcsHadSaved) : {}),
        shipping_address_same_as_billing: shippingSameAsBilling,
        shipping_address_id: (!shippingSameAsBilling && selectedShippingAddressId !== null) ? selectedShippingAddressId : null,
        new_shipping_address: (!shippingSameAsBilling && selectedShippingAddressId === null && newShippingAddress.trim())
          ? { label: newShippingLabel.trim() || 'Shipping', address: newShippingAddress.trim() }
          : null,
        items: linesToSave(items).map(formItemToQuotationLine),
      };
      const saved = editingQuotation
        ? await updateQuotation(editingQuotation.id, fields)
        : await createQuotation({ ...fields, document_type: voucherType as Quotation['document_type'] });
      setSuccess(
        `${saved.quotation_number} ${editingQuotation ? 'updated' : 'created'}. Stock and the books are unchanged.`,
      );
      setPreviewQuotation(saved);
      clearKeptDraftAfterSave();
      resetInvoiceForm();
      clearQuotationParams();
      await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
    } catch (err) {
      setError(getApiErrorMessage(err, `Unable to save this ${composerDocumentName(voucherType)}`));
    } finally {
      setSubmitting(false);
    }
  }

  function startEditingInvoice(invoice: Invoice) {
    if (!invoice.ledger_id) {
      setError('This invoice is missing its ledger and cannot be edited.');
      return;
    }

    if (!invoice.items || invoice.items.length === 0) {
      setError('This invoice has no line items and cannot be edited.');
      return;
    }

    // A history POP can reuse a composer opened as a quotation. The saved
    // invoice owns its type and must never inherit the offer-only selector.
    setOpenedAsQuote(false);
    setError('');
    setSuccess('');
    setEditingInvoiceId(invoice.id);
    setEditingSavedKind({ id: invoice.id, voucher_type: invoice.voucher_type, bill_of_supply: invoice.bill_of_supply ?? false });
    setEditingInvoiceNumber(invoice.invoice_number);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(invoice.source_challan_number ?? null);
    setVoucherType(invoice.voucher_type);
    setSupplierInvoiceNumber(invoice.supplier_invoice_number ?? '');
    setReferenceNotes(invoice.voucher_type === 'sales' ? (invoice.reference_notes ?? '') : '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(tcsFormFromDocument(invoice));
    setTcsHadSaved(invoice.tcs_section_id != null);
    setTcsNotice('');
    // The bill's own sales person, never the customer's; a removed one stays picked.
    setSalesPersonPick(invoice.sales_person_id ? String(invoice.sales_person_id) : '');
    setKeptSalesPerson(invoice.sales_person_id && invoice.sales_person_name
      ? { id: invoice.sales_person_id, name: invoice.sales_person_name }
      : null);
    loadBillDiscount(invoice, { editing: true });
    setSelectedLedgerId(String(invoice.ledger_id));
    setPlaceOfSupplyChoice(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setSavedPlaceOfSupply(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setInvoiceDate(invoice.invoice_date ? invoice.invoice_date.slice(0, 10) : toIsoDate(new Date()));
    const dueDateState = createDueDateFormState(invoice.due_date, invoice.invoice_date);
    setDueDateMode(dueDateState.mode);
    setDueDate(dueDateState.exactDate);
    setDueDateDays(dueDateState.daysFromInvoice);

    setEditUnserialedProductIds(unserialedProductIds(invoice.items));
    setRepeatOn(Boolean(invoice.repeat_next_date));
    setRepeatDayPicked(invoice.repeat_day ?? null);
    setRepeatUntil(invoice.repeat_until ?? '');
    setRepeatSource(null);
    setDuplicatedFromId(null);
    setRepeatAlreadyMade(null);
    const nextItems = invoice.items.map((line, index) => ({
      id: index + 1,
      productId: String(line.product_id),
      quantity: String(line.quantity),
      unit_price: String(line.unit_price),
      description: line.description ?? '',
      discount_type: lineDiscountType(line.discount_type),
      discount_value: line.discount_value != null ? String(line.discount_value) : '',
      serials: line.serial_numbers ?? [],
      autoFilled: false,
      /* A saved bill is a tax record: each line keeps the rate it was billed at (#1390). */
      savedGstRate: savedLineGstRate(line.gst_rate, invoice.voucher_type),
    }));

    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    // Restore shipping address state from the invoice being edited
    if (invoice.shipping_address) {
      setShippingSameAsBilling(false);
      // We only have the snapshot; pre-fill the new-address fields so the user can see what was used
      setSelectedShippingAddressId(null);
      setNewShippingLabel(invoice.shipping_address_label ?? '');
      setNewShippingAddress(invoice.shipping_address);
    } else {
      setShippingSameAsBilling(true);
      setSelectedShippingAddressId(null);
      setNewShippingLabel('');
      setNewShippingAddress('');
    }
  }

  /** Fills the form with a copy dated today. False when the invoice can't be copied (the error says why). */
  function startDuplicatingInvoice(invoice: Invoice, { announce = true }: { announce?: boolean } = {}): boolean {
    if (!invoice.ledger_id) {
      setError('This invoice is missing its ledger and cannot be duplicated.');
      return false;
    }

    if (!invoice.items || invoice.items.length === 0) {
      setError('This invoice has no line items and cannot be duplicated.');
      return false;
    }

    setOpenedAsQuote(false);
    setError('');
    // A bill made from a series says so in its own notice that stays (#1225), not a toast.
    setSuccess(announce ? 'Invoice data loaded. Review and click Create Invoice to save.' : '');
    setEditingInvoiceId(null);
    // A copy is a new bill: it starts with the monthly repeat off.
    setRepeatOn(false);
    setRepeatDayPicked(null);
    setRepeatUntil('');
    setRepeatSource(null);
    setDuplicatedFromId(null);
    setRepeatAlreadyMade(null);
    setVoucherType(invoice.voucher_type);
    setSupplierInvoiceNumber(invoice.supplier_invoice_number ?? '');
    setReferenceNotes(invoice.voucher_type === 'sales' ? (invoice.reference_notes ?? '') : '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(invoice.voucher_type === 'sales' ? tcsFormForCopy(invoice, Boolean(company?.enable_tcs)) : EMPTY_TCS_FORM);
    // A duplicate is a new invoice: it carries TCS only while the company has TCS on.
    setTcsHadSaved(false);
    setTcsNotice('');
    // The copy keeps the bill's sales person while they are active; otherwise None.
    setSalesPersonPick(invoice.voucher_type === 'sales' && invoice.sales_person_id ? String(invoice.sales_person_id) : '');
    setKeptSalesPerson(null);
    // Before GST an old flat discount above the subtotal comes down to it, as the server's copy does.
    loadBillDiscount(
      { ...invoice, discount_value: copiedDiscountValue(invoice) },
      { editing: false, copiedFrom: { source: 'invoice', total: Number(invoice.total_amount) || 0, discountWas: invoice.discount_value } },
    );
    setSelectedLedgerId(String(invoice.ledger_id));
    setPlaceOfSupplyChoice(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setSavedPlaceOfSupply(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setInvoiceDate(toIsoDate(new Date()));
    setDueDateMode('none');
    setDueDate('');
    setDueDateDays('');

    const nextItems = invoice.items.map((line, index) => ({
      id: index + 1,
      productId: String(line.product_id),
      quantity: String(line.quantity),
      unit_price: String(line.unit_price),
      description: line.description ?? '',
      discount_type: lineDiscountType(line.discount_type),
      discount_value: line.discount_value != null ? String(line.discount_value) : '',
      /* Serials are physical units, and the copy is not those units. The
         duplicate arrives with none, and cannot be saved until they are
         scanned off the handsets actually going out. */
      serials: [],
      autoFilled: false,
    }));

    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    // Restore shipping address state from the invoice being duplicated
    if (invoice.shipping_address) {
      setShippingSameAsBilling(false);
      setSelectedShippingAddressId(null);
      setNewShippingLabel(invoice.shipping_address_label ?? '');
      setNewShippingAddress(invoice.shipping_address);
    } else {
      setShippingSameAsBilling(true);
      setSelectedShippingAddressId(null);
      setNewShippingLabel('');
      setNewShippingAddress('');
    }

    // Clear the duplicate query param so a refresh doesn't re-trigger
    if (searchParams.has('duplicate')) {
      setSearchParams((prev) => { prev.delete('duplicate'); return prev; }, { replace: true });
    }
    return true;
  }

  /**
   * "Create bill" on a bill due to repeat (#1225): a copy dated today (India date)
   * with the repeat ticked as the source had it. Nothing is saved until Create invoice.
   */
  function startRepeatingInvoice(invoice: Invoice) {
    if (searchParams.has('repeat')) {
      setSearchParams((prev) => { prev.delete('repeat'); return prev; }, { replace: true });
    }
    if (invoice.status !== 'active' || !invoice.repeat_next_date || !invoice.repeat_day) {
      // A stale link or a second tab: the series has already moved on from this bill.
      resetInvoiceForm();
      setRepeatAlreadyMade(alreadyMadeMessage(invoice.invoice_number));
      return;
    }
    if (!startDuplicatingInvoice(invoice, { announce: false })) return;
    setInvoiceDate(indiaToday());
    setRepeatOn(true);
    setRepeatDayPicked(invoice.repeat_day);
    setRepeatUntil(invoice.repeat_until ?? '');
    setRepeatSource({
      id: invoice.id,
      number: invoice.invoice_number,
      customer: invoice.ledger?.name || invoice.ledger_name || 'this customer',
      dueDate: invoice.repeat_next_date,
    });
  }

  async function handleSubmitInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    /* Read before any await below: React clears currentTarget once the event is handled. */
    const form = event.currentTarget;

    /* A name typed in the Customer box and not picked (#1252): an exact saved
       name is picked first, and the save runs again once it is. Any other is
       checked now (the box may not have been left, say with Ctrl+S). Text typed
       over a picked customer drops the pick as it is typed (#1393), so the
       text checked here is always the text shown. */
    if (!selectedLedgerId && customerText.trim() !== '') {
      const typedName = customerText.trim();
      let customerMatch = matchTypedLedger(typedName, ledgers);
      /* A saved name past the first 500 (#1373): ask the server, so one click saves there too. */
      if (needsServerLookup(customerMatch, ledgersPartial)) {
        const found = await lookUpLedgerName(typedName);
        if (found !== null) customerMatch = matchTypedLedger(typedName, [...found, ...ledgers]);
        const pickedNow = useInvoiceComposerStore.getState().selectedLedgerId;
        const pickedThis = customerMatch.kind === 'exact' && pickedNow === String(customerMatch.ledger.id);
        /* The text changed, or another customer was picked, while the server was asked: that is not what was saved. */
        if (!pickedThis && (pickedNow || customerTextRef.current.trim() !== typedName)) return;
      }
      if (customerMatch.kind === 'exact') {
        if (useInvoiceComposerStore.getState().selectedLedgerId !== String(customerMatch.ledger.id)) pickCustomer(customerMatch.ledger);
        window.setTimeout(() => composerFormRef.current?.requestSubmit(), 0);
        return;
      }
      void checkTypedCustomer(customerText);
    }

    /* A name typed on a line and not picked (#1297): one that is exactly a saved
       item's name or SKU is picked first, and the save runs again once the line
       has it. Any other is checked now, so its line says why (the box may not
       have been left, say with Ctrl+S). */
    const typedLines = items.filter((item) => !item.productId && (item.typedName ?? '').trim() !== '');
    const exactPicks = typedLines
      .map((item) => ({ item, match: matchTypedItem(item.typedName ?? '', products) }))
      .filter((entry) => entry.match.kind === 'exact');
    if (exactPicks.length > 0) {
      exactPicks.forEach(({ item, match }) => { if (match.kind === 'exact') pickLineProduct(item.id, match.product, true); });
      window.setTimeout(() => composerFormRef.current?.requestSubmit(), 0);
      return;
    }
    typedLines.forEach((item) => {
      const check = itemChecks[item.id];
      if (!check || check.name !== (item.typedName ?? '').trim()) void checkTypedName(item.id, item.typedName ?? '');
    });

    /* The form has noValidate, so one tap checks the fields and the serials
       together and every reason shows at once, with no browser bubble. */
    const fieldsValid = form.checkValidity();
    fieldErrors.flush();
    const missingSerials = voucherType === 'sales' || voucherType === 'purchase'
      ? items.filter((item) => isTrackedLine(item) && item.serials.length === 0)
      : [];
    setSerialBlockIds(missingSerials.map((item) => item.id));
    setBillTotalBlocked(billTotalTooLarge);
    // A stop date before the bill: the message is under the field, so open More options to show it.
    if (repeatUntilError) setShowMoreOptions(true);
    if (!fieldsValid || missingSerials.length > 0 || repeatUntilError || billTotalTooLarge) {
      /* Once the messages, the serial notices and the strip are drawn. */
      window.setTimeout(revealFirstProblem, 0);
      return;
    }

    if (voucherType === 'receipt') {
      if (!selectedLedgerId) {
        setError('Please select a ledger to record a receipt against.');
        return;
      }
      setShowReceiptModal(true);
      return;
    }

    if (voucherType === 'payment') {
      try {
        setSubmitting(true);
        setError('');
        setSuccess('');

        const payload: PaymentCreate = {
          ledger_id: Number(selectedLedgerId),
          voucher_type: 'payment',
          amount: Number(paymentAmount),
          account_id: selectedPaymentAccountId ? Number(selectedPaymentAccountId) : null,
          date: invoiceDate ? new Date(invoiceDate).toISOString() : undefined,
          mode: paymentMode || undefined,
          reference: paymentReference.trim() || undefined,
        };

        await api.post<Payment>('/payments/', payload);
        setSuccess('Payment voucher created successfully.');
        setKeptTypeLine(null);
        resetInvoiceForm();
      } catch (err) {
        setError(getApiErrorMessage(err, 'Unable to create payment voucher'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const needsZeroBillConfirm = isZeroTotalBill({
      voucherType,
      hasPickedLine: items.some((item) => Boolean(item.productId)),
      total: projectedTotalAmount,
    });
    if (zeroBillOkRef.current) {
      zeroBillOkRef.current = false;
    } else if (needsZeroBillConfirm) {
      setShowZeroBillConfirm(true);
      return;
    }

    if (isQuote) {
      await submitQuotation();
      return;
    }

    /* A line with no product, and a tracked line with no serials, were stopped
       above: the product combobox is invalid until a product is picked, and a
       tracked line with no serials is an invoice for units nobody has
       identified. Both are stated on the line and in the strip, never a toast. */

    try {
      setSubmitting(true);
      setError('');
      setSuccess('');
      setStockShortage(null);

      const savedLines = linesToSave(items);
      const payload: InvoiceCreate = {
        ledger_id: Number(selectedLedgerId),
        voucher_type: voucherType as InvoiceCreate['voucher_type'],
        invoice_date: invoiceDate,
        due_date: resolvedDueDate ?? invoiceDate,
        supplier_invoice_number: voucherType === 'purchase' ? (supplierInvoiceNumber.trim() || null) : null,
        reference_notes: isSaleLike ? (referenceNotes.trim() || null) : null,
        tax_inclusive: chargesGst && taxInclusive,
        apply_round_off: applyRoundOff,
        discount_type: invoiceDiscountType || null,
        discount_value: invoiceDiscountValue ? Number(invoiceDiscountValue) : null,
        discount_mode: discountMode,
        ...(tcsVisible && voucherType === 'sales' ? buildTcsPayload(tcsForm, tcsSection, selectedLedger, tcsHadSaved) : {}),
        /* Left out while the setting is off, so an old bill keeps its name. On a new bill it is
           also what the customer's next bill starts with (#1815). */
        ...salesPersonPayload(salesPersonsOn, voucherType, salesPerson),
        ...(voucherType === 'sales' ? {
          place_of_supply: placeOfSupply || null,
          shipping_address_same_as_billing: shippingSameAsBilling,
          shipping_address_id: (!shippingSameAsBilling && selectedShippingAddressId !== null) ? selectedShippingAddressId : null,
          new_shipping_address: (!shippingSameAsBilling && selectedShippingAddressId === null && newShippingAddress.trim())
            ? { label: newShippingLabel.trim() || 'Shipping', address: newShippingAddress.trim() }
            : null,
        } : {}),
        /* A blank line, say one added with Enter, is dropped, never an error (#1219). An
           edit sends each line's rate as the screen priced it, so the saved total is the one shown (#1390). */
        items: withEditGstRates(savedLines.map((item) => ({
          product_id: Number(item.productId),
          quantity: lineQuantity(item),
          unit_price: item.unit_price ? Number(item.unit_price) : undefined,
          description: item.description || undefined,
          discount_type: item.discount_type || null,
          discount_value: item.discount_value ? Number(item.discount_value) : null,
          serial_numbers: item.serials.length > 0 ? item.serials : undefined,
        })), savedLines, (index) => findProduct(Number(savedLines[index].productId)), Boolean(editingInvoiceId)),
      };

      /* Sent only for a sale; null turns an edit's repeat off (#1225). */
      const repeatFields: Pick<InvoiceCreate, 'repeat'> = repeatApplies
        ? { repeat: repeatActive ? { day: repeatDay, until: repeatUntil || null } : null }
        : {};
      const madeFromSeries = repeatSource !== null;
      let saved: Invoice;

      if (editingInvoiceId) {
        const res = await api.put<Invoice>(`/invoices/${editingInvoiceId}`, { ...payload, ...repeatFields });
        saved = res.data;
        const repeatNote = repeatSavedNote(res.data.repeat_next_date, false, repeatActive);
        setSuccess(invoiceToastMessage({
          action: 'edit',
          voucherType: voucherType === 'purchase' ? 'purchase' : 'sales',
          number: res.data.invoice_number,
          lines: payload.items,
          products,
        }) + (repeatNote ? ` ${repeatNote}` : ''));
        setPreviewInvoice(res.data);
        if (searchParams.has('edit')) {
          setSearchParams((prev) => { prev.delete('edit'); return prev; }, { replace: true });
        }
      } else if (challanConversion) {
        saved = await convertDeliveryChallan(challanConversion.challan_id, { ...payload, challan_updated_at: challanConversion.invoice.challan_updated_at });
        setSuccess(`Invoice ${saved.invoice_number} created from delivery challan ${challanConversion.challan_number}.`);
        setPreviewInvoice(saved);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
      } else if (conversion) {
        const res = await api.post<Invoice>(`/quotations/${conversion.quotation_id}/convert`, conversionPayload(payload, conversion));
        saved = res.data;
        setSuccess(invoiceToastMessage({
          action: 'fromQuotation',
          voucherType: 'sales',
          number: res.data.invoice_number,
          sourceNumber: conversion.quotation_number,
          lines: payload.items,
          products,
        }));
        setPreviewInvoice(res.data);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
      } else {
        const res = await api.post<Invoice>('/invoices/', {
          ...payload,
          ...repeatFields,
          ...(repeatSource ? { repeat_from_invoice_id: repeatSource.id } : {}),
          ...duplicatedFromFields(duplicatedFromId),
        });
        saved = res.data;
        const repeatNote = repeatSavedNote(res.data.repeat_next_date, madeFromSeries, repeatActive);
        const baseMsg = invoiceToastMessage({
          action: 'create',
          voucherType: voucherType === 'purchase' ? 'purchase' : 'sales',
          number: res.data.invoice_number,
          lines: payload.items,
          products,
        }) + (repeatNote ? ` ${repeatNote}` : '');
        const warningNote = invoiceSaveWarningMessage(
          res.data.warnings,
          activeFY ? `⚠️ Date is outside the active financial year (${activeFY.label}).` : '',
        );
        setSuccess([baseMsg, warningNote].filter(Boolean).join(' '));
        setPreviewInvoice(res.data);
        if (voucherType === 'sales') useFirstInvoiceTourStore.getState().invoiceCreated();
      }

      // The company has an invoice now: the composer stops offering the first-invoice next step.
      queryClient.setQueriesData({ queryKey: FIRST_INVOICE_QUERY_KEY }, true);
      setLedgers((current) => withSavedSalesPerson(current, saved.ledger));
      /* The bill is saved: the kept copy of it is done with (#870). Never from an edit or a copy. */
      clearKeptDraftAfterSave();
      resetInvoiceForm();
      await refreshInvoicesAfterMutation();
    } catch (err) {
      if (repeatSource && !editingInvoiceId && axios.isAxiosError(err) && err.response?.status === 409) {
        /* Another tab or login made this month's bill first: nothing to fix on this
           form. The notice turns into the error; in this order, as reset clears it. */
        const sourceNumber = repeatSource.number;
        resetInvoiceForm();
        setRepeatAlreadyMade(alreadyMadeMessage(sourceNumber));
        await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
        return;
      }
      const challanAlreadyInvoicedError = challanConversion ? readChallanAlreadyInvoiced(err) : null;
      if (challanAlreadyInvoicedError) {
        /* In this order: resetting the form clears the banner. */
        resetInvoiceForm();
        setChallanAlreadyInvoiced(challanAlreadyInvoicedError);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
        return;
      }
      if (challanConversion && getApiErrorCode(err) === 'challan_changed') {
        setChallanConversionOutOfDate(true);
      }
      if (conversion && getApiErrorCode(err) === 'quotation_already_converted') {
        /* Someone got there first, or this is a stale tab. Nothing went wrong and
           there is nothing to fix on this form: say where the invoice is. */
        const detail = (err as { response?: { data?: { detail?: { invoice_number?: string | null } } } }).response?.data?.detail;
        /* In this order: resetting the form clears the banner. */
        resetInvoiceForm();
        setAlreadyConverted({
          message: getApiErrorMessage(err, 'This was already converted to an invoice.'),
          invoiceNumber: detail?.invoice_number ?? null,
        });
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
        return;
      }
      if (conversion && getApiErrorCode(err) === 'quotation_changed') {
        /* Keep the form: what is on it may be worth comparing before it is replaced. */
        setConversionOutOfDate(true);
      }
      /* Keep the form as it is; the notice beside the button offers the fix. */
      const shortage = readStockShortage(err);
      setStockShortage(shortage);
      setError(
        shortage
          ? `Not enough stock for ${shortage.productName}. Add stock below and your bill stays as it is.`
          : getApiErrorMessage(err, editingInvoiceId ? 'Unable to update invoice' : 'Unable to create invoice'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const trackedEntries = items
    .map((item, index) => ({ item, index }))
    .filter((entry) => isTrackedLine(entry.item));
  const scanTargetEntry =
    trackedEntries.find((entry) => entry.item.id === scanTargetItemId) ?? trackedEntries[trackedEntries.length - 1] ?? null;
  const hasTrackedProducts = !isQuote && products.some((product) => product.track_serials);
  /* Tells the first-invoice walkthrough what is on the page. It only ever reads this. */
  const reportToTour = useFirstInvoiceTourStore((state) => state.report);
  const ledgerFormOpen = useInvoiceComposerStore((state) => state.showLedgerCreateModal);
  const productFormOpen = useInvoiceComposerStore((state) => state.showProductCreateModal);
  const stockFormOpen = useInvoiceComposerStore((state) => state.showStockUpdateModal);
  const composerLoaded = Boolean(composerQuery.data);
  const productChosen = items.some((item) => Boolean(item.productId));
  useEffect(() => {
    if (!composerLoaded) return;
    reportToTour({
      ledgerCount: ledgers.length,
      productCount: products.length,
      ledgerChosen: Boolean(selectedLedgerId),
      productChosen,
      isSales: voucherType === 'sales',
      stockShortage: Boolean(stockShortage),
      ledgerFormOpen,
      productFormOpen,
      stockFormOpen,
    });
  }, [composerLoaded, ledgers.length, products.length, selectedLedgerId, productChosen, voucherType, stockShortage, ledgerFormOpen, productFormOpen, stockFormOpen, reportToTour]);
  useEffect(() => () => reportToTour(null), [reportToTour]);

  /* Customer takes focus once when a new invoice opens on a mouse screen (#1212).
     The URL is read at mount: ?add= is removed from it once applied. */
  const [urlBlocksFocus] = useState(() => urlBlocksCustomerAutofocus(searchParams));
  const [focusCustomer, setFocusCustomer] = useState(false);
  const customerFocusDone = useRef(false);
  useEffect(() => {
    if (customerFocusDone.current || !composerLoaded) return;
    customerFocusDone.current = true;
    const focus = shouldAutofocusCustomer({
      finePointer: hasFinePointer(),
      loaded: composerLoaded,
      opensSavedDocument: conversion !== null || challanConversion !== null || editingQuotation !== null || editingInvoiceId !== null || repeatSource !== null,
      customerChosen: Boolean(useInvoiceComposerStore.getState().selectedLedgerId),
      urlBlocks: urlBlocksFocus,
      walkthroughRunning: useFirstInvoiceTourStore.getState().phase === 'running',
      // Same condition as the scan bar (hasTrackedProducts), read from the loaded data: `products` is set one effect later.
      scanFirst: !isQuote
        && (composerQuery.data?.products ?? []).some((product) => product.track_serials),
      dialogOpen: ledgerFormOpen || productFormOpen || stockFormOpen || showReceiptModal || previewInvoice !== null
        || Boolean(document.querySelector('[role="dialog"]')),
      alreadyDone: false,
    });
    if (focus) setFocusCustomer(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- decided once, when the form has loaded
  }, [composerLoaded]);

  /* After the add-customer sheet that the Customer box opened closes, focus goes
     on: Save to Line 1's item box, Escape or close back to Customer. Mouse
     screens only (on touch it would raise the keyboard), and only for the sheet
     opened from the box, so the Get started flows are unchanged. */
  const sheetFromCustomerBox = useRef<{ ledgerId: string } | null>(null);
  const openCustomerSheetFromBox = (name: string) => {
    sheetFromCustomerBox.current = { ledgerId: useInvoiceComposerStore.getState().selectedLedgerId };
    openLedgerCreateModal(name);
  };
  useEffect(() => {
    if (ledgerFormOpen || !sheetFromCustomerBox.current) return;
    const before = sheetFromCustomerBox.current.ledgerId;
    sheetFromCustomerBox.current = null;
    if (!hasFinePointer()) return;
    const saved = useInvoiceComposerStore.getState().selectedLedgerId !== before;
    const firstLineId = items[0]?.id;
    const timer = setTimeout(() => {
      const target = saved && firstLineId !== undefined ? `invoice-product-${firstLineId}` : 'invoice-ledger';
      document.getElementById(target)?.focus();
    }, 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the sheet closes
  }, [ledgerFormOpen]);
  const [customerListOpen, setCustomerListOpen] = useState(false);

  const composerLocked = conversion !== null || challanConversion !== null || editingQuotation !== null || editingInvoiceId !== null;
  useEffect(() => {
    const reset = shouldResetQuotationEntry(
      previousLocationKey.current, location.key, navigationType, searchParams,
      openedAsQuote, composerLocked, location.state,
    );
    previousLocationKey.current = location.key;
    if (!reset) return;
    setKeptTypeLine(null);
    switchKeptDraft('sales');
    setOpenedAsQuote(false);
    setVoucherType('sales');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- switchKeptDraft reads the form as it is when the page is left
  }, [location.key, location.state, navigationType, searchParams, openedAsQuote, composerLocked]);


  /* An unfinished new bill is kept in this browser and comes back with a notice (#870).
     Only a plain new sales bill: an edit, a copy, a conversion or a quotation never
     reads the draft and never writes over it. */
  const draftUserId = useAuthStore((state) => state.userId);
  const draftKind = draftKindOf(voucherType);
  const draftKeyFor = (kind: DraftKind) => formDraftKey(draftUserId, activeCompanyId(), draftFormName(kind));
  const draftKey = draftKeyFor(draftKind ?? 'sales');
  const [draftToday] = useState(() => toIsoDate(new Date()));
  /* Once the URL has named a saved document, this composer is never a plain new bill again. */
  const draftBlockedRef = useRef(blocksKeptDraft(searchParams));
  useEffect(() => {
    if (blocksKeptDraft(searchParams)) draftBlockedRef.current = true;
  }, [searchParams]);
  const draftOtherwiseEligible = !composerLocked && repeatSource === null && !draftBlockedRef.current;
  const draftEligible = draftKind !== null && draftOtherwiseEligible;
  /* A Valid until the owner picked is kept as picked; one left at its default is worked out again on restore. */
  const draftFormState = { ledgerId: selectedLedgerId, items, referenceNotes, invoiceDate, supplierInvoiceNumber, validUntil: validUntilEditedRef.current ? validUntil : null, today: draftToday };
  /** The form as Start fresh and a move to another composer leave it. */
  const emptyDraftForm = { ledgerId: '', items: [createItem(1)], referenceNotes: '', invoiceDate: draftToday, supplierInvoiceNumber: '', validUntil: null, today: draftToday };
  const currentDraft: NewInvoiceDraft = newInvoiceDraftFrom(draftFormState, draftKind ?? 'sales');
  const currentDraftSnapshot = newInvoiceDraftSnapshot(currentDraft);
  /** #1810: the Bill type change that emptied a form which is kept; shown under Bill type. */
  const [keptTypeLine, setKeptTypeLine] = useState<{ from: DraftKind; companyId: string | null } | null>(null);
  const [keptNotice, setKeptNotice] = useState<{ kind: DraftKind; savedAt: number; droppedItems: number; customerDropped: boolean; snapshot: string } | null>(null);
  /* Start fresh remounts the form, so the Customer and item boxes drop the text they hold. */
  const [freshStart, setFreshStart] = useState(0);
  const draftRestoreStartedRef = useRef(false);
  /** Writing starts once the restore has been decided (a state, so it starts on the render after the restore's own), so an empty form never replaces a kept draft. */
  const [draftSettled, setDraftSettled] = useState(false);
  const draftSavedSnapshotRef = useRef(currentDraftSnapshot);
  const draftPendingRef = useRef<{ key: string; draft: NewInvoiceDraft } | null>(null);
  /** Counts Bill type switches, so a restore that finishes after another switch is dropped. */
  const draftSwitchRef = useRef(0);

  function flushDraft() {
    const pending = draftPendingRef.current;
    draftPendingRef.current = null;
    if (!pending) return;
    if (hasRealInput(pending.draft)) writeFormDraft(pending.key, pending.draft, localDraftStorage());
    else clearFormDraft(pending.key, localDraftStorage());
  }

  /* The mount effect above clears the customer; a development remount runs it again after a
     restore, so the restore must run again too. Real unmounts drop these refs anyway. */
  useEffect(() => () => {
    draftRestoreStartedRef.current = false;
  }, []);

  /** Reads the kept bill of this type and puts it on screen with its notice, once the lists are loaded. */
  async function restoreKeptDraft(kind: DraftKind, key: string, data: NonNullable<typeof composerQuery.data>) {
    const kept = readFormDraft<NewInvoiceDraft>(key, localDraftStorage());
    if (!kept) { setDraftSettled(true); return; }
    const keptWhat = kept.value;
    const seq = draftSwitchRef.current;
    {
      const ledgerIds = new Set(data.ledgers.map((entry) => String(entry.id)));
      const productIds = new Set(data.products.map((entry) => String(entry.id)));
      /* Only the first 500 of each come with the page: ask for the rest by id before calling one deleted. */
      const fetchedProducts: Product[] = [];
      let fetchedLedger: Ledger | null = null;
      if (data.ledgers.length >= 500 && keptWhat.ledgerId && !ledgerIds.has(keptWhat.ledgerId)) {
        fetchedLedger = await fetchLedgerById(Number(keptWhat.ledgerId)).catch(() => null);
        if (fetchedLedger) ledgerIds.add(String(fetchedLedger.id));
      }
      if (data.products.length >= 500) {
        const missing = Array.from(new Set((keptWhat.lines ?? []).map((line) => line.productId))).filter((id) => id && !productIds.has(id));
        const answers = await Promise.all(missing.map((id) => fetchProductById(Number(id)).catch(() => null)));
        answers.forEach((product) => {
          if (!product) return;
          fetchedProducts.push(product);
          productIds.add(String(product.id));
        });
      }
      const restored = restoreNewInvoiceDraft(keptWhat, { ledgerIds, productIds }, kind);
      /* The user started typing while the rest was fetched: theirs wins. */
      const waited = fetchedLedger !== null || fetchedProducts.length > 0 || data.ledgers.length >= 500 || data.products.length >= 500;
      const untouched = !waited || (!useInvoiceComposerStore.getState().selectedLedgerId && itemsRef.current.every((item) => item.productId === ''));
      if (seq !== draftSwitchRef.current) return;
      if (!restored || !untouched) {
        if (!restored) clearFormDraft(key, localDraftStorage());
        setDraftSettled(true);
        return;
      }
      if (fetchedLedger) setLedgers((current) => withLedger(current, fetchedLedger as Ledger));
      if (fetchedProducts.length > 0) adoptProducts(fetchedProducts);
      itemsRef.current = restored.items;
      setItems(restored.items);
      nextItemIdRef.current = restored.nextItemId;
      setNextItemId(restored.nextItemId);
      if (kind === 'purchase') setSupplierInvoiceNumber(restored.supplierInvoiceNumber);
      else setReferenceNotes(restored.referenceNotes);
      if (restored.invoiceDate) setInvoiceDate(restored.invoiceDate);
      if (isOfferKind(kind)) {
        setValidUntil(restoredValidUntil(restored, draftToday));
        validUntilEditedRef.current = restored.validUntil !== null;
      }
      if (restored.ledgerId) setSelectedLedgerId(restored.ledgerId);
      const snapshot = newInvoiceDraftSnapshot(newInvoiceDraftFrom({
        ledgerId: restored.ledgerId,
        items: restored.items,
        referenceNotes: restored.referenceNotes,
        invoiceDate: restored.invoiceDate ?? draftToday,
        supplierInvoiceNumber: restored.supplierInvoiceNumber,
        validUntil: restored.validUntil,
        today: draftToday,
      }, kind));
      /* The kept copy is left alone until the user changes something, so its time stays true. */
      draftSavedSnapshotRef.current = snapshot;
      setDraftSettled(true);
      /* Every time a kept draft fills the form, the notice shows (#870, step 4): a filled form with no notice looks like a saved bill. */
      setKeptNotice({ kind, savedAt: kept.savedAt, droppedItems: restored.droppedItems, customerDropped: restored.customerDropped, snapshot });
    }
  }

  /**
   * The Bill type is changing between Sales and Purchase (#870, step 2). The notice belongs
   * to one type, so it goes. With nothing real on screen the other type's kept bill comes
   * back (with its notice); with real input on screen nothing is restored or replaced, and
   * what is on screen becomes the new type's draft once it changes. The kept bill of the
   * type left stays as it is.
   *
   * Between an offer and a bill it is another composer (#1763): the form left is kept, the
   * form is cleared, and the destination's own kept draft comes back, or the form stays empty.
   * Returns whether the form was cleared.
   */
  function switchKeptDraft(to: DraftKind | null, announce = false): boolean {
    const from = draftKind;
    if (from === null || to === null || from === to || !draftOtherwiseEligible || !draftRestoreStartedRef.current) return false;
    draftSwitchRef.current += 1;
    flushDraft();
    setKeptNotice(null);
    const otherComposer = switchesComposer(from, to);
    if (otherComposer) {
      const isKept = () => draftIsKept(currentDraft, readFormDraft<NewInvoiceDraft>(draftKey, localDraftStorage())?.value);
      /* Lines carried from Sales to Purchase are not written until they change: write them before the form is cleared. */
      if (draftSettled && hasRealInput(currentDraft) && !isKept()) writeFormDraft(draftKey, currentDraft, localDraftStorage());
      /* Judged on what the browser really holds: with storage blocked nothing is said. */
      if (announce && isKept()) setKeptTypeLine({ from, companyId: activeCompanyId() });
    }
    if (otherComposer) clearComposerForm();
    /* What is on screen now, as the new type's draft: not written until it changes. */
    draftSavedSnapshotRef.current = newInvoiceDraftSnapshot(newInvoiceDraftFrom(otherComposer ? emptyDraftForm : draftFormState, to));
    const data = composerQuery.data;
    const key = draftKeyFor(to);
    if (!data || !key || (!otherComposer && !restoresOnSwitch(draftFormState, from))) return otherComposer;
    void restoreKeptDraft(to, key, data);
    return otherComposer;
  }

  /* Restore after the customers and items have loaded: before that every line would look deleted. */
  useEffect(() => {
    const data = composerQuery.data;
    if (draftRestoreStartedRef.current || !data || !draftKey) return;
    draftRestoreStartedRef.current = true;
    if (!draftEligible) return;
    void restoreKeptDraft(draftKind ?? 'sales', draftKey, composerQuery.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- decided once, when the lists and the user are known
  }, [composerQuery.data, draftKey, draftEligible]);

  /* Keep the form about 500 ms after the last change. A form with no real input clears the draft. */
  useEffect(() => {
    if (!draftEligible || !draftKey || !draftSettled) return undefined;
    if (currentDraftSnapshot === draftSavedSnapshotRef.current) {
      /* Back to what is kept: an edit made and undone within the 500 ms leaves nothing to write. */
      draftPendingRef.current = null;
      return undefined;
    }
    draftPendingRef.current = { key: draftKey, draft: currentDraft };
    const timer = window.setTimeout(() => {
      draftSavedSnapshotRef.current = currentDraftSnapshot;
      flushDraft();
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the snapshot stands for the draft
  }, [currentDraftSnapshot, draftEligible, draftKey, draftSettled]);
  /* Leaving within the 500 ms (a menu tap, a refresh) must not lose the last edit. */
  useEffect(() => {
    const onPageHide = () => flushDraft();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flushDraft();
    };
  }, []);

  /* The notice goes as soon as anything in the form changes, the Bill type included. */
  useEffect(() => {
    if (keptNotice && !keptNoticeStays(keptNotice.snapshot, currentDraftSnapshot, draftEligible)) setKeptNotice(null);
  }, [keptNotice, currentDraftSnapshot, draftEligible]);

  /** Empties the form on screen. Every kept draft stays as it is. */
  function clearComposerForm() {
    setSelectedLedgerId('');
    customerTextRef.current = '';
    setCustomerText('');
    resetInvoiceForm();
    setFreshStart((current) => current + 1);
  }

  function startFresh() {
    draftPendingRef.current = null;
    clearFormDraft(draftKey, localDraftStorage());
    setKeptNotice(null);
    clearComposerForm();
    draftSavedSnapshotRef.current = newInvoiceDraftSnapshot(newInvoiceDraftFrom(emptyDraftForm, draftKind ?? 'sales'));
    /* After the remount: the new Customer box only answers a request made after it exists. */
    window.setTimeout(() => setCustomerFocus((current) => ({ id: current.id + 1, open: false })), 0);
  }

  const billTypeRow = showBillTypeRow({
    urlPicksDocument: urlPicksType,
    voucherType,
    locked: composerLocked,
    changeChosen: billTypeChanged,
  });
  const documentName = composerDocumentName(voucherType);
  const conversionLedgerChanged = conversion !== null && Number(selectedLedgerId) !== conversion.invoice.ledger_id;
  const conversionSplitNotice = conversion
    ? conversionTaxSplitNotice({
      quotationInterstate: conversion.quotation_interstate_supply ?? false,
      lastBill: lastBillFound,
      ledgerId: selectedLedgerId,
      ledgerGst: selectedLedger?.gst,
      placeOfSupply,
      companyGst: company?.gst,
    })
    : null;
  const conversionShortfalls = conversion
    ? conversionLineShortfalls(conversion.invoice.items, items.map((item) => ({ productId: Number(item.productId), quantity: lineQuantity(item) })))
    : [];
  const challanNotes = challanConversion
    ? challanQuantityNotes(
      challanConversion.challan_items,
      items.map((item) => ({ productId: Number(item.productId), quantity: lineQuantity(item) })),
      products,
    )
    : [];
  const placeOfSupplyShown = placeOfSupplyMode({
    applies: takesPlaceOfSupply(voucherType) && Boolean(company?.gst?.trim()),
    ledgerId: selectedLedgerId,
    placeOfSupply,
    defaultPlaceOfSupply: resolvePlaceOfSupply(null, selectedLedgerId, company?.gst, selectedLedger?.gst),
    warning: placeOfSupplyWarning,
    changeOpened: placeOfSupplyChangeFor !== null && placeOfSupplyChangeFor === selectedLedgerId,
  });
  const isDefaultEntryTitle = isDefaultEntry({ editingInvoiceId, editingQuotation, conversion, challanConversion });
  const isNewSalesInvoice = !isQuote && voucherType === 'sales' && isDefaultEntryTitle;
  /* First bill only (#1706): beside Create invoice, unless a reason it can't
     be created yet is showing in the bar instead. */
  const showSubmitHint = showComposerSubmitHint({ isNewSalesInvoice, hasInvoice: companyHasInvoice, submitReason, hasProduct: Boolean(composerQuery.data) && products.length > 0 });
  const pickerItem = pickerItemId !== null ? items.find((item) => item.id === pickerItemId) ?? null : null;
  const pickerProduct = pickerItem ? findProduct(Number(pickerItem.productId)) : undefined;

  const composerOrderPlain = !urlPicksDocument && !composerLocked && !openedAsQuote;
  const { order: composerOrder, markTouched: markComposerTouched } = useComposerOrder({ plain: composerOrderPlain, hasInvoice: companyHasInvoice });
  /* First bill (#1800): Customer, Items, then Bill type and Invoice date. */
  const firstBillOrder = composerOrder === 'first-bill';
  /* The header goes with the order, so it does not move under a finger either. Quotations keep theirs. */
  const firstBillHeader = firstBillOrder && !isQuote;
  const noItemYet = Boolean(composerQuery.data) && products.length === 0;
  /* The buttons follow the first-bill facts, not the order: a form someone has touched keeps its order, but not a Create invoice that cannot work yet. */
  const createInvoiceQuiet = isNewSalesInvoice && isFirstRun(companyHasInvoice) && noItemYet;

  /* Bill type, Invoice date and the rest of the header, each built once. */
  const typeOptions = voucherTypeOptions({
    openedAsQuote,
    firstRunChange: billTypeChanged && isFirstRun(companyHasInvoice) && !urlPicksDocument && !composerLocked,
    allowOffers: !editingInvoiceId && !conversion && !challanConversion,
  });
  /* The name is the option's own in the list now on screen; a type the list does not offer (a composer opened as a quotation) cannot be gone back to, so nothing is said. */
  const keptTypeLabel = keptTypeLine && draftEligible && keptTypeLine.companyId === activeCompanyId()
    ? typeOptions.find((option) => option.value === keptTypeLine.from)?.label
    : undefined;
  const billTypeBlock = billTypeRow ? (
    <BillTypeRow onChange={() => setBillTypeChanged(true)} />
  ) : (
    <VoucherTypeSelect
      openedAsQuote={openedAsQuote}
      afterChange={billTypeChanged}
      keptLine={keptTypeLine && keptTypeLabel ? { kind: keptTypeLine.from, label: keptTypeLabel } : null}
      value={voucherType}
      disabled={composerLocked}
      onChange={(value) => changeVoucherType(value as ComposerVoucherType)}
    >
      {typeOptions.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </VoucherTypeSelect>
  );

  const customerBlock = (
    <div className="field">
      <label htmlFor="invoice-ledger">{counterparty.label}</label>
      <LedgerCombobox
        id="invoice-ledger"
        ledgers={ledgers}
        value={selectedLedgerId}
        onChange={(ledgerId, ledger) => (ledger ? pickCustomer(ledger) : setSelectedLedgerId(ledgerId))}
        required
        requiredMessage={counterparty.missingMessage}
        emptyPlaceholder={counterparty.emptyPlaceholder}
        keepEnabledWhenEmpty
        onCreateNew={openCustomerSheetFromBox}
        onOpenChange={setCustomerListOpen}
        noun={counterparty.noun}
        emptyHint={counterparty.firstHint}
        focusOnce={focusCustomer}
        focusRequest={customerFocus}
        onTextChange={changeCustomerText}
        onLeaveUnpicked={(text) => runAfterPress('customer', () => void checkTypedCustomer(text, true))}
        deferLeave={(fn) => runAfterPress('customer', fn)}
        onUnpick={unpickCustomer}
      />
      {selectedLedger?.gst ? <p className="field-hint composer-show-phone composer-ledger-gstin">GSTIN {selectedLedger.gst}</p> : null}
      {fieldErrors.errors['invoice-ledger'] && customerIssue ? (
        <CustomerNotice
          boxId="invoice-ledger"
          problem={customerIssue}
          noun={counterparty.noun}
          missingMessage={counterparty.missingMessage}
          onAdd={openCustomerSheetFromBox}
          onFocusBox={() => setCustomerFocus((current) => ({ id: current.id + 1, open: true }))}
        />
      ) : null}
      {composerQuery.data && ledgers.length === 0 && !customerListOpen ? <FirstCustomerHint /> : null}
      {placeOfSupplyShown === 'line' ? (
        <PlaceOfSupplyLine
          code={placeOfSupply}
          interstate={composerInterstateSupply}
          chargesGst={chargesGst}
          onChange={() => {
            setPlaceOfSupplyChangeFor(selectedLedgerId);
            setFocusTargetId('invoice-place-of-supply');
          }}
        />
      ) : null}
    </div>
  );

  const placeOfSupplyBlock = placeOfSupplyShown === 'field' ? (
    <PlaceOfSupplyField
      id="invoice-place-of-supply"
      value={placeOfSupply}
      onChange={(code) => {
        // A state picked by hand: no lookup still running may replace it, and the hint goes.
        lastPlaceLookupsRef.current.cancel();
        placeOfSupplyChoiceRef.current = { ledgerId: selectedLedgerId, code };
        setLastBillPlace(null);
        setPlaceOfSupplyChoice({ ledgerId: selectedLedgerId, code });
        // The field stays while it is in use, even when set back to the default.
        setPlaceOfSupplyChangeFor(selectedLedgerId);
      }}
      warning={placeOfSupplyWarning}
      hint={showsLastBillHint(lastBillPlace, placeOfSupplyChoice, selectedLedgerId) ? LAST_BILL_PLACE_OF_SUPPLY_HINT : null}
    />
  ) : null;

  const dateBlock = (
    <div className="field">
      <label htmlFor="invoice-date">{isQuote ? (voucherType === 'proforma' ? 'Proforma date' : 'Quotation date') : 'Invoice date'}</label>
      <input
        id="invoice-date"
        className="input"
        type="date"
        value={invoiceDate}
        onChange={(event) => changeDocumentDate(event.target.value)}
        required
      />
      <FieldError id="invoice-date" errors={fieldErrors.errors} />
      <FYDateWarning date={invoiceDate} outcome={`The ${documentName} will still be created.`} />
    </div>
  );

  const salesPersonBlock = salesPersonShown ? (
    <div className="field">
      <label htmlFor="invoice-sales-person">
        Sales person <span className="field-label__optional">(optional)</span>
      </label>
      <select
        id="invoice-sales-person"
        className="select"
        value={salesPerson.value}
        onChange={(event) => setSalesPersonPick(event.target.value)}
        aria-describedby={salesPerson.fromLastBill ? 'invoice-sales-person-hint' : undefined}
      >
        {salesPerson.options.map((option) => (
          <option key={option.value || 'none'} value={option.value}>{option.label}</option>
        ))}
      </select>
      {salesPerson.fromLastBill ? <small id="invoice-sales-person-hint" className="field-hint">{LAST_BILL_SALES_PERSON_HINT}</small> : null}
      {salesPersonsQuery.data && salesPerson.options.length === 1 ? (
        <small className="field-hint">
          {canManageSalesPersons(companyRole ?? userRole) ? (
            <>{noSalesPersonsHint(companyRole ?? userRole)} <Link className="link-button" to="/settings/sales-persons">Add them in Settings</Link></>
          ) : noSalesPersonsHint(companyRole ?? userRole)}
        </small>
      ) : null}
    </div>
  ) : null;

  const validUntilBlock = isQuote ? (
    <div className="field">
      <label htmlFor="quotation-valid-until">Valid until</label>
      <input
        id="quotation-valid-until"
        className="input"
        type="date"
        value={validUntil}
        min={invoiceDate || undefined}
        onChange={(event) => {
          validUntilEditedRef.current = true;
          setValidUntil(event.target.value);
        }}
      />
      <p className="muted-text" style={{ marginBottom: 0 }}>Leave blank if it does not expire.</p>
    </div>
  ) : null;

  const paymentBlock = voucherType === 'payment' ? (
    <div className="field-grid" key="payment">
      <div className="field">
        <label htmlFor="payment-account">Account</label>
        <select
          id="payment-account"
          className="select"
          value={selectedPaymentAccountId}
          onChange={(event) => setSelectedPaymentAccountId(event.target.value)}
        >
          <option value="">Unallocated</option>
          {companyAccounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.display_name} ({account.account_type})
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="payment-mode">Payment mode</label>
        <select
          id="payment-mode"
          className="select"
          value={paymentMode}
          onChange={(event) => setPaymentMode(event.target.value)}
        >
          <option value="cash">Cash</option>
          <option value="cheque">Cheque</option>
          <option value="upi">UPI</option>
          <option value="other">Other</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="payment-reference">Reference #</label>
        <input
          id="payment-reference"
          className="input"
          type="text"
          value={paymentReference}
          onChange={(event) => setPaymentReference(event.target.value)}
          placeholder="Cheque no. or UPI transaction ID"
        />
      </div>
      <div className="field">
        <label htmlFor="payment-amount">Amount</label>
        <input
          id="payment-amount"
          className="input"
          type="number"
          step="0.01"
          min="0.01"
          value={paymentAmount}
          onChange={(event) => setPaymentAmount(event.target.value)}
          placeholder="0.00"
          required
        />
        <FieldError id="payment-amount" errors={fieldErrors.errors} />
      </div>
    </div>
  ) : null;

  const linesBlock = voucherType !== 'payment' && voucherType !== 'receipt' ? (
    <div className="stack composer-lines" key="lines">
      {/* Only the price-entry mode is said here, and only when it is on (#1214):
          the checkbox and "Update stock" are under More options, and a new
          product is made from the picker's "+ Add new item". */}
      <div className="line-items__header">
        <p className="eyebrow" style={{ margin: 0 }}>Items</p>
        {taxInclusive && chargesGst ? (
          <PricesIncludeGstNote
            onChange={() => {
              openMoreOptions();
              setTaxInclusiveReveal((n) => n + 1);
            }}
          />
        ) : null}
      </div>
      {hasTrackedProducts ? (
        <ScanBar
          mode={voucherType === 'purchase' ? 'purchase' : 'sales'}
          onResolve={handleScanResolution}
          target={
            scanTargetEntry
              ? {
                  lineNumber: scanTargetEntry.index + 1,
                  productName: findProduct(Number(scanTargetEntry.item.productId))?.name ?? 'this line',
                }
              : null
          }
          inputRef={scanInputRef}
        />
      ) : null}
      {items.map((item, index) => {
        const selectedProduct = products.find((product) => product.id === Number(item.productId));
        const selectedUnit = selectedProduct?.unit || 'Pieces';
        const allowDecimalQuantity = Boolean(selectedProduct?.allow_decimal);
        const tracked = lineNeedsSerials(item, selectedProduct, { isQuote, unserialed: unserialedOnEdit });
        const quantityValue = tracked ? String(item.serials.length) : item.quantity;
        const unitPrice = item.unit_price ? Number(item.unit_price) : (selectedProduct?.price || 0);
        const gstRate = lineGstRateFor(item, selectedProduct);
        /* An old line whose item's rate changed since it was billed says so (#1390). */
        const rateChange = billedRateChange(item, selectedProduct);
        const { lineTotal } = computeLineTotal({
          unitPrice,
          quantity: Number(quantityValue || 0),
          gstRate,
          taxInclusive,
          discountType: item.discount_type,
          discountValue: lineFieldProblem(item, 'discount') ? undefined : Number(item.discount_value),
          interstateSupply: composerInterstateSupply,
        });
        /* Each message follows its own field: right under it on a phone, and
           in one row under the line's fields, column by column, on wider
           screens (styles.css, .line-item__error). */
        const itemBoxId = lineFieldId('product', item.id);
        /* The item box's text and "Add … as a new item" (#1297): a grey hint once the box
           is left with a name that isn't saved, the red error after a refused save. */
        const typedNotice = itemNotice(lineItemProblem(item), Boolean(fieldErrors.errors[itemBoxId]));
        const lineError = (field: LineField) => {
          if (field === 'product') {
            return typedNotice ? (
              <TypedItemNotice
                boxId={itemBoxId}
                notice={typedNotice}
                onAdd={() => openProductCreateFromLine(item.typedName?.trim() ?? '', item.id, sheetPriceFromLine(item, isSaleLike), true)}
                onFocusBox={() => document.getElementById(itemBoxId)?.focus()}
              />
            ) : null;
          }
          const kind = shownLineProblem(item, field);
          const whole = field === 'quantity' && kind === 'quantity-whole' ? problemProduct(item) : undefined;
          if (whole && fieldErrors.errors[lineFieldId(field, item.id)]) {
            const adminNote = wholeQuantityAdminNote(whole);
            const saving = allowingItemId === item.id;
            return (
              <div
                id={`${lineFieldId(field, item.id)}-error`}
                className="field-error field-error--block line-item__error line-item__error--quantity line-item__error--rich"
                role="alert"
              >
                <span>{fieldProblemMessage('quantity-whole', '', whole)}</span>
                {offersAllowDecimals(whole) ? (
                  <button
                    type="button"
                    className="link-button link-button--tap line-item__fix"
                    disabled={allowingItemId !== null}
                    onClick={() => void allowDecimalsFor(item)}
                  >
                    {saving ? 'Saving…' : 'Allow decimals for this product'}
                  </button>
                ) : null}
                {adminNote ? <span className="line-item__fix-note">{adminNote}</span> : null}
                {allowFailedItemId === item.id && !saving ? (
                  <span className="line-item__fix-note">Couldn&apos;t change the product. Try again, or change it in Catalogue.</span>
                ) : null}
              </div>
            );
          }
          if (field === 'quantity' && !kind && decimalsHint?.itemId === item.id && decimalsHint.productId === item.productId && selectedProduct?.allow_decimal) {
            return (
              <p className="field-hint line-item__error line-item__error--quantity line-item__error--rich" role="status">
                Decimals allowed for {decimalsHint.name}.
              </p>
            );
          }
          return (
            <FieldError
              id={lineFieldId(field, item.id)}
              errors={fieldErrors.errors}
              text={kind ? fieldProblemMessage(kind, '', whole, kind === 'discount-line' ? lineAmountText(item) : '', moneyLimitText) : null}
              className={`line-item__error line-item__error--${field}`}
            />
          );
        };
        const serialBlocked = serialBlockIds.includes(item.id);
        /* The Qty message (#1243) runs under Price, so a Price message moves down a row. */
        const qtyHelpShown = shownLineProblem(item, 'quantity') === 'quantity-whole'
          || (decimalsHint?.itemId === item.id && decimalsHint.productId === item.productId && Boolean(selectedProduct?.allow_decimal));
        /* Discount and description wait behind "+ Discount or note" (#1214),
           and show open on a line that already uses them, or when the
           last tap left them open (#1219). */
        const detailsInUse = lineHasDetails(item);
        const detailsOpen = lineDetailsOpen(item, lineDetails);
        /* A blank extra line (say, added with Enter) is dropped on save,
           so its item box is not required (#1219). */
        const droppedOnSave = lineDroppedOnSave(item, items, (entry) => Boolean(entry.typedName?.trim()));
        /* On wider screens that message runs under Qty and Price, so theirs move down a row. */
        const itemHelpShown = typedNotice !== null && typedNotice.problem.kind !== 'product';
        /* The billed-rate note runs under the item box and across to Amount on wider
           screens; while Qty or Price has a message under it, it keeps to the item's column. */
        const rateNoteNarrow = rateChange !== null
          && (qtyHelpShown || Boolean(shownLineProblem(item, 'quantity')) || Boolean(shownLineProblem(item, 'price')));

        const removeLineButton = (
          <button
            type="button"
            className="button button--danger button--icon"
            onClick={() => removeItem(item.id)}
            title={`Remove line item ${index + 1}`}
            aria-label={`Remove line item ${index + 1}`}
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        );

        /* Only one remove control is visible at any width. On phones it
           follows the item input in both the layout and tab order; wider
           screens keep the existing footer control and tab order. */
        return (
          <div
            key={item.id}
            id={`invoice-line-${item.id}`}
            className={`line-item composer-line${detailsOpen ? ' composer-line--open' : ''}${qtyHelpShown ? ' composer-line--qty-help' : ''}${itemHelpShown ? ' composer-line--item-help' : ''}${rateNoteNarrow ? ' composer-line--rate-narrow' : ''}`}
            data-flash={flashItemId === item.id ? 'on' : undefined}
            onKeyDown={(event) => handleLineKeyDown(event, index)}
          >
            <span className="composer-line__number" aria-hidden="true">{index + 1}</span>
            <div className="field composer-line__product">
              <label htmlFor={`invoice-product-${item.id}`} className="sr-only">Item {index + 1}</label>
              {index === 0 && composerQuery.data && products.length === 0 ? (
                <FirstItemButton id={`invoice-product-${item.id}`} primary={createInvoiceQuiet} onClick={() => openProductCreateFromLine('', item.id, sheetPriceFromLine(item, isSaleLike))} />
              ) : (
              <ProductCombobox
                id={`invoice-product-${item.id}`}
                products={products}
                value={item.productId}
                onChange={(_productId, newProduct, how) => pickLineProduct(item.id, newProduct, how === 'typed')}
                onQueryChange={(text) => setTypedName(item.id, text)}
                onUnpick={(previous) => unpickLine(item.id, previous)}
                /* A press on a control below the box ends first, so the hint can't move it away (#1373). */
                onLeaveUnpicked={(text) => runAfterPress(item.id, () => void checkTypedName(item.id, text, true))}
                /* "Pick one: …" is a 44px button under the box (4px gap); the list opens below it. */
                listOffset={typedNotice?.problem.kind === 'item-ambiguous' ? 48 : 0}
                onCreateNew={(name) => openProductCreateFromLine(name, item.id, sheetPriceFromLine(item, isSaleLike))}
                noun="item"
                placeholder="Search or add an item"
                required={!droppedOnSave}
              />
              )}
            </div>
            <div className="line-item__remove-phone">{removeLineButton}</div>
            {lineError('product')}
            {rateChange ? (
              <BilledRateNote boxId={itemBoxId} billed={rateChange.billed} current={rateChange.current} document={isQuote ? (voucherType === 'proforma' ? 'proforma' : 'quotation') : undefined} onUseCurrent={isQuote ? undefined : () => applyCurrentRate(item.id)} />
            ) : null}

            <div className="field composer-line__qty">
              <label htmlFor={`invoice-quantity-${item.id}`}>
                Qty ({selectedUnit})
                {tracked ? <Lock size={11} className="field__lock" aria-hidden="true" /> : null}
              </label>
              <input
                id={`invoice-quantity-${item.id}`}
                className="input"
                type="number"
                inputMode={allowDecimalQuantity ? 'decimal' : 'numeric'}
                enterKeyHint="next"
                min={allowDecimalQuantity ? '0.001' : '1'}
                step={allowDecimalQuantity ? '0.001' : '1'}
                max={allowDecimalQuantity ? '999999999.999' : '999999999'}
                value={quantityValue}
                disabled={tracked}
                title={tracked ? 'Quantity follows the serial numbers' : undefined}
                onChange={(event) => updateItem(item.id, 'quantity', event.target.value)}
                ref={(input) => input?.setCustomValidity(
                  lineFieldProblem(item, 'quantity') === 'line-amount-max'
                    ? fieldProblemMessage('line-amount-max', '', undefined, '', moneyLimitText) ?? ''
                    : '',
                )}
                required
              />
            </div>
            {lineError('quantity')}

            <div className="field composer-line__price">
              <label htmlFor={`invoice-price-${item.id}`}>{priceColumnLabel(taxInclusive)}</label>
              <input
                id={`invoice-price-${item.id}`}
                className="input"
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.01"
                min="0"
                value={item.unit_price}
                onChange={(event) => updateItem(item.id, 'unit_price', event.target.value)}
                placeholder={selectedProduct ? String(selectedProduct.price) : '0.00'}
                /* A blank price saves at the catalogue price, and at ₹0 when that is 0. */
                ref={(input) => input?.setCustomValidity(lineFieldProblem(item, 'price') === 'price-missing' ? 'Enter a price' : '')}
              />
            </div>
            {lineError('price')}

            {tracked ? (
              <div className="field field--full serial-line" data-blocked={serialBlocked && item.serials.length === 0 ? 'true' : undefined}>
                <SerialChips
                  value={item.serials}
                  onChange={(next) => setLineSerials(item.id, next)}
                  productId={Number(item.productId) || null}
                  mode={voucherType === 'purchase' ? 'purchase' : 'sales'}
                  idPrefix={`invoice-line-${item.id}`}
                  onPickFromStock={voucherType === 'sales' ? () => setPickerItemId(item.id) : undefined}
                />
                {item.serials.length === 0 ? (
                  <div
                    className={serialBlocked ? 'form-error stock-shortage' : 'field-warning field-warning--action'}
                    role={serialBlocked ? 'alert' : 'status'}
                  >
                    {voucherType === 'purchase' ? (
                      <span>This product is serial tracked — scan or add at least one serial before saving.</span>
                    ) : (
                      <>
                        <span>Add a serial number to bill this product. Not in stock yet? Add the serials to stock first.</span>
                        <button
                          type="button"
                          className="button button--ghost button--small serial-line__stock-action"
                          onClick={() => openStockUpdateModal({ productId: Number(item.productId), quantity: 1 })}
                        >
                          <Boxes size={15} aria-hidden="true" />
                          Add serials to stock
                        </button>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="line-item__footer">
              <LineDetailsToggle
                lineNumber={index + 1}
                open={detailsOpen}
                inUse={detailsInUse}
                controls={`item-disc-value-${item.id}`}
                onToggle={() => setLineDetailsOpen(item.id, !detailsOpen)}
              />
              {/* The rate only: CGST + SGST or IGST is said on the place-of-supply
                  line and in the totals (#1214). "GST 5%" over the amount on a
                  phone, a GST and an Amount column wider (#1219). */}
              <div className="line-item__price">
                {selectedProduct && chargesGst ? (
                  <span className="line-item__gst">{lineGstLabel(gstRate)}</span>
                ) : null}
                <span className="line-item__amount">
                  <span className="line-item__label">Amount</span> <strong>{formatCurrency(lineTotal, activeCurrencyCode)}</strong>
                </span>
              </div>
              {removeLineButton}
            </div>

            {detailsOpen ? (
              <>
                <div className="field line-item__discount">
                  <label htmlFor={`item-disc-value-${item.id}`}>Discount</label>
                  <div className="line-item__discount-modes">
                    <input
                      id={`item-disc-pct-${item.id}`}
                      type="radio"
                      name={`item-disc-type-${item.id}`}
                      value="percentage"
                      checked={item.discount_type === 'percentage'}
                      onChange={() => updateItem(item.id, 'discount_type', 'percentage')}
                    />
                    <label htmlFor={`item-disc-pct-${item.id}`}>%</label>
                    <input
                      id={`item-disc-net-${item.id}`}
                      type="radio"
                      name={`item-disc-type-${item.id}`}
                      value="net"
                      checked={item.discount_type === 'net'}
                      onChange={() => updateItem(item.id, 'discount_type', 'net')}
                    />
                    <label htmlFor={`item-disc-net-${item.id}`}>Flat</label>
                  </div>
                  <input
                    id={`item-disc-value-${item.id}`}
                    className="input"
                    type="number"
                    inputMode="decimal"
                    enterKeyHint="next"
                    step="0.01"
                    min="0"
                    max={item.discount_type === 'percentage' ? '100' : undefined}
                    value={item.discount_value}
                    onChange={(event) => {
                      keepLineDetailsOpen(item.id);
                      updateItem(item.id, 'discount_value', event.target.value);
                    }}
                    placeholder="0"
                    /* A flat amount over the line is refused on save, like a missing price. */
                    ref={(input) => input?.setCustomValidity(lineFieldProblem(item, 'discount') === 'discount-line' ? `Discount can't be more than the line amount (${lineAmountText(item)})` : '')}
                  />
                </div>
                {lineError('discount')}
                <div className="field field--full composer-line__description">
                  <label htmlFor={`invoice-description-${item.id}`}>Description (optional)</label>
                  {/* One row, resizable: an optional note used to open at two rows and
                      take up more of the line item than the fields that price it. */}
                  <textarea
                    id={`invoice-description-${item.id}`}
                    className="input"
                    rows={1}
                    value={item.description}
                    onChange={(event) => {
                      keepLineDetailsOpen(item.id);
                      updateItem(item.id, 'description', event.target.value);
                    }}
                    placeholder={tracked ? 'Condition, box number, or item notes' : 'Serial number, batch code, or item notes'}
                  />
                </div>
              </>
            ) : null}
          </div>
        );
      })}
      {/* Right under the last line (#1214), not below the totals. */}
      <button
        type="button"
        className="button button--ghost composer-add-line"
        onClick={addItem}
        disabled={products.length === 0}
        title="Add line item"
        aria-label="Add line item"
      >
        <Plus size={14} aria-hidden="true" />
        Add line item
      </button>
    </div>
  ) : null;

  const topBlocks = firstBillOrder
    ? [
      <div key="header" className="field-grid">{customerBlock}{placeOfSupplyBlock}</div>,
      linesBlock,
      <div key="bill-type" className="field-grid composer-bill-type">{billTypeBlock}{dateBlock}{salesPersonBlock}{validUntilBlock}</div>,
      paymentBlock,
    ]
    : [
      <div key="bill-type" className="field-grid composer-bill-type">{billTypeBlock}</div>,
      <div key="header" className={`field-grid${salesPersonShown ? ' composer-header--sales-person' : ''}`}>{customerBlock}{placeOfSupplyBlock}{dateBlock}{salesPersonBlock}{validUntilBlock}</div>,
      paymentBlock,
      linesBlock,
    ];

  return (
    <div className="page-grid invoice-composer-page">
      <section className="page-hero">
        <div>
          <p className="eyebrow composer-hide-phone">{isQuote ? 'Quotations' : 'Invoices'}</p>
          <h1 className="page-title">{isQuote ? (voucherType === 'proforma' ? 'Proforma composer' : 'Quotation composer') : 'Invoice composer'}</h1>
          {/* First bill (#1800): the line under the card says what to do, and nothing is saved yet to open. */}
          {firstBillHeader ? null : (
            <p className="section-copy composer-hide-phone">
              {isQuote
                ? 'An offer, not a tax invoice. Saving this moves no stock and reaches no report.'
                : 'Pick who you are billing, add the items they bought, and save. Prices and tax come from your product list.'}
            </p>
          )}
          {firstBillHeader ? null : (
            <Link className="button button--ghost composer-saved-link" to={savedDocumentsRoute(isQuote)}>
              {savedDocumentsLabel(isQuote)}
            </Link>
          )}
        </div>
        {firstBillHeader ? null : <ComposerInvoiceCount voucherType={voucherType} total={invoiceTotal} />}
      </section>

      {/* Bills due to repeat (#1225): one line to the card in Invoice Feed. Not while
          editing or while one of them is already open here. */}
      {dueToRepeatCount > 0 && !isQuote && !editingInvoiceId && !repeatSource ? (
        <Link className="link-button link-button--tap composer-repeat-link" to={`/invoices-view#${DUE_CARD_ID}`}>
          <Repeat size={16} aria-hidden="true" />
          {composerDueLink(dueToRepeatCount)}
        </Link>
      ) : null}

      <StatusToasts
        error={feedbackError || error}
        success={success || feedbackSuccess}
        successDurationMs={(success || feedbackSuccess).includes('⚠️') ? 10_000 : undefined}
        onClearError={() => {
          setError('');
          clearFeedbackError();
        }}
        onClearSuccess={() => {
          setSuccess('');
          clearFeedbackSuccess();
        }}
      />

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          {isDefaultEntryTitle ? null : (
            <div className="panel__header">
              <div>
                <p className="eyebrow">Create {documentName}</p>
                <h2 className="nav-panel__title">
                  {editingInvoiceId ? editingInvoiceTitle(editingInvoiceId, editingInvoiceNumber)
                    : editingQuotation ? `Editing ${editingQuotation.quotation_number}`
                      : conversion ? `Converting ${conversion.quotation_number}`
                        : `Converting ${challanConversion?.challan_number ?? ''}`}
                </h2>
              </div>
              <div className="button-row composer-hide-phone" style={{ justifyContent: 'flex-end' }}>
                <div className="status-chip">Projected total {formatCurrency(projectedTotalAmount, activeCurrencyCode)}</div>
              </div>
            </div>
          )}

          <p className="muted-text composer-billing-line" data-testid="composer-billing-line">{billingAsLine(company?.name, company?.gst)}</p>

          {voucherType === 'purchase' && isComposition(company) ? (
            <p className="scheme-note scheme-note--info composer-scheme-note" role="note" data-testid="composer-no-itc">
              <span>
                Composition scheme: record the supplier&apos;s GST as billed, but it is <strong>not input tax credit</strong>.
                It is part of the cost of the purchase and is never set off against your CMP-08 tax (section 10(4)).
              </span>
            </p>
          ) : null}
          {!chargesGst ? (
            <p className="scheme-note composer-scheme-note" role="note" data-testid="composer-bill-of-supply">
              <span>
                <strong>{isBillOfSupply ? BILL_OF_SUPPLY : 'Composition scheme'}:</strong> no GST is charged.
              </span>
            </p>
          ) : null}
          {interstateBillWarning ? (
            <p className="field-warning" role="alert" data-testid="composer-interstate-bill-of-supply">
              {interstateBillWarning}
            </p>
          ) : null}

          {repeatAlreadyMade ? (
            <div className="repeat-notice repeat-notice--error" role="alert" data-testid="repeat-already-made">
              <p className="repeat-notice__body">{repeatAlreadyMade}</p>
              <Link className="link-button link-button--tap" to={`/invoices-view#${DUE_CARD_ID}`}>Open Invoice Feed →</Link>
            </div>
          ) : null}

          {repeatSource ? (() => {
            const notice = repeatNotice(repeatSource, repeatDay);
            return (
              <div className="repeat-notice" role="status" data-testid="repeat-notice">
                <p className="repeat-notice__title">
                  <Repeat size={16} aria-hidden="true" />
                  {notice.title}
                </p>
                <p className="repeat-notice__body">
                  {notice.before}<strong>{notice.action}</strong>{notice.after}
                </p>
              </div>
            );
          })() : null}

          {keptNotice && draftEligible && keptNotice.kind === draftKind ? (
            <KeptDraftNotice
              title={keptNoticeTitle(keptNotice.kind)}
              savedAt={keptNotice.savedAt}
              saveLabel={`Create ${documentName}`}
              droppedItems={keptNotice.droppedItems}
              customerDropped={keptNotice.customerDropped}
              onStartFresh={startFresh}
            />
          ) : null}

          <ComposerNextStep
            isNewSalesInvoice={isNewSalesInvoice}
            ledgerChosen={Boolean(selectedLedgerId)}
            productChosen={Boolean(items[0]?.productId)}
            showFirstItemHint={noItemYet}
          />

          {alreadyConverted ? (
            <div className="summary-box" data-testid="quotation-already-converted">
              <p className="eyebrow">Already invoiced</p>
              <p>{alreadyConverted.message}</p>
              {alreadyConverted.invoiceNumber ? (
                <Link to={`/invoices-view?search=${encodeURIComponent(alreadyConverted.invoiceNumber)}`}>Open invoice</Link>
              ) : null}
            </div>
          ) : null}

          {conversion ? (
            <div className="summary-box" data-testid="quotation-conversion-banner">
              <p className="eyebrow">Creating a tax invoice from {conversion.quotation_number}</p>
              <p className="muted-text">
                Review it, scan any serials and save. This takes stock out, uses the next invoice number and closes the {conversion.document_type === 'proforma' ? 'proforma' : 'quotation'}.
              </p>
              {conversionSplitNotice ? (
                <p className="muted-text conversion-tax-split-notice" data-testid="quotation-conversion-tax-split">{conversionSplitNotice}</p>
              ) : null}
              {conversionOutOfDate ? (
                <div data-testid="quotation-conversion-out-of-date">
                  <p className="field-warning" data-warning="quotation_changed">
                    ⚠️ {conversion.quotation_number} was changed after this was opened, so it cannot be saved from here. Loading the latest version replaces what is on this form.
                  </p>
                  <button type="button" className="button button--secondary" onClick={() => void reloadConversion(conversion.quotation_id)}>
                    Load the latest version
                  </button>
                </div>
              ) : null}
              {/* A discount lowered to the subtotal is said in the copy note under the totals (#1154). */}
              {conversion.warnings.filter((warning) => warning.code !== 'discount_capped' && warning.code !== 'price_changed' && showsServerTaxSplitWarning(warning.code, composerInterstateSupply, conversion.quotation_interstate_supply)).map((warning) => (
                <p key={`${warning.code}-${warning.message}`} className="field-warning" data-warning={warning.code}>
                  ⚠️ {warning.message}
                </p>
              ))}
              {conversionShortfalls.map((line) => (
                <p key={line.productId} className="field-warning" data-warning="quantity_reduced">
                  ⚠️ {findProduct(line.productId)?.name ?? `Product ${line.productId}`}: {line.onInvoice} of {line.quoted} on this invoice. The rest will not stay open on the {conversion.document_type === 'proforma' ? 'proforma' : 'quotation'}.
                </p>
              ))}
              {conversionLedgerChanged ? (
                <p className="field-warning" data-warning="ledger_changed">
                  ⚠️ This invoice is going to a different ledger than the one it was quoted to.
                </p>
              ) : null}
              {conversion.warnings.filter((warning) => warning.code === 'price_changed').map((warning) => (
                <p key={warning.message} className="field-hint" data-warning="price_changed">
                  {warning.message}
                </p>
              ))}
            </div>
          ) : null}

          {challanAlreadyInvoiced ? (
            <div className="summary-box" data-testid="challan-already-invoiced">
              <p className="eyebrow">Already invoiced</p>
              <p>{challanAlreadyInvoiced.message}</p>
              {challanAlreadyInvoiced.invoiceNumber ? (
                <Link to={`/invoices-view?search=${encodeURIComponent(challanAlreadyInvoiced.invoiceNumber)}`}>Open invoice</Link>
              ) : null}
            </div>
          ) : null}

          {challanConversion ? (
            <div className="summary-box" data-testid="challan-conversion-banner">
              <p className="eyebrow">Creating a tax invoice from delivery challan {challanReferenceText(challanConversion.challan_number, challanConversion.challan_date)}</p>
              <p className="muted-text">
                Review it and save. The challan&apos;s goods are already out of stock, so only quantity changes move stock now. Saving marks the challan as invoiced.
              </p>
              {challanConversionOutOfDate ? (
                <div data-testid="challan-conversion-out-of-date">
                  <p className="field-warning" data-warning="challan_changed">
                    ⚠️ {challanConversion.challan_number} was changed after this was opened, so it cannot be saved from here. Loading the latest version replaces what is on this form.
                  </p>
                  <button type="button" className="button button--secondary" onClick={() => void reloadChallanConversion(challanConversion.challan_id)}>
                    Load latest version
                  </button>
                </div>
              ) : null}
              {challanConversion.warnings.map((warning) => (
                <p key={`${warning.code}-${warning.message}`} className="field-warning" data-warning={warning.code}>
                  ⚠️ {warning.message}
                </p>
              ))}
              {challanNotes.map((note) => (
                <p key={note.productId} className="field-warning" data-testid="challan-quantity-note">⚠️ {note.message}</p>
              ))}
            </div>
          ) : null}

          {editingInvoiceId && editingFromChallan ? (
            <p className="muted-text" data-testid="invoice-from-challan-note">
              Made from delivery challan {editingFromChallan}. Saving moves stock only by what you change here.
            </p>
          ) : null}

          {editingQuotation?.status === 'accepted' ? (
            <p className="field-warning" data-testid="quotation-accepted-edit-warning">
              ⚠️ The customer accepted this version. Editing keeps it marked accepted, so reopen it first if they need to agree to the changes.
            </p>
          ) : null}

          <form key={freshStart} ref={composerFormRef} className="stack" noValidate onSubmit={handleSubmitInvoice} onInvalidCapture={fieldErrors.onInvalidCapture} onPointerDownCapture={markComposerTouched} onKeyDownCapture={markComposerTouched} onInput={markComposerTouched}>
            {/* Each block is built once and placed in one of two spots (#1800). The top
                blocks carry keys, so a different order moves them instead of remounting. */}
            {topBlocks}

            {/* TCS sits by the line items, not under Advanced options: a company that
                has switched TCS on must see it on every sales invoice and quotation. */}
            {tcsVisible ? (
              <div className="field-grid" data-testid="tcs-block">
                <TcsFields
                  idPrefix="invoice"
                  form={tcsForm}
                  onChange={(next) => { setTcsNotice(''); setTcsForm(next); }}
                  sections={tcsSections}
                  section={tcsSection}
                  buyer={selectedLedger}
                  previewAmount={tcsPreviewAmount}
                  currencyCode={activeCurrencyCode}
                  notice={tcsNotice}
                  totalAmount={projectedTotalAmount}
                  invoiceValue={projectedTotalAmount - (tcsPreviewAmount ?? 0)}
                />
              </div>
            ) : null}

            {stockShortage ? (
              <div ref={stockShortageRef} className="form-error stock-shortage" role="alert" data-testid="stock-shortage">
                <p style={{ margin: 0 }}>
                  Only {stockShortage.available} {stockShortage.productName} in stock. This bill needs {stockShortage.required}.
                </p>
                <p style={{ margin: 0 }}>
                  Your bill stays as you filled it in. Add the stock, then tap {editingInvoiceId ? 'Update invoice' : 'Create invoice'} again.
                </p>
                <button
                  ref={stockShortageButtonRef}
                  type="button"
                  className="button button--secondary"
                  style={{ minHeight: '44px' }}
                  data-tour="add-stock"
                  onClick={() => {
                    setError('');
                    openStockUpdateModal({ productId: stockShortage.productId, quantity: missingQuantity(stockShortage) });
                  }}
                >
                  <Boxes size={15} aria-hidden="true" />
                  Add stock for {stockShortage.productName}
                </button>
                <p className="muted-text" style={{ margin: 0, fontSize: '0.82rem' }}>
                  Don&apos;t count stock for this item? Turn off &quot;Maintain inventory&quot; in Products &amp; Stock.
                </p>
              </div>
            ) : null}

            {hasTotalsBlock ? (
              <ComposerTotals
                mode={discountMode}
                currencyCode={activeCurrencyCode}
                subtotal={billSubtotal}
                discount={{
                  open: billDiscountOpen || invoiceDiscountValue.trim() !== '',
                  type: invoiceDiscountType,
                  value: invoiceDiscountValue,
                  amount: billDiscountShown,
                  invalid: billProblem !== null,
                  validity: billProblem ? (fieldProblemMessage(billProblem, billSubtotalText) ?? 'Check the discount') : '',
                  error: (
                    <FieldError
                      id={BILL_DISCOUNT_ID}
                      errors={fieldErrors.errors}
                      text={billProblem ? fieldProblemMessage(billProblem, billSubtotalText) : null}
                    />
                  ),
                  onOpen: openBillDiscount,
                  onTypeChange: (type) => {
                    setInvoiceDiscountType(type);
                    updateInvoiceComposerPrefs({ invoiceDiscountType: type });
                  },
                  onValueChange: (value) => {
                    setInvoiceDiscountValue(value);
                    // Typed over: the copy's discount is no longer the one the note names.
                    setCopiedAfterGst((current) => (current?.cut ? { ...current, cut: null } : current));
                  },
                  inputRef: billDiscountInputRef,
                }}
                taxableAmount={totals.taxableAmount}
                gstRows={!chargesGst
                  ? []
                  : composerInterstateSupply
                  ? [{ label: 'IGST', amount: gstHeads(totals.taxAmount, true).igstAmount }]
                  : [
                    { label: 'CGST', amount: gstHeads(totals.taxAmount, false).cgstAmount },
                    { label: 'SGST', amount: gstHeads(totals.taxAmount, false).sgstAmount },
                  ]}
                tcs={tcsSection && tcsPreviewAmount !== undefined
                  ? { label: tcsLabel(effectiveTcsRate(tcsForm, tcsSection, selectedLedger), tcsSection.section_ref), amount: tcsPreviewAmount }
                  : null}
                roundOff={applyRoundOff ? roundOffPreviewAmount : null}
                total={projectedTotalAmount}
                hint={discountMode === 'before_tax' && !billProblem && billDiscountShown > 0
                  ? billDiscountHint(totalLines.map((line) => line.gstRate))
                  : null}
                note={savedAfterGst ? {
                  text: oldDocumentNote(isQuote ? 'quotation' : 'invoice', discountMode === 'before_tax', {
                    from: formatCurrency(afterGstTotal, activeCurrencyCode),
                    to: formatCurrency(beforeGstTotal, activeCurrencyCode),
                  }),
                  action: discountMode === 'after_tax'
                    ? { label: 'Take the discount before GST instead', onClick: () => setDiscountMode('before_tax') }
                    : { label: 'Keep it after GST', onClick: () => setDiscountMode('after_tax') },
                } : copiedAfterGst && discountMode === 'before_tax' ? {
                  text: copiedDocumentNote(
                    copiedAfterGst.source,
                    formatCurrency(copiedAfterGst.total, activeCurrencyCode),
                    formatCurrency(projectedTotalAmount, activeCurrencyCode),
                    copiedAfterGst.cut ? {
                      was: formatCurrency(copiedAfterGst.cut.was, activeCurrencyCode),
                      now: formatCurrency(copiedAfterGst.cut.now, activeCurrencyCode),
                    } : undefined,
                  ),
                } : null}
              />
            ) : null}

            {/* More options (#1214, was "Advanced options"): a disclosure, remembered
                like the old checkbox. TCS stays by the items: a TCS company must see it. */}
            {hasTotalsBlock ? (
            <div className="stack composer-more-options">
              <MoreOptionsToggle open={showMoreOptions} hint={moreOptionsHint} onToggle={() => setMoreOptionsOpen(!showMoreOptions)} />

              {showMoreOptions ? (
              <div className="stack composer-more-options__body" id={MORE_OPTIONS_ID}>
                <div className="field-grid">
                  {!isQuote ? (
                    <>
                      <div className="field">
                        <label htmlFor="invoice-due-mode">Due date</label>
                        <select
                          id="invoice-due-mode"
                          className="select"
                          value={dueDateMode}
                          onChange={(event) => {
                            const mode = event.target.value as DueDateMode;
                            setDueDateMode(mode);
                            updateInvoiceComposerPrefs({ dueDateMode: mode });
                          }}
                        >
                          <option value="none">Due on the invoice date</option>
                          <option value="exact">Choose exact date</option>
                          <option value="days">Set days from invoice date</option>
                        </select>
                      </div>

                      {dueDateMode === 'exact' ? (
                        <div className="field">
                          <label htmlFor="invoice-due-date">Exact due date</label>
                          <input
                            id="invoice-due-date"
                            className="input"
                            type="date"
                            value={dueDate}
                            min={invoiceDate || undefined}
                            onChange={(event) => setDueDate(event.target.value)}
                          />
                        </div>
                      ) : null}

                      {dueDateMode === 'days' ? (
                        <div className="field">
                          <label htmlFor="invoice-due-days">Days from invoice date</label>
                          <input
                            id="invoice-due-days"
                            className="input"
                            type="number"
                            min="0"
                            max="9999"
                            step="1"
                            value={dueDateDays}
                            onChange={(event) => {
                              setDueDateDays(event.target.value);
                              updateInvoiceComposerPrefs({ dueDateDays: event.target.value });
                            }}
                            placeholder="0"
                          />
                        </div>
                      ) : null}

                      {dueDateMode !== 'none' ? (
                        <div className="field" style={{ gridColumn: '1 / -1' }}>
                          <p className="muted-text" style={{ margin: 0 }}>
                            {resolvedDueDate
                              ? `Resolved due date: ${formatInvoiceDateLabel(resolvedDueDate)}`
                              : 'Select a valid due date or enter the number of days from the invoice date.'}
                          </p>
                        </div>
                      ) : null}
                    </>
                  ) : null}

                  {voucherType === 'purchase' ? (
                    <div className="field">
                      <label htmlFor="invoice-supplier-ref">Supplier Invoice #</label>
                      <input
                        id="invoice-supplier-ref"
                        className="input"
                        type="text"
                        value={supplierInvoiceNumber}
                        onChange={(event) => setSupplierInvoiceNumber(event.target.value)}
                        placeholder="Supplier's invoice number"
                      />
                    </div>
                  ) : null}

                  {isSaleLike ? (
                    <div className="field">
                      <label htmlFor="invoice-reference-notes">Reference Notes</label>
                      <input
                        id="invoice-reference-notes"
                        className="input"
                        type="text"
                        value={referenceNotes}
                        onChange={(event) => setReferenceNotes(event.target.value)}
                        placeholder="PO number or customer reference"
                      />
                      <p className="muted-text" style={{ marginBottom: 0 }}>
                        Optional: include PO number or any customer-provided reference.
                      </p>
                    </div>
                  ) : null}

                  {isSaleLike ? (
                    <div className="field" style={{ gridColumn: '1 / -1' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                        <input
                          id="invoice-shipping-same"
                          type="checkbox"
                          checked={shippingSameAsBilling}
                          onChange={(e) => {
                            setShippingSameAsBilling(e.target.checked);
                            if (e.target.checked) {
                              setSelectedShippingAddressId(null);
                              setNewShippingLabel('');
                              setNewShippingAddress('');
                            }
                          }}
                        />
                        <label htmlFor="invoice-shipping-same" style={{ marginBottom: 0, cursor: 'pointer' }}>
                          Shipping address same as billing address
                        </label>
                      </div>

                      {!shippingSameAsBilling ? (
                        <div className="stack" style={{ gap: '8px', paddingLeft: '0' }}>
                          {ledgerAddresses.length > 0 ? (
                            <div className="field" style={{ marginBottom: 0 }}>
                              <label htmlFor="invoice-shipping-select">Saved addresses</label>
                              <select
                                id="invoice-shipping-select"
                                className="select"
                                value={selectedShippingAddressId ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '') {
                                    setSelectedShippingAddressId(null);
                                  } else if (val === '__new__') {
                                    setSelectedShippingAddressId(null);
                                    setNewShippingLabel('');
                                    setNewShippingAddress('');
                                  } else {
                                    const id = Number(val);
                                    setSelectedShippingAddressId(id);
                                    const found = ledgerAddresses.find((a) => a.id === id);
                                    if (found) {
                                      setNewShippingLabel(found.label);
                                      setNewShippingAddress(found.address);
                                    }
                                  }
                                }}
                              >
                                <option value="">-- Select saved address --</option>
                                {ledgerAddresses.map((addr) => (
                                  <option key={addr.id} value={addr.id}>
                                    {addr.label} — {addr.address.slice(0, 50)}{addr.address.length > 50 ? '…' : ''}
                                  </option>
                                ))}
                                <option value="__new__">+ Enter new address</option>
                              </select>
                            </div>
                          ) : null}

                          {(selectedShippingAddressId === null) ? (
                            <>
                              <div className="field" style={{ marginBottom: 0 }}>
                                <label htmlFor="invoice-shipping-label">Address label</label>
                                <input
                                  id="invoice-shipping-label"
                                  className="input"
                                  type="text"
                                  value={newShippingLabel}
                                  onChange={(e) => setNewShippingLabel(e.target.value)}
                                  placeholder="e.g. Warehouse, Site A"
                                />
                              </div>
                              <div className="field" style={{ marginBottom: 0 }}>
                                <label htmlFor="invoice-shipping-address">Shipping address</label>
                                <textarea
                                  id="invoice-shipping-address"
                                  className="input"
                                  rows={3}
                                  value={newShippingAddress}
                                  onChange={(e) => setNewShippingAddress(e.target.value)}
                                  placeholder="Full shipping / delivery address"
                                />
                                <p className="muted-text" style={{ marginBottom: 0 }}>
                                  This address will be saved to the ledger for future use.
                                </p>
                              </div>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {repeatApplies ? (
                  <RepeatControl
                    checked={repeatOn}
                    serialLines={repeatSerialLines}
                    day={repeatDay}
                    until={repeatUntil}
                    untilMin={repeatUntilMin}
                    untilError={repeatUntilError}
                    onCheckedChange={setRepeatOn}
                    onDayChange={setRepeatDayPicked}
                    onUntilChange={setRepeatUntil}
                  />
                ) : null}

                <div className="stack" style={{ gap: '8px' }}>
                  <div className="field" style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: 0 }}>
                    <input
                      id="invoice-apply-round-off"
                      type="checkbox"
                      checked={applyRoundOff}
                      onChange={(event) => {
                        setApplyRoundOff(event.target.checked);
                        updateInvoiceComposerPrefs({ applyRoundOff: event.target.checked });
                      }}
                    />
                    <label htmlFor="invoice-apply-round-off" style={{ marginBottom: 0, cursor: 'pointer' }}>Apply round off</label>
                  </div>
                  {applyRoundOff ? (
                    <p className="muted-text" style={{ marginTop: 0 }}>
                      Round off: {formatCurrency(roundOffPreviewAmount, activeCurrencyCode)} · Adjusted total: {formatCurrency(projectedTotalAmount, activeCurrencyCode)}
                    </p>
                  ) : null}
                </div>

                {chargesGst ? <TaxInclusiveToggle
                  id="invoice-tax-inclusive"
                  checked={taxInclusive}
                  onChange={(checked) => {
                    setTaxInclusive(checked);
                    updateInvoiceComposerPrefs({ taxInclusive: checked });
                  }}
                  example={firstLineGstExample}
                  rowClassName="composer-setting-target"
                /> : null}

                {showsStockQuickAction(voucherType) ? (
                  <button type="button" className="link-button link-button--tap composer-more-options__stock" onClick={() => openStockUpdateModal()}>
                    <Boxes size={15} aria-hidden="true" />
                    Update stock
                  </button>
                ) : null}
              </div>
              ) : null}
            </div>
            ) : null}

            <div className="button-row">
              {editingInvoiceId ? (
                <button type="button" className="link-button link-button--tap composer-cancel" onClick={resetInvoiceForm} title="Cancel invoice edit" aria-label="Cancel invoice edit">
                  Cancel edit
                </button>
              ) : null}
              {editingQuotation || conversion || challanConversion ? (
                <button
                  type="button"
                  className="link-button link-button--tap composer-cancel"
                  onClick={() => {
                    resetInvoiceForm();
                    clearQuotationParams();
                    setOpenedAsQuote(false);
                    setVoucherType('sales');
                  }}
                >
                  {conversion || challanConversion ? 'Cancel conversion' : 'Cancel edit'}
                </button>
              ) : null}
              <div className="composer-submit" ref={composerBarRef}>
                <ComposerSubmitHint isNewSalesInvoice={isNewSalesInvoice} hasInvoice={companyHasInvoice} submitReason={submitReason} hasProduct={Boolean(composerQuery.data) && products.length > 0} />
                {/* Tapping the strip goes back to the first problem. The fields keep their
                    own messages, so it needs no keyboard stop of its own. */}
                {submitReason ? <p className="form-error composer-submit__reason" role="alert" onClick={revealFirstProblem}>{submitReason}</p> : null}
                <span className="composer-submit__total">{totalBarLabel(formatCurrency(projectedTotalAmount, activeCurrencyCode))}</span>
              {voucherType === 'payment' ? (
                <button className="button button--primary" disabled={submitting} title="Create payment voucher" aria-label="Create payment voucher">
                  {submitting ? 'Creating payment...' : 'Create payment voucher'}
                </button>
              ) : voucherType === 'receipt' ? (
                <button className="button button--primary" title="Record receipt" aria-label="Record receipt">
                  Record receipt
                </button>
              ) : isQuote ? (
                <button className="button button--primary" disabled={submitting}>
                  {submitting ? 'Saving...' : `${editingQuotation ? 'Update' : 'Create'} ${documentName}`}
                </button>
              ) : (
                <button data-tour="create-invoice" className={createInvoiceQuiet ? 'button button--ghost' : 'button button--primary'} disabled={submitting} title={editingInvoiceId ? 'Update invoice' : 'Create invoice'} aria-label={editingInvoiceId ? 'Update invoice' : 'Create invoice'} aria-describedby={showSubmitHint ? COMPOSER_SUBMIT_HINT_ID : undefined}>
                  {submitting ? (editingInvoiceId ? 'Updating invoice...' : 'Creating invoice...') : editingInvoiceId ? 'Update invoice' : 'Create invoice'}
                </button>
              )}
              </div>
            </div>
          </form>
        </article>

      </section>

      <LedgerQuickCreateModal voucherType={voucherType} />

      {previewInvoice ? (
        <InvoicePreview
          invoice={previewInvoice}
          onClose={() => setPreviewInvoice(null)}
          onError={(msg) => setError(msg)}
          onSuccess={setSuccess}
          onPaymentRecorded={(message) => {
            setSuccess(message);
            refreshInvoicesAfterMutation();
          }}
        />
      ) : null}

      {previewQuotation ? (
        <QuotationPreview
          quotation={previewQuotation}
          onClose={() => setPreviewQuotation(null)}
          onError={(msg) => setError(msg)}
          onSuccess={setSuccess}
        />
      ) : null}

      <ProductQuickCreateModal
        countsStockByDefault={countsStockByDefault(products)}
        showSerialAndDecimalOptions={serialAndDecimalOptionsVisible(companyHasInvoice, voucherType)}
      />

      <StockUpdateModal />

      {pickerItem && pickerProduct ? (
        <SerialPickerModal
          productId={pickerProduct.id}
          productName={pickerProduct.name}
          selected={pickerItem.serials}
          onCancel={() => setPickerItemId(null)}
          onAddStock={() => {
            setPickerItemId(null);
            openStockUpdateModal({ productId: pickerProduct.id, quantity: 1 });
          }}
          onConfirm={(serials) => {
            setLineSerials(pickerItem.id, serials);
            setPickerItemId(null);
          }}
        />
      ) : null}

      {showReceiptModal && selectedLedgerId ? (
        <ReceiptModal
          ledgerId={Number(selectedLedgerId)}
          ledgerName={selectedLedger?.name || `Ledger #${selectedLedgerId}`}
          currencyCode={activeCurrencyCode}
          onClose={() => setShowReceiptModal(false)}
          onSuccess={(message) => {
            setSuccess(message);
            setShowReceiptModal(false);
            resetInvoiceForm();
            refreshInvoicesAfterMutation();
          }}
          onError={(message) => setError(message)}
        />
      ) : null}

      {showZeroBillConfirm ? (() => {
        const copy = zeroTotalBillCopy(activeCurrencyCode, voucherType);
        return (
          <ConfirmDialog
            title={copy.title}
            message={copy.message}
            confirmText={copy.confirmText}
            cancelText={copy.cancelText}
            onConfirm={() => {
              setShowZeroBillConfirm(false);
              zeroBillOkRef.current = true;
              window.setTimeout(() => composerFormRef.current?.requestSubmit(), 0);
            }}
            onCancel={() => {
              setShowZeroBillConfirm(false);
              window.setTimeout(() => {
                const zeroLine = items.find((item) => {
                  const product = products.find((entry) => entry.id === Number(item.productId));
                  if (!product) return false;
                  const discountValue = lineFieldProblem(item, 'discount') ? undefined : Number(item.discount_value);
                  const { lineTotal } = computeLineTotal({
                    quantity: lineQuantity(item),
                    unitPrice: item.unit_price ? Number(item.unit_price) : product.price || 0,
                    gstRate: lineGstRateFor(item, product),
                    taxInclusive,
                    discountType: item.discount_type,
                    discountValue,
                    interstateSupply: composerInterstateSupply,
                  });
                  return lineTotal === 0;
                });
                const target = zeroLine
                  ? document.getElementById(`invoice-price-${zeroLine.id}`)
                  : composerFormRef.current?.querySelector<HTMLButtonElement>('.composer-submit > .button');
                if (target instanceof HTMLElement) target.focus();
              }, 0);
            }}
          />
        );
      })() : null}
    </div>
  );
}
