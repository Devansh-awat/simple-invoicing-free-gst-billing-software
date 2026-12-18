from datetime import date, datetime
from pydantic import BaseModel, Field, ValidationInfo, field_validator, model_validator
from pydantic.json_schema import SkipJsonSchema
from typing import List, Literal, Optional
from src.schemas.ledger import LedgerOut
from src.schemas.ledger_address import ShippingAddressInline
from src.core.document_limits import MONEY_LIMIT, QUANTITY_LIMIT
from src.core.quantity import Quantity
from src.core.validation import normalize_hsn_sac, normalize_place_of_supply

DUE_DATE_BEFORE_INVOICE_DATE = "Due date can't be before the invoice date"


def _validate_discount_value(
    value: float | None, info: ValidationInfo
) -> float | None:
    """Reject negative discounts, and percentage discounts over 100.

    The sibling ``discount_type`` field is declared before ``discount_value``
    in both models below, so it is already present in ``info.data``.
    A net discount has no percentage cap here: whether it fits depends on the
    line or bill amount, which only the processor knows, so the processor
    refuses a flat discount larger than that amount (#1251).
    """
    if value is None:
        return value
    if value < 0:
        raise ValueError("discount_value must be greater than or equal to 0")
    if info.data.get("discount_type") == "percentage" and value > 100:
        raise ValueError(
            "discount_value must be less than or equal to 100 "
            "when discount_type is percentage"
        )
    return value


def _check_tcs_rate(value: float | None) -> float | None:
    """0 to 100 percent. Checked here rather than with Field(ge=, le=), which would
    add to every MCP tool schema that carries the field (the tool list has a size
    budget, see tests/mcp/test_gating.py)."""
    if value is not None and not 0 <= value <= 100:
        raise ValueError("tcs_rate must be between 0 and 100")
    return value


def _check_tcs_amount(value: float | None) -> float | None:
    if value is not None and not 0 <= value < MONEY_LIMIT:
        raise ValueError(f"tcs_amount must be at least 0 and below {MONEY_LIMIT:,}")
    return value


class InvoiceItemCreate(BaseModel):
    product_id: int
    quantity: Quantity = Field(lt=QUANTITY_LIMIT, allow_inf_nan=False)
    unit_price: float | None = Field(default=None, ge=0, lt=MONEY_LIMIT, allow_inf_nan=False)
    description: str | None = None
    discount_type: Literal["percentage", "net"] | None = None
    discount_value: float | None = Field(default=None, lt=MONEY_LIMIT, allow_inf_nan=False)

    @field_validator("product_id")
    @classmethod
    def _check_product_id(cls, value: int) -> int:
        # A line whose product was typed but never picked arrives as 0. Say
        # what to do, not "Product 0 not found".
        if value <= 0:
            raise ValueError("Choose a product from the list for every line.")
        return value

    @field_validator("discount_value", mode="after")
    @classmethod
    def _check_discount_value(
        cls, value: float | None, info: ValidationInfo
    ) -> float | None:
        return _validate_discount_value(value, info)
    # Per-line overrides of the product master. Marketplace purchases must book the
    # SELLER's rate and HSN — if the buyer's local product carries a different rate,
    # the two legally-linked invoices would disagree on tax. None = use the product.
    gst_rate: float | None = Field(default=None, ge=0, le=100)
    hsn_sac: str | None = None

    @field_validator("hsn_sac")
    @classmethod
    def validate_hsn_sac(cls, value: str | None) -> str | None:
        return normalize_hsn_sac(value)
    # One code per unit on a serial-tracked product; the count must equal
    # quantity. None / [] on any other product.
    serial_numbers: list[str] | None = None


class InvoiceRepeatIn(BaseModel):
    # Repeat a sales bill every month (#1225). day: 1-28, or 31 for the month's last
    # day. A comment, not a docstring: a docstring would join the MCP tool schemas.
    day: int
    until: date | None = None


