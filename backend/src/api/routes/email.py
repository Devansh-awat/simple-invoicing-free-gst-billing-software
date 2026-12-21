from datetime import date
from pathlib import Path

from src.services.pdf_paper import is_thermal, render_pdf, resolve_paper
from src.services.upi import render_qr_png_data_uri
from fastapi import APIRouter, Body, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from jinja2 import Environment, FileSystemLoader
from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload

from src.api.deps import get_active_company, require_company_role
from src.core.analytics import distinct_id_for, track
from src.api.routes.invoices import _build_invoice_pdf
from src.services.serial_service import SerialManager
from src.api.routes.ledgers import _build_ledger_statement_data, _build_statement_html, _ledger_balances
from src.api.routes.public_share import ad_context
from src.db.session import get_db
from src.models.buyer import Buyer as Ledger
from src.models.company import CompanyProfile
from src.models.invoice import Invoice
from src.models.payment import Payment
from src.models.product import Product
from src.models.user import User, UserRole
from src.services.invoice_payments import (
    build_invoice_payment_summaries,
    is_offset_by_payables,
    open_amounts_by_ledger,
)
from src.services.mail import send_email
from src.services.sales_persons import BillStatusFilter, find_sales_person, person_bill_rows
from src.services.sales_report_pdf import build_sales_report_html, pdf_filename as sales_report_pdf_filename
from src.core.currency import format_balance_dr_cr
from src.services.pdf_templates.builders import _fmt_currency, tcs_label
from src.services.share_documents import (
    RESOURCE_INVOICE,
    RESOURCE_STATEMENT,
    build_pay_qr_card_html,
    document_share_url,
    invoice_bank_accounts,
    purchase_settlement,
    render_invoice_pdf,
)
from src.services.company_access import company_scope, legacy_default_company

router = APIRouter()

_TEMPLATES_DIR = Path(__file__).parent.parent.parent / "services" / "email_templates"
_jinja_env = Environment(
    loader=FileSystemLoader(str(_TEMPLATES_DIR)),
    autoescape=True,
)

# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class EmailSendRequest(BaseModel):
    to: str | None = None
    cc: str | None = None
    subject: str | None = None
    message: str | None = None


class StatementEmailSendRequest(EmailSendRequest):
    from_date: date
    to_date: date


class SalesReportEmailSendRequest(StatementEmailSendRequest):
    status: BillStatusFilter = "all"


class DueRemindersRequest(BaseModel):
    message: str | None = None


def _last_receipt_date(db: Session, ledger_id: int, company_id: int | None) -> str | None:
    """The ledger's most recent receipt, formatted for the reminder body.

    Only receipts count. A payment voucher is money paid *out* to the party and an
    opening-balance entry is not a payment at all, so filtering on ``status`` alone
    picks whichever row happens to be newest and reports money you paid as money
    they paid. A ledger that is both customer and supplier has both kinds, which is
    exactly where this used to go wrong.
    """
    query = db.query(Payment).filter(
        Payment.ledger_id == ledger_id,
        Payment.voucher_type == "receipt",
        Payment.status == "active",
    )
    if company_id is not None:
        query = query.filter(company_scope(Payment.company_id, company_id))
    last_receipt = query.order_by(Payment.date.desc()).first()
    if last_receipt is None or last_receipt.date is None:
        return None
    return last_receipt.date.strftime("%d %b %Y")


def _unscoped_invoice_pdf(db: Session, invoice: Invoice, active_company, share_url: str | None, paper):
    """An invoice from before company scoping (single tenant only), in the built-in design.

    The download's renderer looks an invoice up by company, so it cannot find this one.
    """
    company_id = getattr(active_company, "id", None)
    product_ids = [item.product_id for item in (invoice.items or [])]
    products = []
    if product_ids:
        product_query = db.query(Product).filter(Product.id.in_(product_ids))
        if company_id is not None:
            product_query = product_query.filter(company_scope(Product.company_id, company_id))
        products = product_query.all()
    return _build_invoice_pdf(
        invoice,
        products,
        invoice_bank_accounts(db, company_id) if company_id is not None else [],
        active_company=active_company,
        serials=SerialManager(db).serials_for_invoice(invoice),
        pay_qr_html=build_pay_qr_card_html(share_url),
        settlement=purchase_settlement(db, invoice),
        paper=paper,
        qr_uri=(
            render_qr_png_data_uri(share_url)
            if share_url and is_thermal(paper) and invoice.voucher_type != "purchase"
            else ""
        ),
    )


