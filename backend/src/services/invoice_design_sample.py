"""The sample bill behind "Preview with sample bill" in Settings → Company (#1307).

Built in memory only: nothing here is added to a session, so the preview never
creates an invoice, a product or a customer. It is clearly fake rather than
watermarked (Naina, #1307 v3): number ``SAMPLE-001``, buyer ``Sample Customer`` in
the company's own state (so it shows CGST + SGST and keeps the "Tax Invoice"
title), with the well-known dummy PAN in its GSTIN. Everything about the seller
(name, address, logo, terms, bank accounts) is the company's own, so the shop
judges the design on its own details.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from src.models.company import CompanyProfile
from src.models.company_account import CompanyAccount
from src.services.composition import is_composition
from src.models.invoice import Invoice, InvoiceItem
from src.models.product import Product
from src.services.document_totals import snapshot_company_fields
from src.services.gst_tax_service import india_today
from src.services.pdf_paper import render_pdf
from src.services.pdf_templates import _build_multi_copy_invoice_html
from src.services.pdf_templates.design_parts import gstin_state_code
from src.services.pdf_templates.invoice_design import InvoiceDesign

SAMPLE_INVOICE_NUMBER = "SAMPLE-001"
SAMPLE_CUSTOMER = "Sample Customer"
# The well-known dummy PAN; the GSTIN is the company's state code + this.
SAMPLE_GSTIN_SUFFIX = "ABCDE1234F1Z5"

# Naina's demo bill (themes-v2/common.py): a phone with a description and 2 IMEIs,
# a power bank with 6 serials, two rice lines on the same HSN (they merge in the
# HSN summary) and one more line.
# (name, description, serials, hsn, qty, unit, price, gst %)
_LINES = [
    ("Smartphone X2 (4 GB / 128 GB)", "Colour: Black, 1 year brand warranty",
     ["861234567890123", "861234567890131"], "8517", 2, "Pieces", "9999.00", 18),
    ("Power Bank 10000 mAh", "", [f"PB10K24A0{131 + k}" for k in range(6)], "8507", 6, "Pieces", "799.00", 18),
    ("Basmati Rice 5kg", "", [], "1006", 10, "Bag", "450.00", 5),
    ("Sona Masoori Rice 10kg", "New crop", [], "1006", 5, "Bag", "620.00", 5),
    ("Detergent Powder 1kg", "", [], "3402", 6, "Pieces", "110.00", 18),
]


def _q(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def build_sample_invoice(company: CompanyProfile) -> tuple[Invoice, list[Product], dict[int, list[str]]]:
    """``(invoice, products, serials)`` for the sample bill. Never persisted."""
    state = gstin_state_code(company.gst)
    products: list[Product] = []
    items: list[InvoiceItem] = []
    serials: dict[int, list[str]] = {}
    # A composition dealer's sample is a bill of supply: no GST on any line.
    bill_of_supply = is_composition(company)
    for pid, (name, desc, nums, hsn, qty, unit, price, gst) in enumerate(_LINES, start=1):
        catalogue_rate = Decimal(gst)
        if bill_of_supply:
            gst = 0
        products.append(Product(id=pid, name=name, hsn_sac=hsn, unit=unit, sku=None, allow_decimal=False))
        taxable = _q(Decimal(qty) * Decimal(price))
        half = _q(taxable * Decimal(gst) / Decimal(200))
        items.append(
            InvoiceItem(
                product_id=pid, hsn_sac=hsn, quantity=Decimal(qty), unit_price=Decimal(price),
                gst_rate=Decimal(gst), taxable_amount=taxable, tax_amount=half * 2,
                cgst_amount=half, sgst_amount=half, igst_amount=Decimal("0"),
                line_total=taxable + half * 2, description=desc or None,
                catalogue_gst_rate=catalogue_rate if bill_of_supply else None,
                discount_type=None, discount_value=None, bill_discount_amount=Decimal("0"),
            )
        )
        if nums:
            serials[pid] = list(nums)

    taxable = sum((i.taxable_amount for i in items), Decimal("0"))
    tax = sum((i.tax_amount for i in items), Decimal("0"))
    raw = taxable + tax
    total = raw.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    today = india_today()
    invoice = Invoice(
        id=0,
        invoice_number=SAMPLE_INVOICE_NUMBER,
        voucher_type="sales",
        bill_of_supply=bill_of_supply,
        status="active",
        invoice_date=datetime(today.year, today.month, today.day),
        due_date=datetime(today.year, today.month, today.day) + timedelta(days=15),
        place_of_supply=state,
        tax_inclusive=False,
        ledger_name=SAMPLE_CUSTOMER,
        ledger_address="12 Sample Street, Sample Nagar",
        ledger_gst=f"{state}{SAMPLE_GSTIN_SUFFIX}" if state else None,
        ledger_phone=None,
        shipping_address=None,
        reference_notes=None,
        items=items,
        taxable_amount=taxable,
        total_tax_amount=tax,
        cgst_amount=sum((i.cgst_amount for i in items), Decimal("0")),
        sgst_amount=sum((i.sgst_amount for i in items), Decimal("0")),
        igst_amount=Decimal("0"),
        discount_type=None,
        discount_value=None,
        discount_mode="before_tax",
        tcs_amount=Decimal("0"),
        apply_round_off=True,
        round_off_amount=total - raw,
        total_amount=total,
        created_at=datetime.utcnow(),
    )
    snapshot_company_fields(invoice, company)
    return invoice, products, serials


def render_sample_invoice_pdf(
    company: CompanyProfile,
    design: InvoiceDesign,
    bank_accounts: list[CompanyAccount],
    pay_qr_html: str = "",
) -> bytes:
    """The sample bill as an A4 PDF in ``design``."""
    invoice, products, serials = build_sample_invoice(company)
    html = _build_multi_copy_invoice_html(
        invoice,
        products,
        bank_accounts,
        1,
        show_sku=bool(company.show_sku_on_pdf),
        serials=serials,
        pay_qr_html=pay_qr_html,
        paper="a4",
        design=design,
    )
    return render_pdf(html, "a4")
