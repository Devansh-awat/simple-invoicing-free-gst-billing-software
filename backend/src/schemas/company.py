from datetime import date

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from src.core.validation import normalize_gstin, normalize_pan, normalize_tan, pan_from_gstin
from src.services import gst_tax_service
from src.services.pdf_paper import Paper
from src.services.pdf_templates.invoice_design import (
    DEFAULT_INVOICE_ACCENT,
    DEFAULT_INVOICE_DESIGN,
    DEFAULT_INVOICE_LOGO_POSITION,
    InvoiceAccentName,
    InvoiceDesignName,
    InvoiceFont,
    InvoiceLogoPosition,
)


# Highlight styles and the bill's font (#1307 PR 2). Every value is optional:
# null = as the design prints it. The colours are names from a short preset list
# (src/services/pdf_templates/invoice_design.py), never a hex value.
class InvoicePartStyle(BaseModel):
    """Serial / IMEI numbers and the item name: bold, italic, 4 colours."""

    model_config = ConfigDict(extra="forbid")

    bold: StrictBool | None = None
    italic: StrictBool | None = None
    colour: Literal["black", "design", "red", "green"] | None = None


class InvoiceDescriptionStyle(BaseModel):
    """The item description gets a little more: underline, 6 colours and a size."""

    model_config = ConfigDict(extra="forbid")

    bold: StrictBool | None = None
    italic: StrictBool | None = None
    underline: StrictBool | None = None
    colour: Literal["black", "grey", "design", "red", "green", "blue"] | None = None
    size: Literal["same", "smaller"] | None = None


class InvoiceTextStyles(BaseModel):
    model_config = ConfigDict(extra="forbid")

    serials: InvoicePartStyle = Field(default_factory=InvoicePartStyle)
    description: InvoiceDescriptionStyle = Field(default_factory=InvoiceDescriptionStyle)
    item_name: InvoicePartStyle = Field(default_factory=InvoicePartStyle)
    font: InvoiceFont | None = None


class CompanyTermOut(BaseModel):
    id: int
    company_id: int
    serial_number: int
    content: str

    class Config:
        from_attributes = True


