from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

from src.core.document_limits import MONEY_LIMIT
from src.core.validation import normalize_gstin, normalize_gstin_format, normalize_pan, pan_from_gstin

# Opening balances are stored as signed NUMERIC(10, 2) payment amounts.
# Half a paisa below the limit already rounds up to an unrepresentable value.
_OPENING_BALANCE_LIMIT = MONEY_LIMIT - 0.005


def stored_opening_balance(opening_balance: float) -> Decimal:
    """The opening balance as the Numeric(10, 2) column will hold it, so "zero" is judged after rounding (#1366)."""
    return Decimal(str(opening_balance)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class LedgerCreate(BaseModel):
    name: str
    # Only the name is required (#955): a walk-in customer often has no address
    # or phone. Left out, null and blank all mean "none", stored as "" because
    # the columns are NOT NULL.
    address: str = ""
    gst: str | None = None
    pan: str | None = None
    party_type: str | None = None
    # s.394(2) declaration from the buyer: suggest no TCS on sales to them (#769).
    # None (left out) is false on create and unchanged on update.
    tcs_declaration_received: bool | None = None
    opening_balance: float | None = Field(
        default=None, gt=-_OPENING_BALANCE_LIMIT, lt=_OPENING_BALANCE_LIMIT, allow_inf_nan=False,
    )
    phone_number: str = ""
    email: str | None = None
    website: str | None = None
    bank_name: str | None = None
    branch_name: str | None = None
    account_name: str | None = None
    account_number: str | None = None
    ifsc_code: str | None = None

    @field_validator("gst")
    @classmethod
    def validate_gst(cls, value: str | None) -> str | None:
        return normalize_gstin(value)

    @field_validator("pan")
    @classmethod
    def validate_pan(cls, value: str | None) -> str | None:
        return normalize_pan(value)

    @field_validator("party_type")
    @classmethod
    def validate_party_type(cls, value: str | None) -> str | None:
        if value is not None and value not in {"individual", "huf", "company", "firm", "other"}:
            raise ValueError("Party type must be individual, huf, company, firm or other")
        return value

    @model_validator(mode="after")
    def derive_pan_from_gstin(self):
        # Only when the request carries a GSTIN or a blank PAN: assigning here
        # marks `pan` as sent, and an update that sends neither keeps the saved
        # PAN (#1348).
        if not self.pan and {"pan", "gst"} & self.model_fields_set:
            self.pan = pan_from_gstin(self.gst)
        return self

    @field_validator("name")
    @classmethod
    def validate_required_text_not_blank(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Value must not be blank")
        return normalized

    @field_validator("address", "phone_number", mode="before")
    @classmethod
    def optional_text_to_empty(cls, value):
        return "" if value is None else value

    @field_validator("address", "phone_number")
    @classmethod
    def strip_optional_text(cls, value: str) -> str:
        return value.strip()


class LedgerOut(BaseModel):
    id: int
    name: str
    address: str
    gst: str = ""
    pan: str | None = None
    party_type: str | None = None
    tcs_declaration_received: bool = False
    opening_balance: float | None = None
    # Closing balance to date (debit - credit); only populated where the caller
    # asks for it, since it costs extra aggregates.
    balance: float | None = None
    phone_number: str
    email: str | None = None
    website: str | None = None
    bank_name: str | None = None
    branch_name: str | None = None
    account_name: str | None = None
    account_number: str | None = None
    ifsc_code: str | None = None
    # The sales person a new sales bill for this customer starts with (#1815). They
    # may have been deactivated since.
    last_sales_person_id: int | None = None

    @field_validator("gst", mode="before")
    @classmethod
    def normalize_gst_output(cls, value: str | None) -> str:
        normalized = normalize_gstin_format(value)
        return normalized or ""

    class Config:
        from_attributes = True


class PaginatedLedgerOut(BaseModel):
    items: list[LedgerOut]
    total: int
    page: int
    page_size: int
    total_pages: int


class LedgerEntryCountsOut(BaseModel):
    """What deleting a ledger cancels (#1050). Opening balance is yes or no."""

    sales_invoices: int = 0
    purchase_invoices: int = 0
    receipts: int = 0
    payments: int = 0
    opening_balance: bool = False
    credit_notes: int = 0
    delivery_challans: int = 0
    quotations: int = 0
    share_links: int = 0


class LedgerDeletePreviewOut(BaseModel):
    ledger_id: int
    ledger_name: str
    # Anything at all points at the ledger, cancelled or not. False: a plain delete
    # removes it. True: only deleting it with its entries can.
    has_entries: bool
    to_cancel: LedgerEntryCountsOut
    # An invoice to cancel is dated before this month, so it may already be in a
    # GSTR-1 that was filed.
    has_invoices_from_earlier_months: bool


class LedgerDeleteWithEntriesOut(BaseModel):
    message: str
    cancelled: LedgerEntryCountsOut


class LedgerStatementInvoiceAllocation(BaseModel):
    invoice_id: int
    invoice_number: str | None = None
    invoice_date: datetime | None = None
    due_date: datetime | None = None
    payment_status: str | None = None
    allocated_amount: float
    tds_amount: float = 0
    tds_section_ref: str | None = None


class LedgerStatementEntry(BaseModel):
    entry_id: int
    entry_type: str  # "invoice", "payment", "credit_note" or "tds"
    date: datetime
    voucher_type: str
    reference_number: str | None = None  # Invoice number, payment number, or credit note number
    particulars: str
    debit: float
    credit: float
    # Signed running balance after this entry (debit side positive), rounded
    # to 2 places by the statement builder. The screen and PDF only format
    # it, so they always agree with the CSV.
    balance: float = 0.0
    account_display_name: str | None = None
    account_type: str | None = None
    # The cheque no / txn id the user typed on the voucher. Distinct from
    # reference_number above, which is the voucher's own number.
    payment_reference: str | None = None
    # Free-text note the user typed on the voucher; surfaced on the statement so
    # it does not stay buried in the receipt.
    notes: str | None = None
    invoice_allocations: list[LedgerStatementInvoiceAllocation] = Field(default_factory=list)


class LedgerStatementOut(BaseModel):
    ledger: LedgerOut
    from_date: date
    to_date: date
    opening_balance: float
    period_debit: float
    period_credit: float
    closing_balance: float
    entries: list[LedgerStatementEntry]
    fy_label: str | None = None
    financial_year_id: int | None = None


class DayBookEntry(BaseModel):
    entry_id: int
    entry_type: str  # "invoice" or "payment"
    date: datetime
    voucher_type: str
    reference_number: str | None = None  # Invoice number, payment number, or credit note number
    ledger_name: str
    particulars: str
    debit: float
    credit: float
    account_display_name: str | None = None
    account_type: str | None = None


class DayBookOut(BaseModel):
    from_date: date
    to_date: date
    total_debit: float
    total_credit: float
    entries: list[DayBookEntry]
    fy_label: str | None = None
    financial_year_id: int | None = None


class TaxLedgerEntry(BaseModel):
    entry_id: int
    entry_type: str  # "invoice" or "credit_note"
    date: datetime
    voucher_type: str
    source_voucher_type: str  # "sales" or "purchase"
    reference_number: str
    ledger_name: str
    ledger_gst: str | None = None
    particulars: str
    gst_rate: float
    taxable_amount: float
    debit_taxable: float = 0.0
    credit_taxable: float = 0.0
    debit_cgst: float
    debit_sgst: float
    debit_igst: float
    debit_total_tax: float
    credit_cgst: float
    credit_sgst: float
    credit_igst: float
    credit_total_tax: float
    # A credit note past the Section 34 deadline: listed with its value, but it
    # takes no GST off and is left out of the totals, as in GSTR-1 and GSTR-3B.
    gst_excluded: bool = False


class TaxLedgerTotals(BaseModel):
    debit_taxable: float = 0.0
    credit_taxable: float = 0.0
    net_taxable: float = 0.0
    debit_cgst: float
    debit_sgst: float
    debit_igst: float
    debit_total_tax: float
    credit_cgst: float
    credit_sgst: float
    credit_igst: float
    credit_total_tax: float
    net_cgst: float
    net_sgst: float
    net_igst: float
    net_total_tax: float
    # Taxable value plus the tax on it — what the voucher was actually raised
    # for, and the figure that has to tie back to the books.
    debit_gross: float = 0.0
    credit_gross: float = 0.0
    net_gross: float = 0.0


class TaxLiabilityBucket(BaseModel):
    """One tax head's road from what was collected to what has to be paid."""

    output_tax: float = 0.0
    input_credit: float = 0.0
    credit_used: float = 0.0
    payable: float = 0.0
    credit_carried_forward: float = 0.0


class TaxLiability(BaseModel):
    cgst: TaxLiabilityBucket = TaxLiabilityBucket()
    sgst: TaxLiabilityBucket = TaxLiabilityBucket()
    igst: TaxLiabilityBucket = TaxLiabilityBucket()
    output_tax: float = 0.0
    input_credit: float = 0.0
    credit_used: float = 0.0
    payable: float = 0.0
    credit_carried_forward: float = 0.0


class TaxLedgerOut(BaseModel):
    from_date: date
    to_date: date
    voucher_type: str | None = None
    gst_rate: float | None = None
    entries: list[TaxLedgerEntry]
    totals: TaxLedgerTotals
    liability: TaxLiability = TaxLiability()
    # False for a composition company: no input tax credit (s.10(4)), so there is no
    # set-off and ``liability`` stays empty. ``itc_note`` says why, for the screen.
    itc_eligible: bool = True
    itc_note: str | None = None
    fy_label: str | None = None
    financial_year_id: int | None = None
    # Set only when the caller asked for a page of entries; totals and liability
    # still cover every entry.
    page: int | None = None
    page_size: int | None = None
    total: int | None = None
    total_pages: int | None = None


# ── GSTR-1 Schemas ────────────────────────────────────────────────────────


class Gstr1ValidationError(BaseModel):
    invoice_number: str
    field: str
    message: str
    severity: str = "error"  # "error" | "warning"
    # Machine-readable identity for grouping missing-HSN export issues (#1592).
    product_id: int | None = None
    item_name: str | None = None
    code: str | None = None
    # Active credit notes against the bill on a missing-HSN row (#1670).
    credit_note_numbers: list[str] | None = None
    # A credit note's missing-HSN row on a bill from an earlier month (#1690).
    # invoice_number stays the note's number.
    bill_number: str | None = None
    bill_date: date | None = None
    credit_note_number: str | None = None
    credit_note_date: date | None = None


class Gstr1ValidationResult(BaseModel):
    status: str  # "valid" | "invalid"
    errors: list[Gstr1ValidationError] = []
    total_invoices: int = 0
    valid_invoices: int = 0
    invalid_invoices: int = 0


class Gstr1CategorySummary(BaseModel):
    invoice_count: int = 0
    taxable_value: float = 0.0
    cgst: float = 0.0
    sgst: float = 0.0
    igst: float = 0.0
    total_tax: float = 0.0


class Gstr1HsnSummaryItem(BaseModel):
    hsn_code: str
    description: str | None = None
    uqc: str = "NOS"
    gst_rate: float = 0.0
    category: Literal["B2B", "B2C"] | None = None
    quantity: float = 0.0
    taxable_value: float = 0.0
    cgst: float = 0.0
    sgst: float = 0.0
    igst: float = 0.0
    total_tax: float = 0.0


class Gstr1DocSummary(BaseModel):
    total_invoices: int = 0
    total_credit_notes: int = 0
    total_debit_notes: int = 0
    cancelled_invoices: int = 0
    cancelled_credit_notes: int = 0


class Gstr1Summary(BaseModel):
    from_date: date
    to_date: date
    gstin: str | None = None
    b2b: Gstr1CategorySummary = Gstr1CategorySummary()
    b2cl: Gstr1CategorySummary = Gstr1CategorySummary()
    b2cs: Gstr1CategorySummary = Gstr1CategorySummary()
    credit_notes: Gstr1CategorySummary = Gstr1CategorySummary()
    debit_notes: Gstr1CategorySummary = Gstr1CategorySummary()
    nil_rated: Gstr1CategorySummary = Gstr1CategorySummary()
    exempt: Gstr1CategorySummary = Gstr1CategorySummary()
    non_gst: Gstr1CategorySummary = Gstr1CategorySummary()
    # Invoices with lines at 0% and those lines' value. They are in the B2B, B2CL
    # or B2CS figures above; the export files them at rate 0.
    zero_rate_invoices: int = 0
    zero_rate_value: float = 0.0
    hsn_summary: list[Gstr1HsnSummaryItem] = []
    doc_summary: Gstr1DocSummary = Gstr1DocSummary()


# ── GSTR-1 JSON Export (GSTN-compatible) ──────────────────────────────────


class Gstr1B2BInvoice(BaseModel):
    inum: str  # Invoice Number
    idt: str   # Invoice Date (YYYY-MM-DD)
    val: float  # Invoice Value
    pos: str    # Place of Supply (state code, 2 digits)
    rchrg: str = "N"  # Reverse Charge
    inv_typ: str = "R"  # Invoice Type
    itms: list[dict] = []  # Items with tax breakdown


class Gstr1B2B(BaseModel):
    ctin: str  # Customer GSTIN
    inv: list[Gstr1B2BInvoice] = []


class Gstr1B2CLInvoice(BaseModel):
    inum: str
    idt: str
    val: float
    pos: str
    inv_typ: str = "R"
    itms: list[dict] = []


class Gstr1B2CSItem(BaseModel):
    ty: str   # Supply Type (inter/intra)
    hsn_sc: str
    txval: float
    irt: float  # IGST Rate
    crt: float  # CGST Rate
    srt: float  # SGST Rate
    iamt: float
    camt: float
    samt: float


class Gstr1JsonExport(BaseModel):
    gstin: str
    fp: str  # Filing Period (MMYYYY)
    b2b: list[dict] = []
    b2cl: list[dict] = []
    b2cs: list[dict] = []
    cdnr: list[dict] = []
    hsn: dict = {}
    doc_issue: dict = {}
