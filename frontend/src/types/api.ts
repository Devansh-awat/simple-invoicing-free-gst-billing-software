export type AuthToken = {
  access_token: string;
  refresh_token: string;
  token_type: string;
};

export type Product = {
  id: number;
  sku: string;
  name: string;
  description: string | null;
  hsn_sac: string | null;
  /* Set when the code isn't on GST's HSN/SAC list. The product still saves. */
  hsn_warning?: string | null;
  price: number;
  /* Sent by the API; the composer's catalogue read carries them so a product can be saved back unchanged. */
  purchase_price?: number;
  reorder_level?: number;
  gst_rate: number;
  unit: string;
  allow_decimal: boolean;
  maintain_inventory: boolean;
  /* Each unit of this product is a physical thing with an identity — a handset
     with an IMEI — so its lines carry serial numbers and derive their quantity
     from them. */
  track_serials: boolean;
  is_producable: boolean;
  production_cost: number | null;
  created_at: string | null;
};

export type ProductCreate = {
  sku: string;
  name: string;
  description: string;
  hsn_sac: string;
  price: number;
  purchase_price?: number;
  reorder_level?: number;
  gst_rate: number;
  unit: string;
  allow_decimal: boolean;
  maintain_inventory: boolean;
  is_producable: boolean;
  production_cost?: number | null;
  initial_quantity?: number;
  track_serials?: boolean;
  /* Initial serials on create, and the backfill when the flag is switched on
     for a product that already has stock. Flag and serials travel together so
     the two can never diverge. */
  serial_numbers?: string[];
};

export type InventoryRow = {
  product_id: number;
  product_name: string;
  sku: string;
  unit: string;
  allow_decimal: boolean;
  price: number;
  maintain_inventory: boolean;
  track_serials?: boolean;
  reorder_level?: number;
  quantity: number;
  date_added: string | null;
  last_sold_at: string | null;
};

export type InventoryAdjust = {
  product_id: number;
  quantity: number;
  /* Required for a serial-tracked product, with one entry per unit: a positive
     adjustment registers these serials, a negative one writes them off. */
  serial_numbers?: string[];
  note?: string;
};