class CompanyTermCreate(BaseModel):
    content: str

    @field_validator("content")
    @classmethod
    def validate_content_not_blank(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Term must not be blank")
        return normalized


class CompanyTermUpdate(BaseModel):
    content: str

    @field_validator("content")
    @classmethod
    def validate_content_not_blank(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Term must not be blank")
        return normalized


class CompanyProfileBase(BaseModel):
    name: str
    address: str = ""
    gst: str = ""
    pan: str | None = None
    tan: str | None = None
    # Off by default (#770). Turning it on needs a TAN. None in a request means
    # "leave it as it is"; responses always carry a bool. Optional rather than
    # defaulted, which keeps it short in the MCP tool schema.
    enable_purchase_tds: bool | None = None
    phone_number: str = ""
    currency_code: str | None = None
    email: str | None = None
    website: str | None = None
    bank_name: str | None = None
    branch_name: str | None = None
    account_name: str | None = None
    account_number: str | None = None
    ifsc_code: str | None = None
    additional_company_info: str | None = None
    show_sku_on_pdf: bool = False
    # None in a request means "leave it as it is"; responses always carry a value.
    default_pdf_paper: Paper | None = None
    eway_enabled: bool = True
    # le= is what NUMERIC(12, 2) can hold, so an oversized value is a 422 and not a 500.
    eway_local_threshold: float = Field(default=50000, ge=0, le=9999999999.99)
    eway_interstate_threshold: float = Field(default=50000, ge=0, le=9999999999.99)
    eway_always_show_button: bool = True
    show_pay_qr_on_invoice: bool = False
    show_upi_pay_button: bool = False
    # Optional TCS on sales invoices (#769). Off by default.
    # None in a request means "leave it as it is"; responses always carry a bool.
    # Optional rather than defaulted, which keeps it short in the MCP tool schema.
    enable_tcs: bool | None = None
    # Pick a sales person on sales bills (#1456). Off by default; same rule as
    # enable_tcs: None in a request keeps what is saved.
    enable_sales_persons: bool | None = None


class CompanyProfileUpdate(CompanyProfileBase):
    @field_validator("gst")
    @classmethod
    def validate_gst(cls, value: str) -> str:
        return normalize_gstin(value) or ""

    @field_validator("pan")
    @classmethod
    def validate_pan(cls, value: str | None) -> str | None:
        return normalize_pan(value)

    @field_validator("tan")
    @classmethod
    def validate_tan(cls, value: str | None) -> str | None:
        return normalize_tan(value)

    @model_validator(mode="after")
    def derive_pan_from_gstin(self):
        # Only when the request carries a GSTIN or a blank PAN: assigning here
        # marks `pan` as sent, and an update that sends neither keeps the saved
        # PAN (#1348).
        if not self.pan and {"pan", "gst"} & self.model_fields_set:
            self.pan = pan_from_gstin(self.gst)
        return self


class CompanyProfileOut(CompanyProfileBase):
    id: int
    default_pdf_paper: Paper = "a4"
    # The invoice design (#1307), as it prints: a never-picked value comes back as
    # its default. Not on CompanyProfileBase, so the company form's PUT (which
    # sends the whole form back) can never reset it; PUT /company/invoice-design
    # changes it.
    invoice_design: InvoiceDesignName = DEFAULT_INVOICE_DESIGN
    invoice_accent: InvoiceAccentName = DEFAULT_INVOICE_ACCENT
    invoice_logo_position: InvoiceLogoPosition = DEFAULT_INVOICE_LOGO_POSITION
    # Highlight styles and font (#1307 PR 2), as saved: null = the design's own look.
    invoice_text_styles: InvoiceTextStyles = Field(default_factory=InvoiceTextStyles)
    enable_purchase_tds: bool = False
    enable_tcs: bool = False
    enable_sales_persons: bool = False
    # GST registration type: regular (tax invoices, GSTR-1/3B) or composition (bills
    # of supply, CMP-08/GSTR-4). Not on CompanyProfileBase, so the company form's PUT
    # can never flip it; PUT /company/gst-registration changes it.
    gst_registration_type: Literal["regular", "composition"] = "regular"
    composition_category: Literal["trader", "manufacturer", "restaurant", "services"] | None = None
    # The total rate in force (CGST + SGST), stored or the category's default.
    composition_rate: float | None = None
    # True when the owner typed their own rate; False when the category default applies.
    composition_rate_custom: bool = False
    composition_since: date | None = None
    logo_data: str | None = None
    logo_mime_type: str | None = None
    terms: list[CompanyTermOut] = []

    class Config:
        from_attributes = True


class InvoiceDesignUpdate(BaseModel):
    """PUT /company/invoice-design: all three, so the saved design is never half-set.

    ``invoice_text_styles`` (#1307 PR 2) is optional: left out, the saved styles
    stay; sent, it replaces them (``null`` or ``{}`` clears them)."""

    invoice_design: InvoiceDesignName
    invoice_accent: InvoiceAccentName
    invoice_logo_position: InvoiceLogoPosition
    invoice_text_styles: InvoiceTextStyles | None = None


class GstRegistrationUpdate(BaseModel):
    """PUT /company/gst-registration.

    ``composition_rate`` is the total percent (CGST + SGST). Left out or null, the
    category's rate under the current rules applies.
    """

    gst_registration_type: Literal["regular", "composition"]
    composition_category: Literal["trader", "manufacturer", "restaurant", "services"] | None = None
    composition_rate: float | None = Field(default=None, gt=0, le=28)
    # The date the company joined the scheme (from the CMP-02 order or registration).
    composition_since: date | None = None

    @model_validator(mode="after")
    def category_for_composition(self):
        if self.gst_registration_type == "composition":
            if self.composition_category is None:
                raise ValueError("Pick a composition category: trader, manufacturer, restaurant or services.")
            if self.composition_since is None:
                raise ValueError("Enter the date the company joined the composition scheme.")
            if self.composition_since < date(2017, 7, 1):
                raise ValueError("GST started on 1 July 2017: the scheme date cannot be earlier.")
            # India's date, not the server's UTC one: today is never refused in India.
            if self.composition_since > gst_tax_service.india_today():
                raise ValueError("The date you joined the composition scheme cannot be in the future.")
        if self.gst_registration_type == "regular":
            self.composition_category = None
            self.composition_rate = None
            self.composition_since = None
        return self


class CompositionCategoryInfo(BaseModel):
    key: str
    label: str
    default_rate: float
    tax_base: str
    turnover_limit_note: str
    source: str


class CompanyProfileOutWithLogo(CompanyProfileOut):
    """Extended output that includes logo as base64 data URI for frontend display."""
    logo_url: str | None = None


class CompanyListItem(BaseModel):
    id: int
    name: str
    gst: str = ""
    currency_code: str | None = None
    is_active: bool = False

    class Config:
        from_attributes = True


class CompanySelectOut(BaseModel):
    active_company_id: int


class CompanyCreationCapOut(BaseModel):
    max_companies: int
    current_companies: int
    can_create_company: bool