class InvoiceCreate(BaseModel):
    ledger_id: int
    voucher_type: Literal["sales", "purchase"] = "sales"
    invoice_date: Optional[date] = None
    due_date: Optional[date] = None
    supplier_invoice_number: str | None = None
    reference_notes: str | None = None
    tax_inclusive: bool = False
    apply_round_off: bool = False
    discount_type: Literal["percentage", "net"] | None = None
    discount_value: float | None = Field(default=None, lt=MONEY_LIMIT, allow_inf_nan=False)
    # Which way the bill discount is taken (#1154). Left out: before GST on a new
    # invoice, the stored way on an edit. "before_tax" switches an old invoice.
    discount_mode: Literal["before_tax", "after_tax"] | None = None
    shipping_address_same_as_billing: bool = True
    shipping_address_id: int | None = None
    new_shipping_address: ShippingAddressInline | None = None
    # Two-digit GST state code of a sale. None takes the buyer's GSTIN state, or
    # the seller's own state for a buyer with no GSTIN.
    place_of_supply: str | None = None
    # TCS (#769). The section must be a TCS row in force on the document date. A rate
    # left out is suggested for the buyer; an amount left out is base x rate. Typed
    # values always win: the app suggests, the user decides.
    tcs_section_id: int | None = None
    tcs_rate: float | None = Field(default=None, allow_inf_nan=False)
    tcs_amount: float | None = Field(default=None, allow_inf_nan=False)
    # Repeat every month (#1225). On an edit, left out keeps the repeat as it is and
    # null turns it off. repeat_from_invoice_id (create only): the due bill this one
    # is made from; the repeat moves from that bill to this one.
    repeat: InvoiceRepeatIn | None = None
    repeat_from_invoice_id: int | None = None
    # Create only, analytics only: the bill the composer's Duplicate copied. Never
    # stored; it only lets `invoice_created` say source "duplicate" and
    # `invoice_duplicated` carry the source id.
    duplicated_from_invoice_id: SkipJsonSchema[int | None] = None
    # Who made the sale (#1456), sales bills only. On an edit, left out keeps the
    # stored sales person and null clears it. On a new bill, sending it (null too)
    # also sets the person the customer's next bill starts with (#1815); left out
    # leaves that as it is.
    sales_person_id: int | None = None
    items: List[InvoiceItemCreate]

    @field_validator("tcs_rate")
    @classmethod
    def _tcs_rate_in_range(cls, value: float | None) -> float | None:
        return _check_tcs_rate(value)

    @field_validator("tcs_amount")
    @classmethod
    def _tcs_amount_in_range(cls, value: float | None) -> float | None:
        return _check_tcs_amount(value)

    @field_validator("place_of_supply")
    @classmethod
    def _check_place_of_supply(cls, value: str | None) -> str | None:
        return normalize_place_of_supply(value)

    @field_validator("discount_value", mode="after")
    @classmethod
    def _check_discount_value(
        cls, value: float | None, info: ValidationInfo
    ) -> float | None:
        return _validate_discount_value(value, info)

    @model_validator(mode="after")
    def _check_due_date_not_before_invoice_date(self) -> "InvoiceCreate":
        # A bill cannot fall due before it is dated (#1250); the same day is fine.
        # Without an invoice_date the bill takes today's date or keeps its stored
        # one, so InvoiceProcessor.apply_payload checks that case.
        if (
            self.invoice_date is not None
            and self.due_date is not None
            and self.due_date < self.invoice_date
        ):
            raise ValueError(DUE_DATE_BEFORE_INVOICE_DATE)
        return self


class InvoiceItemOut(BaseModel):
    id: int
    product_id: int
    product_name: str | None = None
    hsn_sac: str | None = None
    quantity: float
    unit_price: float
    gst_rate: float
    # Bill of supply lines only: the product rate kept for CMP-08, never charged.
    catalogue_gst_rate: float | None = None
    taxable_amount: float
    tax_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    line_total: float
    description: str | None = None
    discount_type: str | None = None
    discount_value: float | None = None
    # This line's share of a before-GST bill discount (#1154), already off taxable_amount.
    bill_discount_amount: float = 0
    serial_numbers: list[str] = Field(default_factory=list)
    # Whether the line carried serial numbers when it was saved. False: it was
    # billed before "Track serials" was on and takes none on an edit. None: no
    # record, so the product's current setting decides (#1104).
    serials_applied: bool | None = None
    # Units active credit notes (not discounts) already took back (#1600). Only
    # the list and the single-invoice read fill it; elsewhere it stays 0.
    returned_quantity: float = 0

    class Config:
        from_attributes = True


class InvoiceCreditNoteRef(BaseModel):
    """An active credit or debit note made against a bill (#1708)."""

    id: int
    credit_note_number: str
    total_amount: float


