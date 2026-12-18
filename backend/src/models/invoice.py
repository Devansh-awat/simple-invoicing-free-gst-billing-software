from sqlalchemy import JSON, Boolean, Column, Date, Index, Integer, ForeignKey, DateTime, Numeric, SmallInteger, String, Text, UniqueConstraint, text
from sqlalchemy.orm import relationship
from datetime import date, datetime
from src.db.base import Base


class Invoice(Base):
    __tablename__ = "invoices"
    # Numbers are unique per company, not per database: every company's series
    # starts at -001, and a global constraint would make one tenant's numbers
    # collide with (and reveal the volume of) another's.
    __table_args__ = (
        UniqueConstraint("company_id", "invoice_number", name="uq_invoices_company_invoice_number"),
        # At most one live invoice per quotation. Cancelled invoices stay behind as
        # history, and restoring one while a newer invoice is live hits this too.
        # Declared for both dialects: with postgresql_where alone, the SQLite test
        # schema would make the index fully unique and refuse a re-conversion.
        Index(
            "ux_invoices_active_source_quotation",
            "source_quotation_id",
            unique=True,
            postgresql_where=text("source_quotation_id IS NOT NULL AND status = 'active'"),
            sqlite_where=text("source_quotation_id IS NOT NULL AND status = 'active'"),
        ),
        # At most one live invoice per delivery challan, on the same terms.
        Index(
            "ux_invoices_active_source_challan",
            "source_challan_id",
            unique=True,
            postgresql_where=text("source_challan_id IS NOT NULL AND status = 'active'"),
            sqlite_where=text("source_challan_id IS NOT NULL AND status = 'active'"),
        ),
        # "Bills due to repeat" (#1225): this company's bills whose next date has come.
        Index("ix_invoices_company_repeat_next_date", "company_id", "repeat_next_date"),
        # A sales person's bills (#1456, and the per-person view in #1457).
        Index("ix_invoices_sales_person_id", "sales_person_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    invoice_number = Column(String, nullable=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id"), nullable=True, index=True)
    ledger_id = Column("buyer_id", Integer, ForeignKey("buyers.id"), nullable=True)
    ledger_name = Column("buyer_name", String, nullable=True)
    ledger_address = Column("buyer_address", String, nullable=True)
    ledger_gst = Column("buyer_gst", String, nullable=True)
    ledger_phone = Column("buyer_phone", String, nullable=True)
    # The buyer's PAN when TCS was applied; later ledger edits leave it alone.
    ledger_pan = Column("buyer_pan", String(10), nullable=True)
    company_name = Column(String, nullable=True)
    company_address = Column(String, nullable=True)
    company_gst = Column(String, nullable=True)
    company_phone = Column(String, nullable=True)
    company_email = Column(String, nullable=True)
    company_website = Column(String, nullable=True)
    company_currency_code = Column(String, nullable=True)
    company_bank_name = Column(String, nullable=True)
    company_branch_name = Column(String, nullable=True)
    company_account_name = Column(String, nullable=True)
    company_account_number = Column(String, nullable=True)
    company_ifsc_code = Column(String, nullable=True)
    voucher_type = Column(String, nullable=False, default="sales")
    # A bill of supply (section 31(3)(c) CGST Act, rule 49): a sale by a composition
    # dealer, which charges no GST. Fixed when the bill is first saved as a sale, from
    # the company's registration type then, so switching schemes never rewrites
    # bills already issued. False on purchases and on every bill before the column.
    bill_of_supply = Column(Boolean, nullable=False, default=False, server_default=text("false"))
    # Two-digit GST state code. Decides CGST/SGST or IGST on a sale. NULL on
    # purchases and on sales made before the column existed, which read the
    # state from the two GSTINs (see gst_tax_service.invoice_is_interstate).
    place_of_supply = Column(String(2), nullable=True)
    supplier_invoice_number = Column(String, nullable=True)
    reference_notes = Column(String, nullable=True)
    status = Column(String, nullable=False, default="active")
    cancelled_at = Column(DateTime, nullable=True)
    credit_status = Column(String, nullable=False, default="not_credited")
    created_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    taxable_amount = Column(Numeric(10, 2), nullable=False, default=0)
    total_tax_amount = Column(Numeric(10, 2), nullable=False, default=0)
    cgst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    sgst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    igst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    total_amount = Column(Numeric(10, 2), nullable=False)
    invoice_date = Column(DateTime, nullable=False, default=datetime.utcnow)
    due_date = Column(DateTime, nullable=True)
    tax_inclusive = Column(Boolean, nullable=False, default=False)
    apply_round_off = Column(Boolean, nullable=False, default=False)
    round_off_amount = Column(Numeric(5, 2), nullable=False, default=0)
    discount_type = Column(String(20), nullable=True)
    discount_value = Column(Numeric(10, 2), nullable=True)
    # Which way the document takes its bill discount (#1154). 'before_tax' shares it
    # over the lines' taxable values, so GST is on the discounted amount and each
    # line's share is in invoice_items.bill_discount_amount. 'after_tax' (every
    # document saved before #1154) took it off taxable + GST and stays that way.
    discount_mode = Column(String(20), nullable=False, default="before_tax", server_default=text("'before_tax'"))
    # TCS collected on the sale (#769). Copies of the section and rate as they stood
    # when the document was saved; never part of taxable_amount or the GST columns.
    tcs_section_id = Column(Integer, ForeignKey("tax_withholding_sections.id"), nullable=True)
    tcs_section_ref = Column(String(64), nullable=True)
    tcs_rate = Column(Numeric(7, 3), nullable=True)
    tcs_base_amount = Column(Numeric(10, 2), nullable=False, default=0, server_default=text("0"))
    tcs_amount = Column(Numeric(10, 2), nullable=False, default=0, server_default=text("0"))
    financial_year_id = Column(Integer, ForeignKey("financial_years.id"), nullable=True)
    shipping_address = Column(Text, nullable=True)
    shipping_address_label = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # Company branding fields snapped for per-invoice PDF rendering
    company_logo_data = Column(Text, nullable=True)
    company_logo_mime_type = Column(String(50), nullable=True)
    company_additional_info = Column(Text, nullable=True)
    company_terms_text = Column(Text, nullable=True)

    # The quotation or proforma this invoice was converted from. Kept for life, unless
    # the invoice is cancelled and the quotation is then edited: it no longer describes
    # this invoice, so update_quotation clears the link.
    source_quotation_id = Column(Integer, ForeignKey("quotations.id"), nullable=True)
    # The delivery challan this invoice was made from (#840). Never cleared: restoring
    # a cancelled invoice releases whatever the challan holds at that moment, so the
    # link stays right even after the challan is edited.
    source_challan_id = Column(Integer, ForeignKey("delivery_challans.id"), nullable=True)
    # Repeat every month (#1225). Only the newest bill of a series carries these:
    # making the next bill from it moves all three to the new bill. repeat_day is
    # 1-28, or 31 for the month's last day. repeat_next_date NULL = not repeating.
    repeat_day = Column(SmallInteger, nullable=True)
    repeat_until = Column(Date, nullable=True)
    repeat_next_date = Column(Date, nullable=True)
    # Who made the sale (#1456). Sales bills only; NULL = none picked, which is
    # every bill saved before the feature. A sales person is never deleted, so
    # the link never dangles; ON DELETE SET NULL only covers a company wipe.
    sales_person_id = Column(Integer, ForeignKey("sales_persons.id", ondelete="SET NULL"), nullable=True)

    ledger = relationship("Buyer", back_populates="invoices")
    # selectin: an invoice list reads the number off every row, and most rows have
    # none, so one IN query for the few that do rather than one query each.
    source_quotation = relationship("Quotation", lazy="selectin")
    source_challan = relationship("DeliveryChallan", lazy="selectin")
    sales_person = relationship("SalesPerson", lazy="selectin")
    items = relationship("InvoiceItem", back_populates="invoice", cascade="all, delete-orphan")
    payment_allocations = relationship("PaymentInvoiceAllocation", back_populates="invoice", cascade="all, delete-orphan")

    @property
    def source_quotation_number(self) -> str | None:
        return self.source_quotation.quotation_number if self.source_quotation else None

    @property
    def sales_person_name(self) -> str | None:
        return self.sales_person.name if self.sales_person else None

    @property
    def source_challan_number(self) -> str | None:
        return self.source_challan.challan_number if self.source_challan else None

    @property
    def source_challan_date(self) -> date | None:
        return self.source_challan.challan_date if self.source_challan else None