export type PaginatedInventoryOut = {
  items: InventoryRow[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

export type LedgerAddress = {
  id: number;
  ledger_id: number;
  company_id: number;
  label: string;
  address: string;
  is_default: boolean;
  created_at: string;
};

export type LedgerAddressCreate = {
  label: string;
  address: string;
  is_default?: boolean;
};

export type LedgerAddressUpdate = {
  label?: string;
  address?: string;
  is_default?: boolean;
};

export type Ledger = {
  id: number;
  name: string;
  address: string;
  gst: string;
  pan: string | null;
  party_type: string | null;
  /** s.394(2) declaration received: suggest no TCS on Sl. No. 1 to 5 goods. */
  tcs_declaration_received?: boolean;
  opening_balance: number | null;
  /** Closing balance to date (debit - credit). Only sent by the ledger list. */
  balance?: number | null;
  phone_number: string;
  email: string | null;
  website: string | null;
  bank_name: string | null;
  branch_name: string | null;
  account_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  /** The sales person a new sales bill for this customer starts with (#1815). They may have been removed since. */
  last_sales_person_id?: number | null;
};

export type LedgerCreate = {
  name: string;
  address: string;
  gst: string;
  pan: string;
  party_type: string | null;
  tcs_declaration_received?: boolean;
  opening_balance: number | null;
  phone_number: string;
  email: string;
  website: string;
  bank_name: string;
  branch_name: string;
  account_name: string;
  account_number: string;
  ifsc_code: string;
};

/** What deleting a ledger cancels (#1050). */
export type LedgerEntryCounts = {
  sales_invoices: number;
  purchase_invoices: number;
  receipts: number;
  payments: number;
  opening_balance: boolean;
  credit_notes: number;
  delivery_challans: number;
  quotations: number;
  share_links: number;
};

/** GET /ledgers/{id}/delete-preview */
export type LedgerDeletePreview = {
  ledger_id: number;
  ledger_name: string;
  /** Anything at all, cancelled or not, points at the ledger: only delete-with-entries can remove it. */
  has_entries: boolean;
  to_cancel: LedgerEntryCounts;
  /** An invoice to cancel is from an earlier month, so may be in a filed GSTR-1. */
  has_invoices_from_earlier_months: boolean;
};

/** POST /ledgers/{id}/delete-with-entries */
export type LedgerDeleteWithEntriesResult = {
  message: string;
  cancelled: LedgerEntryCounts;
};

export type PaginatedLedgers = {
  items: Ledger[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

export type PaginatedProducts = {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

export type PaginatedInvoices = {
  items: Invoice[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  summary?: {
    total_listed: number;
    credit_total: number;
    debit_total: number;
    cancelled_total: number;
    active_total: number;
    others_total: number;
    visible_page_total: number;
    visible_page_count: number;
    filtered_count: number;
    include_cancelled: boolean;
    financial_year_id: number | null;
  };
};

export type DuesAgeingBucket = {
  key: string;
  label: string;
  invoice_count: number;
  total_remaining: number;
};

export type DuesAgeing = {
  as_of_date: string;
  buckets: DuesAgeingBucket[];
  total_invoice_count: number;
  total_remaining: number;
};

export type CreditNoteType = 'return' | 'discount' | 'adjustment';
export type CreditNoteStatus = 'active' | 'cancelled';
// Outward is a note we issued against a sale. Inward is the supplier's own
// credit note against a purchase — we issue no document for it, we record
// theirs so the input credit we claimed comes back off.
export type CreditNoteDirection = 'outward' | 'inward';

export type CompanyTermOut = {
  id: number;
  company_id: number;
  serial_number: number;
  content: string;
};

export type PdfPaper = 'a4' | 'a5' | 'thermal80' | 'thermal58';

export type InvoiceDesign = 'standard' | 'modern' | 'classic';
export type InvoiceAccent = 'blue' | 'maroon' | 'green' | 'orange' | 'purple' | 'black';
export type InvoiceLogoPosition = 'left' | 'centre';

// Highlight styles and the bill's font for Modern and Classic (#1307 PR 2).
// Every value is optional: null = as the design prints it.
export type InvoiceTextColour = 'black' | 'grey' | 'design' | 'red' | 'green' | 'blue';
export type InvoiceTextPart = 'serials' | 'description' | 'item_name';
export type InvoiceFont = 'sans' | 'serif';
export type InvoiceDescriptionSize = 'same' | 'smaller';

export type InvoicePartStyle = {
  bold: boolean | null;
  italic: boolean | null;
  colour: InvoiceTextColour | null;
  /** The description only. */
  underline?: boolean | null;
  /** The description only. */
  size?: InvoiceDescriptionSize | null;
};

export type InvoiceTextStyles = {
  serials: InvoicePartStyle;
  description: InvoicePartStyle;
  item_name: InvoicePartStyle;
  font: InvoiceFont | null;
};

export type InvoiceDesignChoice = {
  invoice_design: InvoiceDesign;
  invoice_accent: InvoiceAccent;
  invoice_logo_position: InvoiceLogoPosition;
  invoice_text_styles: InvoiceTextStyles;
};

export type CompanyProfile = {
  id: number;
  name: string;
  address: string;
  gst: string;
  pan: string | null;
  tan: string | null;
  phone_number: string;
  currency_code: string | null;
  email: string | null;
  website: string | null;
  bank_name: string | null;
  branch_name: string | null;
  account_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  logo_data: string | null;
  logo_mime_type: string | null;
  additional_company_info: string | null;
  terms: CompanyTermOut[];
  show_sku_on_pdf: boolean;
  default_pdf_paper: PdfPaper;
  eway_enabled: boolean;
  eway_local_threshold: number;
  eway_interstate_threshold: number;
  eway_always_show_button: boolean;
  show_pay_qr_on_invoice: boolean;
  show_upi_pay_button: boolean;
  // Invoice design (#1307). Always present: the server sends the effective value.
  invoice_design: InvoiceDesign;
  invoice_accent: InvoiceAccent;
  invoice_logo_position: InvoiceLogoPosition;
  /** Optional: an older server doesn't send it. */
  invoice_text_styles?: Partial<InvoiceTextStyles> | null;
  // TDS (#768, #770)
  enable_purchase_tds?: boolean;
  /** Optional TCS on sales invoices (#769). Off by default. */
  enable_tcs?: boolean;
  /** Pick a sales person on sales bills (#1456, #1483). Off by default. */
  enable_sales_persons?: boolean;
  /** GST registration type. Optional: an older server doesn't send it (= regular). */
  gst_registration_type?: GstRegistrationType;
  /** Composition category, only when gst_registration_type is 'composition'. */
  composition_category?: CompositionCategory | null;
  /** An edited composition rate (%). Null means the category's default rate. */
  composition_rate?: number | null;
  /** True when composition_rate was edited away from the category's default. */
  composition_rate_custom?: boolean;
  /** The day the company joined the composition scheme (YYYY-MM-DD). */
  composition_since?: string | null;
};

export type GstRegistrationType = 'regular' | 'composition';
export type CompositionCategory = 'trader' | 'manufacturer' | 'restaurant' | 'services';

export type CompositionCategoryInfo = {
  key: CompositionCategory;
  label: string;
  default_rate: number;
  tax_base: 'turnover' | 'taxable';
  turnover_limit_note: string;
  source: string;
};

export type GstRegistrationUpdate = {
  gst_registration_type: GstRegistrationType;
  composition_category?: CompositionCategory | null;
  composition_rate?: number | null;
  composition_since?: string | null;
};

/** Who made a sale (#1456): a name, not a login. Never deleted; removed ones are inactive. */
export type SalesPerson = {
  id: number;
  name: string;
  /** Optional contacts (#1551), for sending the person their sales report. Null when none. */
  phone?: string | null;
  email?: string | null;
  is_active: boolean;
};

export type EwayBillSettings = {
  eway_enabled: boolean;
  eway_local_threshold: number;
  eway_interstate_threshold: number;
  eway_always_show_button: boolean;
};

export type CompanyListItem = {
  id: number;
  name: string;
  gst: string;
  currency_code: string | null;
  is_active: boolean;
};

export type CompanySelectOut = {
  active_company_id: number;
};

export type CompanyCreationCapOut = {
  max_companies: number;
  current_companies: number;
  can_create_company: boolean;
};

export type CompanyProfileUpdate = {
  name: string;
  address: string;
  gst: string;
  pan?: string;
  tan?: string;
  phone_number: string;
  currency_code: string;
  email: string;
  website: string;
  bank_name?: string;
  branch_name?: string;
  account_name?: string;
  account_number?: string;
  ifsc_code?: string;
  additional_company_info?: string | null;
  show_sku_on_pdf?: boolean;
  default_pdf_paper?: PdfPaper;
  eway_enabled?: boolean;
  eway_local_threshold?: number;
  eway_interstate_threshold?: number;
  eway_always_show_button?: boolean;
  show_pay_qr_on_invoice?: boolean;
  show_upi_pay_button?: boolean;
  // TDS (#768, #770)
  enable_purchase_tds?: boolean;
  enable_tcs?: boolean;
  enable_sales_persons?: boolean;
};

export type CompanyAccountType = 'bank' | 'cash';

export type CompanyAccount = {
  id: number;
  account_type: CompanyAccountType;
  display_name: string;
  bank_name: string | null;
  branch_name: string | null;
  account_name: string | null;
  account_number: string | null;
  ifsc_code: string | null;
  upi_vpa: string | null;
  display_on_invoice: boolean;
  opening_balance: number;
  is_active: boolean;
  created_by: number | null;
  created_at: string;
  updated_at: string;
};

export type CompanyAccountCreate = {
  account_type: CompanyAccountType;
  display_name: string;
  bank_name?: string;
  branch_name?: string;
  account_name?: string;
  account_number?: string;
  ifsc_code?: string;
  upi_vpa?: string;
  display_on_invoice?: boolean;
  opening_balance?: number;
  is_active?: boolean;
};

export type CompanyAccountUpdate = {
  account_type?: CompanyAccountType;
  display_name?: string;
  bank_name?: string;
  branch_name?: string;
  account_name?: string;
  account_number?: string;
  ifsc_code?: string;
  upi_vpa?: string;
  display_on_invoice?: boolean;
  opening_balance?: number;
  is_active?: boolean;
};

export type InvoiceCreditNoteRef = {
  id: number;
  credit_note_number: string;
  total_amount: number;
};

export type Invoice = {
  id: number;
  invoice_number: string | null;
  /** A composition dealer's sale: a Bill of Supply with no GST. Optional for older servers. */
  bill_of_supply?: boolean;
  ledger_id: number | null;
  ledger_name: string | null;
  ledger_address: string | null;
  ledger_gst: string | null;
  ledger_phone: string | null;
  company_name: string | null;
  company_address: string | null;
  company_gst: string | null;
  company_phone: string | null;
  company_email: string | null;
  company_website: string | null;
  company_currency_code: string | null;
  company_bank_name: string | null;
  company_branch_name: string | null;
  company_account_name: string | null;
  company_account_number: string | null;
  company_ifsc_code: string | null;
  company_logo_data: string | null;
  company_logo_mime_type: string | null;
  company_additional_info: string | null;
  company_terms_text: string | null;
  voucher_type: 'sales' | 'purchase';
  place_of_supply?: string | null;
  status: 'active' | 'cancelled';
  tax_inclusive: boolean;
  apply_round_off: boolean;
  round_off_amount: number;
  discount_type?: string | null;
  discount_value?: number | null;
  /** How the bill discount is taken (#1154). Saved before #1154: 'after_tax'. */
  discount_mode?: DiscountMode;
  supplier_invoice_number?: string | null;
  reference_notes?: string | null;
  ledger: Ledger | null;
  taxable_amount: number;
  total_tax_amount: number;
  credit_status: 'not_credited' | 'partially_credited' | 'fully_credited';
  /** Sum of the active (not cancelled) credit or debit notes made against this bill (#1708). */
  credited_amount?: number;
  /** The active notes themselves, for the chip. List and single-bill reads only. */
  credit_notes?: InvoiceCreditNoteRef[];
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  /** TCS collected (#769): copies of the section and rate as saved. Never in the GST fields. */
  tcs_section_id?: number | null;
  tcs_section_ref?: string | null;
  tcs_rate?: number | null;
  tcs_base_amount?: number;
  tcs_amount?: number;
  invoice_date: string;
  due_date: string | null;
  paid_amount: number;
  remaining_amount: number;
  outstanding_amount: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  due_in_days: number | null;
  ledger_payable_amount?: number;
  ledger_net_receivable?: number | null;
  created_at: string;
  items: InvoiceItem[];
  warnings?: string[];
  shipping_address: string | null;
  shipping_address_label: string | null;
  /** The quotation or proforma this was converted from. */
  source_quotation_id?: number | null;
  source_quotation_number?: string | null;
  /** The delivery challan this was converted from. */
  source_challan_id?: number | null;
  source_challan_number?: string | null;
  source_challan_date?: string | null;
  // TDS (#768, #770)
  tds_amount?: number;
  /** Monthly repeat (#1225), set only on the newest bill of a series: 1-28, or 31 for the last day. */
  repeat_day?: number | null;
  repeat_until?: string | null;
  /** When the next bill is due. Null: the bill does not repeat. */
  repeat_next_date?: string | null;
  /** Who made the sale (#1456). The name is read live, so a rename shows on every bill. */
  sales_person_id?: number | null;
  sales_person_name?: string | null;
};

/** A bill that repeats every month (#1225). No next date: the series has ended. */
export type InvoiceRepeat = {
  id: number;
  invoice_number: string | null;
  ledger_name: string | null;
  total_amount: number;
  repeat_day: number | null;
  repeat_until: string | null;
  repeat_next_date: string | null;
};

export type DueToRepeat = {
  /** The server's India date: labels say "Due today" by it, never by the browser's clock. */
  as_of_date: string;
  items: InvoiceRepeat[];
};

export type OutstandingInvoice = {
  id: number;
  invoice_number: string | null;
  invoice_date: string;
  due_date: string | null;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  outstanding_amount: number;
  payment_status: 'unpaid' | 'partial' | 'paid';
  due_in_days: number | null;
  suggested_allocation_amount: number | null;
  // TDS (#768, #770)
  taxable_amount?: number;
  tds_amount?: number;
};

export type InvoiceItem = {
  id: number;
  product_id: number;
  product_name: string | null;
  hsn_sac: string | null;
  quantity: number;
  unit_price: number;
  gst_rate: number;
  /** The product's own GST rate on a bill of supply (where gst_rate is 0). */
  catalogue_gst_rate?: number | null;
  taxable_amount: number;
  tax_amount: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  line_total: number;
  description?: string | null;
  discount_type?: string | null;
  discount_value?: number | null;
  /** This line's share of a before-GST bill discount (#1154), already off taxable_amount. */
  bill_discount_amount?: number;
  serial_numbers?: string[];
  /** false: billed before serial tracking was on, so an edit takes no serials for it. null: no record. */
  serials_applied?: boolean | null;
  /** Units active credit notes (not discounts) already took back (#1600). Missing in an older response: 0. */
  returned_quantity?: number;
};

export type QuotationDocumentType = 'quotation' | 'proforma';
/** Which way a document takes its bill discount (#1154): before GST (every new one) or after (saved before #1154). */
export type DiscountMode = 'before_tax' | 'after_tax';
export type QuotationStatus = 'open' | 'accepted' | 'declined' | 'converted' | 'cancelled';
/** The stored status, or `expired`, which is derived from the date and never stored. */
export type QuotationDisplayStatus = QuotationStatus | 'expired';
export type QuotationSettableStatus = 'open' | 'accepted' | 'declined';

export type QuotationItem = {
  id: number;
  product_id: number;
  product_name: string | null;
  hsn_sac: string | null;
  quantity: number;
  unit_price: number;
  gst_rate: number;
  taxable_amount: number;
  tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  line_total: number;
  description: string | null;
  discount_type: string | null;
  discount_value: number | null;
  bill_discount_amount?: number;
};

export type Quotation = {
  id: number;
  document_type: QuotationDocumentType;
  quotation_number: string;
  status: QuotationStatus;
  is_expired: boolean;
  display_status: QuotationDisplayStatus;
  quotation_date: string;
  valid_until: string | null;
  financial_year_id: number | null;
  ledger_id: number;
  ledger_name: string | null;
  ledger_address: string | null;
  ledger_gst: string | null;
  /** The phone as it was when the document was saved: what the PDF prints. */
  ledger_phone: string | null;
  /** The customer as saved today. Share uses its phone, not ledger_phone (#1474). */
  ledger: Ledger | null;
  company_name: string | null;
  company_gst: string | null;
  company_currency_code: string | null;
  shipping_address: string | null;
  shipping_address_label: string | null;
  shipping_address_id: number | null;
  /** Two-digit GST state code (#1583). Null on one saved before it: the GSTINs decided its tax heads. */
  place_of_supply?: string | null;
  reference_notes: string | null;
  tax_inclusive: boolean;
  apply_round_off: boolean;
  round_off_amount: number;
  discount_type: string | null;
  discount_value: number | null;
  discount_mode?: DiscountMode;
  taxable_amount: number;
  total_tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  /** TCS collected (#769): copies of the section and rate as saved. Never in the GST fields. */
  tcs_section_id?: number | null;
  tcs_section_ref?: string | null;
  tcs_rate?: number | null;
  tcs_base_amount?: number;
  tcs_amount?: number;
  status_note: string | null;
  accepted_at: string | null;
  declined_at: string | null;
  converted_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  items: QuotationItem[];
  /** The one live invoice, if any. */
  converted_invoice_id: number | null;
  converted_invoice_number: string | null;
  /** Every invoice ever created from this, cancelled ones included. */
  invoices: { id: number; invoice_number: string | null; status: string }[];
};

export type QuotationFields = {
  ledger_id: number;
  quotation_date?: string;
  /** Null means it never expires. Left out, the server defaults to 30 days. */
  valid_until?: string | null;
  /** Two-digit GST state code (#1583). Left out: the customer's GSTIN state, else the shop's; kept on an edit. */
  place_of_supply?: string | null;
  reference_notes?: string | null;
  tax_inclusive?: boolean;
  apply_round_off?: boolean;
  discount_type?: 'percentage' | 'net' | null;
  discount_value?: number | null;
  /** Left out: before GST when new, the stored way on an edit. 'before_tax' switches an old document. */
  discount_mode?: DiscountMode;
  shipping_address_same_as_billing?: boolean;
  shipping_address_id?: number | null;
  new_shipping_address?: { label: string; address: string } | null;
  /** TCS: a section in force on the date. Rate left out is suggested; amount left out is base x rate. */
  tcs_section_id?: number | null;
  tcs_rate?: number | null;
  tcs_amount?: number | null;
  items: Omit<InvoiceItemInput, 'serial_numbers' | 'gst_rate'>[];
};

export type QuotationCreate = QuotationFields & { document_type: QuotationDocumentType };
export type QuotationUpdate = QuotationFields;

export type PaginatedQuotations = {
  items: Quotation[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  status_counts: Partial<Record<QuotationDisplayStatus, number>>;
};

export type QuotationConversionWarning = { code: string; message: string };

/** An invoice, and which version of the quotation it was drawn from. */
export type QuotationConvert = InvoiceCreate & {
  quotation_updated_at?: string | null;
};

export type QuotationConversionDraft = {
  quotation_id: number;
  quotation_number: string;
  document_type: QuotationDocumentType;
  invoice: QuotationConvert;
  warnings: QuotationConversionWarning[];
  /** How the quotation took its bill discount, and its total (#1154). */
  quotation_discount_mode?: DiscountMode;
  quotation_total_amount?: number;
  /** The quotation's own bill discount; the invoice's is lower when it was above the subtotal. */
  quotation_discount_value?: number | null;
  /** The quotation's tax was IGST rather than CGST + SGST: by its place of supply, or the GSTINs for one saved without (#1463, #1583). */
  quotation_interstate_supply?: boolean;
};

export type DeliveryChallanStatus = 'open' | 'invoiced' | 'cancelled';
export type DeliveryChallanPurpose =
  | 'supply_on_approval' | 'job_work' | 'liquid_gas' | 'skd_ckd_lots' | 'exhibition' | 'own_use' | 'other';

export type DeliveryChallanItem = {
  id: number;
  product_id: number;
  product_name: string | null;
  unit: string | null;
  hsn_sac: string | null;
  quantity: number;
  unit_price: number;
  gst_rate: number;
  taxable_amount: number;
  tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  line_total: number;
  description: string | null;
};

export type DeliveryChallan = {
  id: number;
  challan_number: string;
  status: DeliveryChallanStatus;
  purpose: DeliveryChallanPurpose;
  purpose_label: string;
  challan_date: string;
  financial_year_id: number | null;
  ledger_id: number;
  ledger_name: string | null;
  ledger_address: string | null;
  ledger_gst: string | null;
  ledger_phone: string | null;
  company_name: string | null;
  company_address: string | null;
  company_gst: string | null;
  company_currency_code: string | null;
  place_of_supply: string | null;
  shipping_address: string | null;
  shipping_address_label: string | null;
  shipping_address_id: number | null;
  reference_notes: string | null;
  terms_text: string | null;
  taxable_amount: number;
  total_tax_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  /** Days since the challan date while open; null once invoiced or cancelled. */
  age_days: number | null;
  invoiced_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  items: DeliveryChallanItem[];
  /** The one live invoice made from it, if any. */
  invoice_id: number | null;
  invoice_number: string | null;
  /** Every invoice ever made from it, cancelled ones included. */
  invoices: { id: number; invoice_number: string | null; status: string }[];
};

export type DeliveryChallanItemInput = {
  product_id: number;
  quantity: number;
  unit_price?: number | null;
  gst_rate?: number | null;
  description?: string | null;
};

export type DeliveryChallanFields = {
  ledger_id: number;
  /** Blank or left out on create: the next number in the DC series. */
  challan_number?: string | null;
  challan_date?: string;
  purpose: DeliveryChallanPurpose;
  place_of_supply?: string | null;
  shipping_address_same_as_billing?: boolean;
  shipping_address_id?: number | null;
  new_shipping_address?: { label: string; address: string } | null;
  reference_notes?: string | null;
  terms_text?: string | null;
  items: DeliveryChallanItemInput[];
};
export type DeliveryChallanCreate = DeliveryChallanFields;
export type DeliveryChallanUpdate = DeliveryChallanFields;

export type PaginatedDeliveryChallans = {
  items: DeliveryChallan[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  status_counts: Partial<Record<DeliveryChallanStatus, number>>;
};

/** An invoice, and which version of the challan it was drawn from. */
export type DeliveryChallanConvert = InvoiceCreate & {
  challan_updated_at?: string | null;
};

export type DeliveryChallanConversionDraft = {
  challan_id: number;
  challan_number: string;
  challan_date: string;
  invoice: DeliveryChallanConvert;
  challan_items: { product_id: number; product_name: string | null; quantity: number }[];
  warnings: { code: string; message: string }[];
};

export type InvoiceItemInput = {
  product_id: number;
  quantity: number;
  unit_price?: number;
  description?: string;
  discount_type?: 'percentage' | 'net' | null;
  discount_value?: number | null;
  serial_numbers?: string[];
  /** Sent on an edit only: the rate the line is priced at on the screen (#1390). Left out, the server decides. */
  gst_rate?: number | null;
};

export type CreditNoteItem = {
  id: number;
  invoice_id: number | null;
  invoice_item_id: number | null;
  product_id: number | null;
  quantity: number;
  unit_price: number;
  gst_rate: number;
  taxable_amount: number;
  tax_amount: number;
  line_total: number;
  /** This line's share of the invoice's TCS, outside line_total. */
  tcs_amount?: number;
};

export type CreditNote = {
  id: number;
  credit_note_number: string;
  ledger_id: number;
  financial_year_id: number | null;
  credit_note_type: CreditNoteType;
  direction: CreditNoteDirection;
  supplier_credit_note_number: string | null;
  supplier_credit_note_date: string | null;
  credit_note_date: string | null;
  reason: string | null;
  status: CreditNoteStatus;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  /** TCS reversed; included in total_amount. */
  tcs_amount?: number;
  total_amount: number;
  created_at: string;
  cancelled_at: string | null;
  invoice_ids: number[];
  items: CreditNoteItem[];
  /** Creation-time GST eligibility warnings. */
  gst_warnings?: string[];
};

export type CreditNoteItemCreate = {
  invoice_id: number;
  invoice_item_id: number;
  quantity?: number;
  discount_amount_inclusive?: number;
  // Which physical units are coming back — required on a return over a
  // serial-tracked product.
  serial_numbers?: string[];
};

export type CreditNoteCreate = {
  ledger_id: number;
  invoice_ids: number[];
  credit_note_type: CreditNoteType;
  direction: CreditNoteDirection;
  supplier_credit_note_number?: string | null;
  supplier_credit_note_date?: string | null;
  credit_note_date?: string | null;
  reason?: string | null;
  items: CreditNoteItemCreate[];
};

export type PaginatedCreditNotes = {
  items: CreditNote[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

/** A TDS or TCS section from the effective-dated catalogue (#767). Rates are percentages. */
export type TaxWithholdingSection = {
  id: number;
  kind: 'tds' | 'tcs';
  act: number;
  section_ref: string;
  legacy_code: string | null;
  nature: string;
  rate_individual_huf: number;
  rate_other: number;
  rate_no_pan: number;
  threshold_single: number | null;
  threshold_aggregate: number | null;
  threshold_note: string | null;
  base: 'taxable' | 'gross';
  effective_from: string;
  effective_to: string | null;
};

export type InvoiceCreate = {
  voucher_type: 'sales' | 'purchase';
  ledger_id: number;
  invoice_date?: string;
  due_date?: string;
  supplier_invoice_number?: string | null;
  reference_notes?: string | null;
  tax_inclusive?: boolean;
  apply_round_off?: boolean;
  discount_type?: 'percentage' | 'net' | null;
  discount_value?: number | null;
  /** Left out: before GST when new, the stored way on an edit. 'before_tax' switches an old document. */
  discount_mode?: DiscountMode;
  shipping_address_same_as_billing?: boolean;
  shipping_address_id?: number | null;
  new_shipping_address?: { label: string; address: string } | null;
  place_of_supply?: string | null;
  /** TCS: a section in force on the date. Rate left out is suggested; amount left out is base x rate. */
  tcs_section_id?: number | null;
  tcs_rate?: number | null;
  tcs_amount?: number | null;
  /** Monthly repeat (#1225). On an edit, left out keeps it and null turns it off. */
  repeat?: { day: number; until: string | null } | null;
  /** Create only: the due bill this one is made from; its repeat moves to the new bill. */
  repeat_from_invoice_id?: number | null;
  /** Create only, analytics only: the bill the Duplicate button copied. Never stored. */
  duplicated_from_invoice_id?: number | null;
  /** Sales bills only (#1456). On an edit, left out keeps the stored one and null clears it. On a new
      bill, sending it (null too) also sets the one the customer's next bill starts with (#1815). */
  sales_person_id?: number | null;
  items: InvoiceItemInput[];
};

export type LedgerStatementEntry = {
  entry_id: number;
  entry_type: 'invoice' | 'payment' | 'credit_note' | 'tds';
  date: string;
  voucher_type: string;
  reference_number?: string | null;
  particulars: string;
  debit: number;
  credit: number;
  account_display_name?: string | null;
  account_type?: CompanyAccountType | null;
  payment_reference?: string | null;
  notes?: string | null;
  /** Signed running balance after this entry, from the server. */
  balance: number;
  invoice_allocations?: Array<{
    invoice_id: number;
    invoice_number?: string | null;
    invoice_date?: string | null;
    due_date?: string | null;
    payment_status?: string | null;
    allocated_amount: number;
    // TDS (#768, #770)
    tds_amount?: number;
    tds_section_ref?: string | null;
  }>;
};

export type LedgerStatement = {
  ledger: Ledger;
  from_date: string;
  to_date: string;
  opening_balance: number;
  period_debit: number;
  period_credit: number;
  closing_balance: number;
  entries: LedgerStatementEntry[];
  fy_label: string | null;
  financial_year_id: number | null;
};

export type DayBookEntry = {
  entry_id: number;
  entry_type: 'invoice' | 'payment' | 'credit_note' | 'tds';
  date: string;
  voucher_type: string;
  reference_number?: string | null;
  ledger_name: string;
  particulars: string;
  debit: number;
  credit: number;
  account_display_name?: string | null;
  account_type?: CompanyAccountType | null;
};

export type DayBook = {
  from_date: string;
  to_date: string;
  total_debit: number;
  total_credit: number;
  entries: DayBookEntry[];
  fy_label: string | null;
  financial_year_id: number | null;
};

export type TaxLedgerEntry = {
  entry_id: number;
  entry_type: 'invoice' | 'credit_note';
  date: string;
  voucher_type: string;
  source_voucher_type: 'sales' | 'purchase';
  reference_number: string;
  ledger_name: string;
  ledger_gst?: string | null;
  particulars: string;
  gst_rate: number;
  taxable_amount: number;
  debit_taxable: number;
  credit_taxable: number;
  debit_cgst: number;
  debit_sgst: number;
  debit_igst: number;
  debit_total_tax: number;
  credit_cgst: number;
  credit_sgst: number;
  credit_igst: number;
  credit_total_tax: number;
  /** A credit note past the Section 34 deadline: no GST, and not in the totals. */
  gst_excluded: boolean;
};

export type TaxLedgerTotals = {
  debit_taxable: number;
  credit_taxable: number;
  net_taxable: number;
  debit_cgst: number;
  debit_sgst: number;
  debit_igst: number;
  debit_total_tax: number;
  credit_cgst: number;
  credit_sgst: number;
  credit_igst: number;
  credit_total_tax: number;
  net_cgst: number;
  net_sgst: number;
  net_igst: number;
  net_total_tax: number;
  debit_gross: number;
  credit_gross: number;
  net_gross: number;
};

export type TaxLiabilityBucket = {
  output_tax: number;
  input_credit: number;
  credit_used: number;
  payable: number;
  credit_carried_forward: number;
};

export type TaxLiability = {
  cgst: TaxLiabilityBucket;
  sgst: TaxLiabilityBucket;
  igst: TaxLiabilityBucket;
  output_tax: number;
  input_credit: number;
  credit_used: number;
  payable: number;
  credit_carried_forward: number;
};

export type TaxLedger = {
  from_date: string;
  to_date: string;
  voucher_type: 'sales' | 'purchase' | null;
  gst_rate: number | null;
  entries: TaxLedgerEntry[];
  totals: TaxLedgerTotals;
  liability: TaxLiability;
  /** False for a composition company: no input tax credit, no set-off. */
  itc_eligible?: boolean;
  itc_note?: string | null;
  fy_label: string | null;
  financial_year_id: number | null;
};

// GSTR-1 types
export type Gstr1ValidationError = {
  invoice_number: string;
  field: string;
  message: string;
  severity: 'error' | 'warning';
  product_id?: number | null;
  item_name?: string | null;
  code?: string | null;
  credit_note_numbers?: string[] | null;
  /** A credit note's missing-HSN row on a bill from an earlier month (#1690). */
  bill_number?: string | null;
  bill_date?: string | null;
  credit_note_number?: string | null;
  credit_note_date?: string | null;
};

export type Gstr1ValidationResult = {
  status: 'valid' | 'invalid';
  errors: Gstr1ValidationError[];
  total_invoices: number;
  valid_invoices: number;
  invalid_invoices: number;
};

export type Gstr1CategorySummary = {
  invoice_count: number;
  taxable_value: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_tax: number;
};

export type Gstr1HsnSummaryItem = {
  hsn_code: string;
  description?: string | null;
  uqc: string;
  gst_rate: number;
  category: 'B2B' | 'B2C' | null;
  quantity: number;
  taxable_value: number;
  cgst: number;
  sgst: number;
  igst: number;
  total_tax: number;
};

export type Gstr1DocSummary = {
  total_invoices: number;
  total_credit_notes: number;
  total_debit_notes: number;
  cancelled_invoices: number;
  cancelled_credit_notes: number;
};

export type Gstr1Summary = {
  from_date: string;
  to_date: string;
  gstin?: string | null;
  b2b: Gstr1CategorySummary;
  b2cl: Gstr1CategorySummary;
  b2cs: Gstr1CategorySummary;
  credit_notes: Gstr1CategorySummary;
  debit_notes: Gstr1CategorySummary;
  nil_rated: Gstr1CategorySummary;
  exempt: Gstr1CategorySummary;
  non_gst: Gstr1CategorySummary;
  zero_rate_invoices?: number;
  zero_rate_value?: number;
  hsn_summary: Gstr1HsnSummaryItem[];
  doc_summary: Gstr1DocSummary;
};

export type PaymentVoucherType = 'receipt' | 'payment' | 'opening_balance';

export type PaymentInvoiceAllocation = {
  id?: number | null;
  invoice_id: number;
  invoice_number?: string | null;
  invoice_date?: string | null;
  due_date?: string | null;
  allocated_amount: number;
  // TDS (#768, #770)
  tds_amount?: number;
  tds_section_id?: number | null;
  tds_section_ref?: string | null;
  tds_rate?: number | null;
  tds_base_amount?: number | null;
  tds_certificate_received?: boolean;
};

export type Payment = {
  id: number;
  ledger_id: number | null;
  voucher_type: PaymentVoucherType;
  amount: number;
  account_id?: number | null;
  account_display_name?: string | null;
  account_type?: CompanyAccountType | null;
  date: string;
  payment_number?: string | null;
  mode: string | null;
  reference: string | null;
  notes: string | null;
  status: string;
  created_by: number;
  created_at: string;
  warnings?: string[];
  invoice_allocations: PaymentInvoiceAllocation[];
};

export type PaymentUpdate = {
  voucher_type: PaymentVoucherType;
  amount: number;
  account_id?: number | null;
  date?: string;
  mode?: string;
  reference?: string;
  notes?: string;
  invoice_allocations?: PaymentInvoiceAllocation[];
};

export type PaymentCreate = {
  ledger_id?: number | null;
  voucher_type: PaymentVoucherType;
  amount: number;
  account_id?: number | null;
  date?: string;
  mode?: string;
  reference?: string;
  notes?: string;
  invoice_allocations?: PaymentInvoiceAllocation[];
};

export type UserProfile = {
  id: number;
  email: string;
  full_name: string;
  role: 'admin' | 'manager' | 'staff';
  active_company_id: number | null;
  has_password: boolean;
  email_verified: boolean;
  /** Role in the active company; `role` is the global one. */
  company_role?: 'admin' | 'manager' | 'staff' | null;
  can_manage_platform?: boolean;
  /** Null until the user answers the first-invoice walkthrough. */
  first_invoice_tour_status?: 'completed' | 'skipped' | 'not_needed' | null;
};

export type AuthProvider = {
  id: string;
  name: string;
};

export type AuthConfig = {
  password_signup_enabled: boolean;
  password_reset_enabled: boolean;
  providers: AuthProvider[];
  /** The MCP endpoint to paste into an assistant; null when MCP is off. Absent on older servers. */
  mcp_url?: string | null;
};

export type RegisterRequest = {
  email: string;
  full_name: string;
  // The UTM tags the visitor arrived with, for attributing the sign-up.
  utm?: Record<string, string>;
};

export type DetailResponse = {
  detail: string;
};

export type VerifyEmailDetails = {
  full_name: string;
};

export type VerifyEmailResponse = {
  detail: string;
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string | null;
};

export type ChangePasswordRequest = {
  current_password?: string;
  new_password: string;
};

export type ChangePasswordResponse = {
  detail: string;
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string | null;
};

export type SmtpConfig = {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string;
  from_email: string;
  from_name: string;
  use_starttls: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type SmtpConfigCreate = {
  name: string;
  host: string;
  port: number;
  username: string;
  password: string;
  from_email: string;
  from_name: string;
  use_starttls: boolean;
};

export type SmtpConfigUpdate = {
  name?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  from_email?: string;
  from_name?: string;
  use_starttls?: boolean;
};

export type UserShortcut = {
  action_key: string;
  shortcut_key: string;
};

export type UserShortcutsResponse = {
  shortcuts: UserShortcut[];
};

export type InvoiceSeries = {
  id: number;
  voucher_type: string;
  prefix: string;
  suffix: string;
  include_year: boolean;
  year_format: 'YYYY' | 'MM-YYYY' | 'FY';
  separator: string;
  next_sequence: number;
  /** The counter the next bill really gets: the stored one, moved past numbers already used. */
  next_free_sequence?: number | null;
  pad_digits: 2 | 3 | 4;
  created_at: string | null;
  /** Set when GSTR-1 will soon refuse, or already refuses, this series' numbers. */
  gstr1_warning?: string | null;
};

export type InvoiceSeriesUpdate = {
  prefix: string;
  suffix: string;
  include_year: boolean;
  year_format: 'YYYY' | 'MM-YYYY' | 'FY';
  separator: string;
  pad_digits: 2 | 3 | 4;
  next_sequence?: number;
};

export type BackupSummary = {
  file_name: string;
  size_bytes: number;
  created_at: string;
  migration_head: string | null;
};

export type BackupCreateResponse = {
  file_name: string;
  size_bytes: number;
  created_at: string;
  migration_head: string | null;
};

export type BackupPreflightResponse = {
  valid: boolean;
  compatibility: 'exact' | 'requires_migration' | 'newer_than_app' | 'diverged' | string;
  reason: string | null;
  backup_created_at: string | null;
  backup_migration_head: string | null;
  current_migration_head: string | null;
  migration_gap_count: number | null;
};

export type BackupRestoreResponse = {
  detail: string;
  compatibility: string;
  applied_migrations: number;
};

export type BackupScheduleResponse = {
  enabled: boolean;
  email_enabled: boolean;
  schedule_time: string | null;
  timezone: string | null;
  keep: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: 'success' | 'failed' | null;
  last_file_name: string | null;
  last_error: string | null;
  last_email_status: 'sent' | 'skipped' | 'failed' | null;
  last_email_detail: string | null;
};

// BOM (Bill of Materials) types
export type BOMComponent = {
  id: number;
  product_id: number;
  component_product_id: number;
  quantity_required: number;
  created_at: string | null;
  component_sku: string;
  component_name: string;
  component_price: number;
  component_unit: string;
  component_allow_decimal: boolean;
  /** Stock on hand now; 0 when the part has no stock record. */
  component_stock: number;
  /** False for parts that don't keep stock: production skips them. */
  component_maintain_inventory: boolean;
};

export type BOMCreate = {
  product_id: number;
  component_product_id: number;
  quantity_required: number;
};

export type BOMUpdate = {
  quantity_required: number;
};

export type ProduceRequest = {
  product_id: number;
  quantity: number;
  notes?: string;
};

export type ProductionTransaction = {
  id: number;
  company_id: number;
  product_id: number;
  quantity_produced: number;
  user_id: number;
  notes: string | null;
  created_at: string | null;
};

export type PaginatedProductionTransactions = {
  items: ProductionTransaction[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
};

export type ProduceResponse = {
  success: boolean;
  message: string;
  transaction_id?: number;
  inventory_changes?: Record<
    number,
    {
      product_sku: string;
      before: number;
      after: number;
    }
  >;
};

export type ApiKey = {
  id: number;
  name: string;
  key_prefix: string;
  expires_at: string;
  is_active: boolean;
  created_at: string;
  created_by_user_id: number;
};

export type ApiKeyCreateResponse = ApiKey & {
  raw_key: string;
};

export type ApiKeyCreate = {
  name: string;
  expires_at: string;
};

export type DashboardMonthlyPoint = {
  month: string;
  label: string;
  sales: number;
  purchases: number;
  receipts: number;
};

export type DashboardTopProduct = {
  product_id: number;
  name: string;
  quantity: number;
  revenue: number;
};

export type DashboardMetrics = {
  currency_code: string;
  catalog: {
    total_products: number;
    producible_products: number;
  };
  inventory: {
    tracked_products: number;
    total_units: number;
    low_stock_count: number;
    out_of_stock_count: number;
    stock_value: number;
  };
  sales: {
    sales_invoice_count: number;
    purchase_invoice_count: number;
    total_sales: number;
    total_purchases: number;
    this_month_sales: number;
    average_invoice_value: number;
  };
  receivables: {
    outstanding_amount: number;
    overdue_amount: number;
    overdue_count: number;
    paid_count: number;
    partial_count: number;
    unpaid_count: number;
  };
  payments: {
    received_total: number;
    paid_total: number;
    this_month_received: number;
  };
  charts: {
    monthly: DashboardMonthlyPoint[];
    top_products: DashboardTopProduct[];
  };
};

/** What a public share link can point at. */
export type ShareResourceType = 'invoice' | 'ledger_statement' | 'payment' | 'credit_note' | 'quotation' | 'sales_report';

/**
 * A public, tokenised URL for one document, handed to a customer over WhatsApp.
 *
 * `resource_id` is the invoice id, the *ledger* id for a statement, or the
 * payment id. `from_date`/`to_date` are only ever set for `ledger_statement` —
 * a statement without its period is not the same document.
 */
export type ShareLink = {
  id: number;
  token: string;
  /** Absolute, ready to paste. Built by the backend, not assembled here. */
  url: string;
  resource_type: ShareResourceType;
  resource_id: number;
  from_date: string | null;
  to_date: string | null;
  /** Sales reports only: `all`, `paid` or `unpaid`. */
  status_filter?: string | null;
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
};

// TDS (#768, #770). TaxWithholdingSection is declared once, above.

export type TdsSuggestion = {
  invoice_id: number;
  section_id: number;
  section_ref: string;
  act: number | string;
  nature: string;
  deduction_date: string;
  in_force: boolean;
  has_pan: boolean;
  base_amount: number;
  rate: number;
  amount: number;
  applies: boolean;
  reason: string | null;
  tax_year_total: number | null;
};