class InvoiceOut(BaseModel):
    id: int
    invoice_number: str | None = None
    ledger_id: int | None = None
    ledger_name: str | None = None
    ledger_address: str | None = None
    ledger_gst: str | None = None
    ledger_phone: str | None = None
    company_name: str | None = None
    company_address: str | None = None
    company_gst: str | None = None
    company_phone: str | None = None
    company_email: str | None = None
    company_website: str | None = None
    company_currency_code: str | None = None
    company_bank_name: str | None = None
    company_branch_name: str | None = None
    company_account_name: str | None = None
    company_account_number: str | None = None
    company_ifsc_code: str | None = None
    company_logo_data: str | None = None
    company_logo_mime_type: str | None = None
    company_additional_info: str | None = None
    company_terms_text: str | None = None
    voucher_type: str
    # A composition dealer's sale: a bill of supply with no GST (rule 49).
    bill_of_supply: bool = False
    place_of_supply: str | None = None
    supplier_invoice_number: str | None = None
    reference_notes: str | None = None
    status: str = "active"
    cancelled_at: datetime | None = None
    credit_status: str = "not_credited"
    # Active (not cancelled) notes against this bill and their total, for the
    # chip in the feed and the invoice view (#1708); credited_amount is this
    # bill's own share of them. Only the list and the
    # single-bill read fill them; elsewhere they stay empty.
    credited_amount: float = 0
    credit_notes: list[InvoiceCreditNoteRef] = []
    ledger: LedgerOut | None = None
    taxable_amount: float
    total_tax_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    total_amount: float
    invoice_date: datetime
    due_date: datetime | None = None
    paid_amount: float = 0
    # TDS kept back on this invoice (#768, #770); settles it like cash.
    tds_amount: float = 0
    remaining_amount: float = 0
    outstanding_amount: float = 0
    payment_status: str = "unpaid"
    due_in_days: int | None = None
    # Dues page only: what we owe this ledger on open purchase invoices, and
    # its open receivable net of that. Display only; allocation is unaffected.
    ledger_payable_amount: float = 0
    ledger_net_receivable: float | None = None
    tax_inclusive: bool = False
    apply_round_off: bool = False
    round_off_amount: float = 0
    discount_type: str | None = None
    discount_value: float | None = None
    discount_mode: str = "after_tax"
    tcs_section_id: int | None = None
    tcs_section_ref: str | None = None
    tcs_rate: float | None = None
    tcs_base_amount: float = 0
    tcs_amount: float = 0
    financial_year_id: Optional[int] = None
    shipping_address: str | None = None
    shipping_address_label: str | None = None
    source_quotation_id: int | None = None
    source_quotation_number: str | None = None
    source_challan_id: int | None = None
    source_challan_number: str | None = None
    source_challan_date: date | None = None
    # Monthly repeat (#1225): set only on the newest bill of a series.
    repeat_day: int | None = None
    repeat_until: date | None = None
    repeat_next_date: date | None = None
    # Who made the sale (#1456). The name is read live, so a rename shows on
    # every bill; a deactivated person still shows on the bills that have them.
    sales_person_id: int | None = None
    sales_person_name: str | None = None
    warnings: List[str] = Field(default_factory=list)
    created_at: datetime
    items: list[InvoiceItemOut] = Field(default_factory=list)

    class Config:
        from_attributes = True


class PaginatedInvoiceOut(BaseModel):
    class SummaryMeta(BaseModel):
        total_listed: float
        credit_total: float
        debit_total: float
        cancelled_total: float
        active_total: float
        others_total: float
        visible_page_total: float
        visible_page_count: int
        filtered_count: int
        include_cancelled: bool
        financial_year_id: int | None = None

    items: list[InvoiceOut]
    total: int
    page: int
    page_size: int
    total_pages: int
    summary: SummaryMeta


class InvoiceRepeatOut(BaseModel):
    """A bill that repeats every month (#1225). No next date: the series has ended."""
    id: int
    invoice_number: str | None = None
    ledger_name: str | None = None
    total_amount: float
    repeat_day: int | None = None
    repeat_until: date | None = None
    repeat_next_date: date | None = None

    class Config:
        from_attributes = True


class DueToRepeatOut(BaseModel):
    # The server's India date, so the UI says "Due today" by it, never the browser's.
    as_of_date: date
    items: list[InvoiceRepeatOut]


class DuesAgeingBucketOut(BaseModel):
    key: str
    label: str
    invoice_count: int
    total_remaining: float


class DuesAgeingOut(BaseModel):
    as_of_date: date
    buckets: list[DuesAgeingBucketOut]
    total_invoice_count: int
    total_remaining: float


class OutstandingInvoiceOut(BaseModel):
    id: int
    invoice_number: str | None = None
    invoice_date: datetime
    due_date: datetime | None = None
    total_amount: float
    # Before GST: the base TDS is worked out on (#768, #770).
    taxable_amount: float = 0
    paid_amount: float = 0
    tds_amount: float = 0
    remaining_amount: float = 0
    outstanding_amount: float = 0
    payment_status: str = "unpaid"
    due_in_days: int | None = None
    suggested_allocation_amount: float | None = None

    class Config:
        from_attributes = True