class InvoiceItem(Base):
    __tablename__ = "invoice_items"

    id = Column(Integer, primary_key=True, index=True)
    invoice_id = Column(Integer, ForeignKey("invoices.id"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    hsn_sac = Column(String, nullable=True)
    quantity = Column(Numeric(12, 3), nullable=False)
    unit_price = Column(Numeric(10, 2), nullable=False)
    gst_rate = Column(Numeric(5, 2), nullable=False, default=0)
    # On a bill of supply line only: the product's GST rate when the line was saved.
    # Never charged (gst_rate is 0 on such a line); CMP-08 reads it to tell a product
    # set to 0% (exempt or nil rated, which a trader pays no composition tax on)
    # from a taxable one. NULL everywhere else.
    catalogue_gst_rate = Column(Numeric(5, 2), nullable=True)
    taxable_amount = Column(Numeric(10, 2), nullable=False, default=0)
    tax_amount = Column(Numeric(10, 2), nullable=False, default=0)
    cgst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    sgst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    igst_amount = Column(Numeric(10, 2), nullable=False, default=0)
    line_total = Column(Numeric(10, 2), nullable=False)
    description = Column(Text, nullable=True)
    discount_type = Column(String(20), nullable=True)
    discount_value = Column(Numeric(10, 2), nullable=True)
    # This line's share of a 'before_tax' bill discount (#1154), already taken off
    # taxable_amount. 0 on 'after_tax' documents and on every line before #1154.
    bill_discount_amount = Column(Numeric(10, 2), nullable=False, default=0, server_default=text("0"))
    # Whether saving this line moved stock, fixed when the line is written. Undoing
    # the invoice (cancel, restore, edit, return) moves only what the line moved,
    # even if "Maintain inventory" was switched since (#905). NULL means unknown
    # and falls back to the product's current setting.
    stock_applied = Column(Boolean, nullable=True)
    # Whether this line carried serial numbers when it was written: its units are
    # the serial rows linked to the invoice. A line saved while the product was
    # untracked has none, so undoing it moves no serial even if "Track serials"
    # was switched on since (#1068). NULL means unknown and keeps the old rule.
    serials_applied = Column(Boolean, nullable=True)
    # The serial numbers this sale line went out with, written with the line. A
    # unit's sales_invoice_id is only its latest sale: a cancelled sale's units can
    # go out again on another invoice, which takes the link, so this is what the
    # cancelled invoice shows and takes back on restore (#1302). NULL: not
    # recorded (purchases, and sales the migration couldn't tell), so the linked
    # serial rows decide as before.
    billed_serials = Column(JSON, nullable=True)

    invoice = relationship("Invoice", back_populates="items")