# ---------------------------------------------------------------------------
# POST /invoice/{invoice_id}
# ---------------------------------------------------------------------------

@router.post("/invoice/{invoice_id}")
async def send_invoice_email(
    invoice_id: int,
    request: Request,
    payload: EmailSendRequest | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if payload is None:
        payload = EmailSendRequest()

    invoice_query = (
        db.query(Invoice)
        .options(joinedload(Invoice.items), joinedload(Invoice.ledger))
        .filter(Invoice.id == invoice_id)
    )
    if company_id is not None:
        invoice_query = invoice_query.filter(company_scope(Invoice.company_id, company_id))
    invoice = invoice_query.first()
    if not invoice:
        raise HTTPException(status_code=404, detail=f"Invoice {invoice_id} not found")
    if invoice.status == "cancelled":
        raise HTTPException(status_code=400, detail="Cancelled invoices cannot be emailed")

    to_email = payload.to or (invoice.ledger.email if invoice.ledger else None)
    if not to_email:
        raise HTTPException(
            status_code=400,
            detail="No recipient email address. Provide 'to' in the request body or add an email to the ledger.",
        )

    company = active_company if company_id is not None else legacy_default_company(db)
    currency_code = invoice.company_currency_code or (company.currency_code if company else None) or "INR"

    share_url = None
    if company_id is not None and invoice.status == "active":
        share_url = document_share_url(
            db, request, active_company, RESOURCE_INVOICE, invoice_id, user_id=current_user.id
        )

    # The recipient has no picker, so the attachment is on the company's paper.
    paper = resolve_paper(None, company)

    if company_id is not None and invoice.company_id == company_id:
        # The same renderer as the download, so both copies are one document, in the
        # company's own template when it has one. In a thread, because a template may
        # take seconds and this route runs on the event loop.
        pdf_buf = await run_in_threadpool(
            render_invoice_pdf, db, company_id, invoice_id, share_url=share_url, paper=paper
        )
    else:
        pdf_buf = _unscoped_invoice_pdf(db, invoice, active_company, share_url, paper)
    pdf_bytes = pdf_buf.read()

    inv_number = invoice.invoice_number or f"#{invoice.id}"
    inv_date = invoice.invoice_date.strftime("%d %b %Y") if invoice.invoice_date else "N/A"

    tcs_amount = float(getattr(invoice, "tcs_amount", 0) or 0)
    template = _jinja_env.get_template("invoice_email.html")
    html_body = template.render(
        company_name=invoice.company_name or (company.name if company else ""),
        company_email=invoice.company_email or (company.email if company else None),
        company_phone=invoice.company_phone or (company.phone_number if company else None),
        company_address=invoice.company_address or (company.address if company else None),
        tcs_label=(
            tcs_label(getattr(invoice, "tcs_rate", None), getattr(invoice, "tcs_section_ref", None))
            if tcs_amount
            else None
        ),
        tcs_amount=_fmt_currency(tcs_amount, currency_code) if tcs_amount else None,
        invoice_number=inv_number,
        invoice_date=inv_date,
        due_date=invoice.due_date.strftime("%d %b %Y") if invoice.due_date else None,
        buyer_name=invoice.ledger_name or (invoice.ledger.name if invoice.ledger else ""),
        total_amount=_fmt_currency(float(invoice.total_amount), currency_code),
        items_count=len(invoice.items or []),
        message=payload.message,
        ad=ad_context("email_invoice", source="email"),
        # A link, not an embedded QR: the reader is already in something that can
        # open a URL, and a QR they would have to scan with a second device is
        # friction. It also keeps this path clear of inline-image MIME entirely.
        share_url=share_url,
    )

    subject = payload.subject or f"Invoice {inv_number}"
    filename = f"invoice_{(invoice.invoice_number or str(invoice.id)).replace('/', '_')}.pdf"
    cc_list = [payload.cc] if payload.cc else None

    try:
        await send_email(
            db=db,
            to=to_email,
            subject=subject,
            html_body=html_body,
            attachments=[(pdf_bytes, filename)],
            cc=cc_list,
            company_id=company_id,
            email_type="invoice",
            reference_id=invoice_id,
            sent_by_user_id=current_user.id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    track(
        "document_emailed",
        distinct_id_for(current_user),
        {
            "document_type": "invoice",
            "entity_id": invoice_id,
            "has_cc": bool(payload.cc and payload.cc.strip()),
            "has_message": bool(payload.message and payload.message.strip()),
        },
    )

    return {"message": f"Invoice email sent successfully to {to_email}"}


# ---------------------------------------------------------------------------
# POST /ledger-statement/{ledger_id}
# ---------------------------------------------------------------------------

@router.post("/ledger-statement/{ledger_id}")
async def send_ledger_statement_email(
    ledger_id: int,
    payload: StatementEmailSendRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if payload.from_date > payload.to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    ledger_query = db.query(Ledger).filter(Ledger.id == ledger_id, Ledger.deleted_at.is_(None))
    if company_id is not None:
        ledger_query = ledger_query.filter(company_scope(Ledger.company_id, company_id))
    ledger = ledger_query.first()
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")

    to_email = payload.to or ledger.email
    if not to_email:
        raise HTTPException(
            status_code=400,
            detail="No recipient email address. Provide 'to' in the request body or add an email to the ledger.",
        )

    company = active_company if company_id is not None else legacy_default_company(db)
    currency_code = company.currency_code if company and company.currency_code else "INR"

    statement_data = _build_ledger_statement_data(db, ledger, payload.from_date, payload.to_date, company_id=company_id)

    # A statement is a report: a thermal company default prints it on A4.
    statement_paper = resolve_paper(None, company, report=True)
    html_pdf = _build_statement_html(
        ledger=ledger,
        company=company,
        from_date=payload.from_date,
        to_date=payload.to_date,
        opening_balance=statement_data.opening_balance,
        period_debit=statement_data.period_debit,
        period_credit=statement_data.period_credit,
        closing_balance=statement_data.closing_balance,
        entries=statement_data.entries,
        currency=currency_code,
        paper=statement_paper,
    )
    pdf_bytes: bytes = render_pdf(html_pdf, statement_paper) or b""

    # Summarise invoice debits and payment credits separately for the email body
    total_invoiced = sum(entry.debit for entry in statement_data.entries if entry.entry_type == "invoice")
    # TDS the customer kept back (#768) is settled like a receipt.
    total_received = sum(entry.credit for entry in statement_data.entries if entry.entry_type in ("payment", "tds"))

    template = _jinja_env.get_template("ledger_statement.html")
    html_body = template.render(
        company_name=company.name if company else "",
        company_email=company.email if company else None,
        company_phone=company.phone_number if company else None,
        company_address=company.address if company else None,
        ledger_name=ledger.name,
        date_from=payload.from_date.strftime("%d %b %Y"),
        date_to=payload.to_date.strftime("%d %b %Y"),
        total_invoices=_fmt_currency(total_invoiced, currency_code),
        total_payments=_fmt_currency(total_received, currency_code),
        balance=format_balance_dr_cr(statement_data.closing_balance, currency_code),
        balance_label="Closing balance",
        message=payload.message,
        ad=ad_context("email_statement", source="email"),
    )

    safe_name = ledger.name.replace(" ", "_").replace("/", "_")[:30]
    filename = f"statement_{safe_name}_{payload.from_date}_{payload.to_date}.pdf"
    subject = payload.subject or f"Account Statement \u2014 {ledger.name}"
    cc_list = [payload.cc] if payload.cc else None

    try:
        await send_email(
            db=db,
            to=to_email,
            subject=subject,
            html_body=html_body,
            attachments=[(pdf_bytes, filename)],
            cc=cc_list,
            company_id=company_id,
            email_type="ledger_statement",
            reference_id=ledger_id,
            sent_by_user_id=current_user.id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    track(
        "document_emailed",
        distinct_id_for(current_user),
        {
            "document_type": "statement",
            "entity_id": ledger_id,
            "has_cc": bool(payload.cc and payload.cc.strip()),
            "has_message": bool(payload.message and payload.message.strip()),
        },
    )

    return {"message": "Ledger statement email sent successfully"}


# ---------------------------------------------------------------------------
# POST /sales-report/{sales_person_id}
# ---------------------------------------------------------------------------

_SALES_REPORT_BILLS = {"all": None, "paid": "paid bills", "unpaid": "unpaid bills"}


def _day_year(value: date) -> str:
    """`1 Dec 2026`: no leading zero, always the year."""
    return value.strftime("%d %b %Y").lstrip("0")


def sales_report_email_subject(company_name: str | None, from_date: date, to_date: date, status: str) -> str:
    """`Sales report from Sharma Traders: 1 Dec 2026 to 7 Dec 2026 (unpaid bills)`; no bracket for All.

    The dialog fills the same words in (and lets the user change them).
    """
    business = " ".join((company_name or "").split())
    head = f"Sales report from {business}" if business else "Sales report"
    bills = _SALES_REPORT_BILLS.get(status)
    tail = f" ({bills})" if bills else ""
    return f"{head}: {_day_year(from_date)} to {_day_year(to_date)}{tail}"


@router.post("/sales-report/{sales_person_id}")
async def send_sales_report_email(
    sales_person_id: int,
    payload: SalesReportEmailSendRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Email one sales person their Sales by person report as a PDF (#1551).

    Sent only when an admin or manager presses Send; never on a schedule. The PDF is
    the app's own Export PDF for the person, dates and filter, so it has only that
    person's bills (no other person, no customer phone, address or GSTIN, no items,
    no link into the app). Goes through ``send_email``, so it is in the email log and
    counts towards the company's daily email limit like every other email.
    """
    company_id = active_company.id
    if payload.from_date > payload.to_date:
        raise HTTPException(status_code=400, detail="from_date must be before or equal to to_date")

    person = find_sales_person(db, company_id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")

    to_email = (payload.to or "").strip() or person.email
    if not to_email:
        raise HTTPException(
            status_code=400,
            detail="No recipient email address. Type one, or add an email to the sales person in Settings.",
        )

    currency_code = active_company.currency_code or "INR"
    items, totals = person_bill_rows(db, company_id, person, payload.from_date, payload.to_date, payload.status)

    # A report: a thermal company default prints it on A4, as Export PDF does.
    paper = resolve_paper(None, active_company, report=True)
    html_pdf = build_sales_report_html(
        active_company,
        who=person.name,
        date_from=payload.from_date,
        date_to=payload.to_date,
        status=payload.status,
        items=items,
        totals=totals,
        paper=paper,
        currency=currency_code,
    )
    pdf_bytes: bytes = render_pdf(html_pdf, paper) or b""
    filename = sales_report_pdf_filename(person.name, payload.from_date, payload.to_date, payload.status)

    date_from = _day_year(payload.from_date)
    date_to = _day_year(payload.to_date)
    bills = _SALES_REPORT_BILLS.get(payload.status)
    template = _jinja_env.get_template("sales_report.html")
    html_body = template.render(
        company_name=active_company.name or "",
        company_email=active_company.email,
        company_phone=active_company.phone_number,
        company_address=active_company.address,
        person_name=person.name,
        date_from=date_from,
        date_to=date_to,
        bills_only=f" ({bills} only)" if bills else "",
        bills_count=str(totals["bills"]),
        billed=_fmt_currency(totals["billed"], currency_code),
        received=_fmt_currency(totals["received"], currency_code),
        still_due=_fmt_currency(totals["balance"], currency_code),
        message=(payload.message or "").strip() or None,
        ad=ad_context("email_sales_report", source="email"),
    )

    subject = (payload.subject or "").strip() or sales_report_email_subject(
        active_company.name, payload.from_date, payload.to_date, payload.status
    )
    cc_list = [payload.cc.strip()] if payload.cc and payload.cc.strip() else None

    try:
        await send_email(
            db=db,
            to=to_email,
            subject=subject,
            html_body=html_body,
            attachments=[(pdf_bytes, filename)],
            cc=cc_list,
            company_id=company_id,
            email_type="sales_report",
            reference_id=person.id,
            sent_by_user_id=current_user.id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    track(
        "document_emailed",
        distinct_id_for(current_user),
        {
            "document_type": "sales_report",
            "entity_id": person.id,
            "has_cc": bool(cc_list),
            "has_message": bool(payload.message and payload.message.strip()),
        },
    )

    return {"message": "Sales report email sent successfully"}


# ---------------------------------------------------------------------------
# POST /payment-reminder/{ledger_id}
# ---------------------------------------------------------------------------

@router.post("/payment-reminder/{ledger_id}")
async def send_payment_reminder_email(
    ledger_id: int,
    request: Request,
    payload: EmailSendRequest | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    company_id = getattr(active_company, "id", None)
    if payload is None:
        payload = EmailSendRequest()

    ledger_query = db.query(Ledger).filter(Ledger.id == ledger_id, Ledger.deleted_at.is_(None))
    if company_id is not None:
        ledger_query = ledger_query.filter(company_scope(Ledger.company_id, company_id))
    ledger = ledger_query.first()
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {ledger_id} not found")

    to_email = payload.to or ledger.email
    if not to_email:
        raise HTTPException(
            status_code=400,
            detail="No recipient email address. Provide 'to' in the request body or add an email to the ledger.",
        )

    company = active_company if company_id is not None else legacy_default_company(db)
    currency_code = company.currency_code if company and company.currency_code else "INR"

    # Outstanding balance = the ledger's closing balance (debit − credit), the same
    # number the statement page and the ledger list show. Unlike sales − credit
    # notes − receipts, it also counts the opening balance and payment vouchers,
    # so the reminder and the statement link it points at always agree (#920).
    # _ledger_balances sums plain floats from several queries, so a settled
    # account can end up a tiny bit above/below zero (e.g. -2.84e-14). Round
    # the way _build_ledger_statement_data does (round(x, 2) + 0.0) so the
    # reminder shows a clean 0.00 and never offers "View & pay online" for a
    # settled ledger.
    outstanding_balance = (
        round(_ledger_balances(db, [ledger_id], company_id=company_id).get(ledger_id, 0.0), 2) + 0.0
    )

    last_payment_date = _last_receipt_date(db, ledger_id, company_id)

    sales_invoices_query = (
        db.query(Invoice)
        .filter(Invoice.ledger_id == ledger_id, Invoice.voucher_type == "sales", Invoice.status == "active")
    )
    if company_id is not None:
        sales_invoices_query = sales_invoices_query.filter(company_scope(Invoice.company_id, company_id))
    sales_invoices = sales_invoices_query.order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).all()
    # Rows use allocated payments as well as credit notes, so they can add up to
    # more than outstanding_balance when the ledger has unallocated receipts.
    payment_summaries = build_invoice_payment_summaries(db, sales_invoices)
    unpaid_invoices = []
    for inv in sales_invoices:
        summary = payment_summaries.get(inv.id)
        if summary is None or summary.remaining_amount <= 0:
            continue
        unpaid_invoices.append(
            {
                "invoice_number": inv.invoice_number or f"#{inv.id}",
                "invoice_date": inv.invoice_date.strftime("%d %b %Y") if inv.invoice_date else "N/A",
                "due_date": inv.due_date.strftime("%d %b %Y") if inv.due_date else None,
                "amount": _fmt_currency(summary.remaining_amount, currency_code),
            }
        )

    # Points at the ledger's statement page, which is where the pay-by-UPI offer for
    # the whole outstanding balance lives. None unless the company opted in, in which
    # case the button simply does not render.
    share_url = None
    if company_id is not None and outstanding_balance > 0:
        share_url = document_share_url(
            db,
            request,
            company,
            RESOURCE_STATEMENT,
            ledger_id,
            user_id=current_user.id,
        )

    template = _jinja_env.get_template("payment_reminder.html")
    html_body = template.render(
        company_name=company.name if company else "",
        company_email=company.email if company else None,
        company_phone=company.phone_number if company else None,
        company_address=company.address if company else None,
        buyer_name=ledger.name,
        outstanding_balance=_fmt_currency(outstanding_balance, currency_code),
        last_payment_date=last_payment_date,
        message=payload.message,
        unpaid_invoices=unpaid_invoices,
        share_url=share_url,
        ad=ad_context("email_reminder", source="email"),
    )

    subject = payload.subject or f"Payment Reminder \u2014 {ledger.name}"
    cc_list = [payload.cc] if payload.cc else None

    try:
        await send_email(
            db=db,
            to=to_email,
            subject=subject,
            html_body=html_body,
            cc=cc_list,
            company_id=company_id,
            email_type="payment_reminder",
            reference_id=ledger_id,
            sent_by_user_id=current_user.id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    track(
        "document_emailed",
        distinct_id_for(current_user),
        {
            "document_type": "reminder",
            "entity_id": ledger_id,
            "has_cc": bool(payload.cc and payload.cc.strip()),
            "has_message": bool(payload.message and payload.message.strip()),
        },
    )

    return {"message": "Payment reminder sent successfully"}


# ---------------------------------------------------------------------------
# POST /due-reminders
# ---------------------------------------------------------------------------

@router.post("/due-reminders")
async def send_due_reminders(
    request: Request,
    payload: DueRemindersRequest | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Send payment-reminder emails to all ledgers that have outstanding dues."""
    company_id = getattr(active_company, "id", None)
    if payload is None:
        payload = DueRemindersRequest()

    company = active_company if company_id is not None else legacy_default_company(db)
    currency_code = company.currency_code if company and company.currency_code else "INR"

    # Find all active sales invoices
    invoice_query = (
        db.query(Invoice)
        .options(joinedload(Invoice.ledger))
        .filter(
            Invoice.company_id == active_company.id,
            Invoice.voucher_type == "sales",
            Invoice.status == "active",
        )
    )
    all_invoices = invoice_query.order_by(Invoice.ledger_id.asc(), Invoice.invoice_date.asc(), Invoice.id.asc()).all()

    # Group invoices by ledger_id
    invoices_by_ledger: dict[int, list[Invoice]] = {}
    for inv in all_invoices:
        if inv.ledger_id is not None:
            invoices_by_ledger.setdefault(inv.ledger_id, []).append(inv)

    # Compute payment summaries for all invoices at once
    payment_summaries = build_invoice_payment_summaries(db, all_invoices)
    # What we owe each ledger on open purchase invoices; a ledger that is also a
    # supplier is not chased for what it is already owed back.
    open_amounts = open_amounts_by_ledger(db, list(invoices_by_ledger), company_id=active_company.id)

    # Identify ledgers with outstanding dues and build per-ledger unpaid lists
    sent: list[dict] = []
    skipped: list[dict] = []
    failed: list[dict] = []
    template = _jinja_env.get_template("payment_reminder.html")

    for ledger_id, ledger_invoices in invoices_by_ledger.items():
        # Filter to invoices with remaining > 0
        outstanding_list: list[dict] = []
        outstanding_balance = 0.0

        for inv in ledger_invoices:
            summary = payment_summaries.get(inv.id)
            if summary is None or summary.remaining_amount <= 0:
                continue
            outstanding_balance += summary.remaining_amount
            outstanding_list.append(
                {
                    "invoice_number": inv.invoice_number or f"#{inv.id}",
                    "invoice_date": inv.invoice_date.strftime("%d %b %Y") if inv.invoice_date else "N/A",
                    "due_date": inv.due_date.strftime("%d %b %Y") if inv.due_date else None,
                    "amount": _fmt_currency(summary.remaining_amount, currency_code),
                }
            )

        if not outstanding_list:
            continue

        ledger = ledger_invoices[0].ledger
        to_email = ledger.email if ledger else None
        ledger_name = ledger.name if ledger else (ledger_invoices[0].ledger_name or f"Ledger #{ledger_id}")

        receivable, payable = open_amounts.get(ledger_id, (outstanding_balance, 0.0))
        net_receivable = round(receivable - payable, 2)
        if is_offset_by_payables(receivable, payable):
            skipped.append(
                {
                    "ledger_id": ledger_id,
                    "ledger_name": ledger_name,
                    "reason": "Net balance is nil after open purchase invoices",
                    "reason_code": "net_payable_offset",
                    "net_receivable": net_receivable,
                }
            )
            continue

        if not to_email:
            skipped.append(
                {
                    "ledger_id": ledger_id,
                    "ledger_name": ledger_name,
                    "reason": "No email address",
                    "reason_code": "no_email",
                }
            )
            continue

        last_payment_date = _last_receipt_date(db, ledger_id, company_id)

        # No stored period: reminders reuse one live link per ledger, whose
        # statement window is resolved each time the customer opens it.
        share_url = None
        if company_id is not None:
            share_url = document_share_url(
                db,
                request,
                company,
                RESOURCE_STATEMENT,
                ledger_id,
                user_id=current_user.id,
            )

        html_body = template.render(
            company_name=company.name if company else "",
            company_email=company.email if company else None,
            company_phone=company.phone_number if company else None,
            company_address=company.address if company else None,
            buyer_name=ledger_name,
            outstanding_balance=_fmt_currency(outstanding_balance, currency_code),
            last_payment_date=last_payment_date,
            message=payload.message,
            unpaid_invoices=outstanding_list,
            share_url=share_url,
            ad=ad_context("email_reminder", source="email"),
        )

        subject = f"Payment Reminder \u2014 {ledger_name}"

        try:
            await send_email(
                db=db,
                to=to_email,
                subject=subject,
                html_body=html_body,
                company_id=company_id,
                email_type="due_reminders_batch",
                reference_id=ledger_id,
                sent_by_user_id=current_user.id,
            )
            sent.append({"ledger_id": ledger_id, "ledger_name": ledger_name, "email": to_email})
        except RuntimeError:
            failed.append({"ledger_id": ledger_id, "ledger_name": ledger_name, "email": to_email})

    sent_count = len(sent)
    ledger_label = "ledger" if sent_count == 1 else "ledgers"
    return {
        "message": f"Due reminders sent to {sent_count} {ledger_label}",
        "sent": sent,
        "skipped": skipped,
        "failed": failed,
    }
