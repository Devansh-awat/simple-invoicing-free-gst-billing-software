from sqlalchemy import JSON, Boolean, CheckConstraint, Column, Date, Integer, Numeric, String, Text, text
from sqlalchemy.orm import relationship

from src.db.base import Base


class CompanyProfile(Base):
    __tablename__ = "company_profiles"
    __table_args__ = (
        CheckConstraint(
            "default_pdf_paper IN ('a4', 'a5', 'thermal80', 'thermal58')",
            name="ck_company_profiles_default_pdf_paper",
        ),
        # Invoice design (#1307). NULL means "never picked": the design follows
        # DEFAULT_INVOICE_DESIGN in src/services/pdf_templates/invoice_design.py.
        CheckConstraint(
            "invoice_design IS NULL OR invoice_design IN ('standard', 'modern', 'classic')",
            name="ck_company_profiles_invoice_design",
        ),
        CheckConstraint(
            "invoice_accent IS NULL OR invoice_accent IN ('blue', 'maroon', 'green', 'orange', 'purple', 'black')",
            name="ck_company_profiles_invoice_accent",
        ),
        CheckConstraint(
            "invoice_logo_position IS NULL OR invoice_logo_position IN ('left', 'centre')",
            name="ck_company_profiles_invoice_logo_position",
        ),
        # GST registration type: see src/services/composition.py.
        CheckConstraint(
            "gst_registration_type IN ('regular', 'composition')",
            name="ck_company_profiles_gst_registration_type",
        ),
        CheckConstraint(
            "composition_category IS NULL OR composition_category IN ('trader', 'manufacturer', 'restaurant', 'services')",
            name="ck_company_profiles_composition_category",
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    address = Column(String, nullable=False)
    gst = Column(String, nullable=True)
    pan = Column(String(10), nullable=True)
    tan = Column(String(10), nullable=True)
    # Off by default (#770): deduct TDS on payments to suppliers. Needs a TAN.
    enable_purchase_tds = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    phone_number = Column(String, nullable=True)
    currency_code = Column(String, nullable=True)
    email = Column(String, nullable=True)
    website = Column(String, nullable=True)
    bank_name = Column(String, nullable=True)
    branch_name = Column(String, nullable=True)
    account_name = Column(String, nullable=True)
    account_number = Column(String, nullable=True)
    ifsc_code = Column(String, nullable=True)
    logo_data = Column(Text, nullable=True)
    logo_mime_type = Column(String(50), nullable=True)
    additional_company_info = Column(Text, nullable=True)
    # server_default so create_all() emits a DB-level default — raw-SQL data
    # migrations (e.g. the company-scope backfill) INSERT without this column.
    show_sku_on_pdf = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # The paper a PDF is laid out for when a print does not pick one: a4, a5,
    # thermal80 or thermal58 (src/services/pdf_paper.py). Emailed and share-link
    # PDFs always use it. server_default for the same reason as show_sku_on_pdf.
    default_pdf_paper = Column(String(16), nullable=False, default="a4", server_default=text("'a4'"))
    # server_default for the same reason as show_sku_on_pdf above.
    eway_enabled = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Guidance only, never a block. Rule 138(1) CGST Rules sets Rs 50,000; a State
    # may notify a different intra-state limit, which the company has to check.
    eway_local_threshold = Column(Numeric(12, 2), nullable=False, default=50000, server_default=text("50000"))
    eway_interstate_threshold = Column(Numeric(12, 2), nullable=False, default=50000, server_default=text("50000"))
    eway_always_show_button = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    # Off by default on purpose: switching it on makes printing an invoice mint a
    # publicly reachable share link for it, which is the owner's call to make.
    show_pay_qr_on_invoice = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Off by default: a tappable upi:// hand-off only goes through cleanly for a
    # registered merchant UPI ID, and only the owner knows whether theirs is one.
    show_upi_pay_button = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Off by default: TCS (s.394(1)) applies only to sellers of scrap, liquor, minerals,
    # forest produce, motor vehicles and similar goods (#769).
    enable_tcs = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Off by default: only a business with sales staff picks who made each sale
    # (#1456). It only tells the screens to show the feature; turning it off
    # deletes nothing, and the API still accepts a sales person on a bill.
    enable_sales_persons = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # How A4 sales invoices look (#1307): the design, Modern's accent colour (stored
    # by name, mapped to colours on the server) and the logo position. Read live
    # when a PDF is made, like show_sku_on_pdf. NULL = the default in invoice_design.py,
    # so every existing company keeps today's layout.
    invoice_design = Column(String(16), nullable=True)
    invoice_accent = Column(String(16), nullable=True)
    invoice_logo_position = Column(String(8), nullable=True)
    # Highlight styles and the bill's font for Modern and Classic (#1307 PR 2): a JSON
    # object such as {"serials": {"bold": true, "colour": "red"}, "font": "serif"},
    # read through resolve_text_styles (unknown keys and values are ignored). NULL =
    # nothing chosen = each design's own look; Standard never reads it. The
    # "is an object" CHECK is Postgres-only, so it lives in the migration
    # 20261204000001 (run on every start-up after create_all), not here: the tests
    # build this schema on SQLite too.
    invoice_text_styles = Column(JSON(none_as_null=True), nullable=True)
    # GST registration type. 'regular' (every company until it says otherwise)
    # issues tax invoices and files GSTR-1/GSTR-3B. 'composition' (section 10 CGST
    # Act) issues bills of supply with no GST on them and files CMP-08 quarterly
    # and GSTR-4 yearly. Read when a sales bill is saved: each bill keeps what it
    # was issued as (invoices.bill_of_supply), so switching never rewrites history.
    gst_registration_type = Column(String(16), nullable=False, default="regular", server_default=text("'regular'"))
    # Which composition rate applies (Rule 7 CGST Rules / Notification 2/2019-CT(Rate)):
    # trader, manufacturer, restaurant or services. NULL for a regular company.
    composition_category = Column(String(16), nullable=True)
    # The total composition rate in percent (CGST + SGST, split equally), e.g. 1.00.
    # Stored rather than derived so the owner can follow a rate change before the
    # app does. NULL = the category's default in src/services/composition.py.
    composition_rate = Column(Numeric(5, 2), nullable=True)
    # The date the company joined the composition scheme (the CMP-02 / registration
    # date). Quarters that end before it were filed as a regular dealer, so CMP-08
    # does not ask for them. NULL for a regular company.
    composition_since = Column(Date, nullable=True)
    terms = relationship("CompanyTerm", back_populates="company", order_by="CompanyTerm.serial_number", cascade="all, delete-orphan")
