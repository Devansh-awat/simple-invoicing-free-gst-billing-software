"""The company's sales persons (#1456): add, edit, deactivate, reactivate.

Each has a name and, since #1551, an optional phone and email.

No delete: a bill keeps its sales person for life. Anyone in the company can
list them (the bill composer needs the names); only an admin or manager changes
the list, and staff get the names only — phone and email come back null for
them (#1628). Every query is scoped to the active company. Anyone who can see the
Sales by person report can also download it as CSV or PDF (#1551).
"""

from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, require_company_role
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.sales_person import SalesPerson
from src.models.share_link import ShareLink
from src.models.user import User, UserRole
from src.services.pdf_paper import ReportPaper, render_pdf, resolve_paper
from src.api.pagination import MAX_PAGE
from src.schemas.sales_person import (
    SalesPersonCreate,
    SalesPersonInvoicesOut,
    SalesPersonOut,
    SalesPersonSummaryOut,
    SalesPersonUpdate,
)
from src.services.company_access import company_role
from src.services.sales_persons import (
    BillStatusFilter,
    find_by_name,
    find_sales_person,
    person_bill_rows,
    person_invoices,
    sales_person_query,
    summary_rows,
)
from src.services.sales_report_pdf import build_sales_report_html, pdf_filename
from src.services.sales_report_csv import NO_SALES_PERSON, bills_csv, csv_filename, summary_csv

router = APIRouter()
editor = require_company_role(UserRole.admin, UserRole.manager)


def _duplicate(existing: SalesPerson) -> HTTPException:
    if existing.is_active:
        detail = f"{existing.name} is already in your list."
    else:
        detail = f"{existing.name} is already in your list, but not active. Make them active again instead."
    return HTTPException(status_code=409, detail=detail)


def _refuse_duplicate(db: Session, company_id: int, name: str, *, keep_id: int | None = None) -> None:
    existing = find_by_name(db, company_id, name)
    if existing is not None and existing.id != keep_id:
        raise _duplicate(existing)


def _commit(db: Session, company_id: int, name: str) -> None:
    """Commit; two saves of the same name at once end in one row and a 409."""
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = find_by_name(db, company_id, name)
        if existing is None:
            raise
        raise _duplicate(existing)


def _listed(person: SalesPerson, *, hide_contacts: bool) -> SalesPersonOut:
    """One list row; staff rows carry no phone or email (#1628).

    Built field by field rather than blanking the ORM object, so hiding a
    contact can never be saved back to the row by a later commit.
    """
    return SalesPersonOut(
        id=person.id,
        name=person.name,
        phone=None if hide_contacts else person.phone,
        email=None if hide_contacts else person.email,
        is_active=person.is_active,
        created_at=person.created_at,
        updated_at=person.updated_at,
    )


@router.get("", response_model=list[SalesPersonOut], include_in_schema=False)
@router.get("/", response_model=list[SalesPersonOut])
def list_sales_persons(
    include_inactive: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    query = sales_person_query(db, active_company.id)
    if not include_inactive:
        query = query.filter(SalesPerson.is_active.is_(True))
    persons = query.order_by(func.lower(SalesPerson.name).asc(), SalesPerson.id.asc()).all()
    # Least privilege (#1628): staff pick names for bills, but a colleague's
    # phone and email are admin/manager business. Anyone who is not one of
    # those roles in this company (staff, or no membership role at all)
    # gets the list without contacts.
    hide_contacts = company_role(db, current_user, active_company.id) not in (
        UserRole.admin,
        UserRole.manager,
    )
    return [_listed(person, hide_contacts=hide_contacts) for person in persons]


def _check_range(date_from: date | None, date_to: date | None) -> None:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(status_code=400, detail="date_from must be before or equal to date_to")


# Declared before the "/{sales_person_id}" routes so "summary" is never read as an id.
@router.get("/summary", response_model=SalesPersonSummaryOut)
def sales_person_summary(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Each sales person's bills, billed, credit notes, received, TDS and balance (#1457).

    ``status`` (#1551): all, paid, or unpaid (still due, part-paid included).
    """
    _check_range(date_from, date_to)
    rows, totals = summary_rows(db, active_company.id, date_from, date_to, status)
    return SalesPersonSummaryOut(date_from=date_from, date_to=date_to, rows=rows, totals=totals)


def _csv_download(content: bytes, filename: str) -> Response:
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# Before the "/{sales_person_id}" routes, like "/summary".
@router.get("/summary/export")
def export_sales_person_summary(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The all-persons summary as CSV, with the same rows and totals as ``/summary``."""
    _check_range(date_from, date_to)
    rows, totals = summary_rows(db, active_company.id, date_from, date_to, status)
    return _csv_download(summary_csv(rows, totals), csv_filename(None, date_from, date_to, status))


def _pdf_download(
    company: CompanyProfile,
    who: str | None,
    date_from: date | None,
    date_to: date | None,
    status: BillStatusFilter,
    paper: ReportPaper | None,
    **data,
) -> Response:
    resolved = resolve_paper(paper, company, report=True)
    html = build_sales_report_html(
        company,
        who=who,
        date_from=date_from,
        date_to=date_to,
        status=status,
        paper=resolved,
        currency=company.currency_code or "INR",
        **data,
    )
    return Response(
        content=render_pdf(html, resolved),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{pdf_filename(who, date_from, date_to, status)}"'},
    )


@router.get("/summary/pdf")
def export_sales_person_summary_pdf(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The all-persons summary as a PDF (#1551): the same rows and totals as ``/summary`` and its CSV."""
    _check_range(date_from, date_to)
    rows, totals = summary_rows(db, active_company.id, date_from, date_to, status)
    return _pdf_download(active_company, None, date_from, date_to, status, paper, summary=rows, totals=totals)


def _bills_pdf(
    db: Session,
    company: CompanyProfile,
    person: SalesPerson | None,
    date_from: date | None,
    date_to: date | None,
    status: BillStatusFilter,
    paper: ReportPaper | None,
) -> Response:
    """Every bill of the person (all pages), oldest first, as a PDF."""
    items, totals = person_bill_rows(db, company.id, person, date_from, date_to, status)
    who = person.name if person else NO_SALES_PERSON
    return _pdf_download(company, who, date_from, date_to, status, paper, items=items, totals=totals)


def _bills_download(
    db: Session,
    company_id: int,
    person: SalesPerson | None,
    date_from: date | None,
    date_to: date | None,
    status: BillStatusFilter,
) -> Response:
    """Every bill of the person (all pages), oldest first, as CSV."""
    items, totals = person_bill_rows(db, company_id, person, date_from, date_to, status)
    who = person.name if person else NO_SALES_PERSON
    return _csv_download(bills_csv(items, totals), csv_filename(who, date_from, date_to, status))


def _invoices_out(
    db: Session,
    company_id: int,
    person: SalesPerson | None,
    date_from: date | None,
    date_to: date | None,
    page: int,
    page_size: int,
    status: BillStatusFilter,
) -> SalesPersonInvoicesOut:
    items, total, totals = person_invoices(db, company_id, person, date_from, date_to, page, page_size, status)
    return SalesPersonInvoicesOut(
        sales_person_id=person.id if person else None,
        name=person.name if person else None,
        is_active=person.is_active if person else None,
        date_from=date_from,
        date_to=date_to,
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size if total > 0 else 1,
        totals=totals,
    )


# Also before "/{sales_person_id}/invoices", so "none" is never read as an id.
@router.get("/none/invoices/export")
def export_no_sales_person_invoices(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The bills with no sales person as CSV (#1551)."""
    _check_range(date_from, date_to)
    return _bills_download(db, active_company.id, None, date_from, date_to, status)


@router.get("/none/invoices/pdf")
def export_no_sales_person_invoices_pdf(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The bills with no sales person as a PDF (#1551)."""
    _check_range(date_from, date_to)
    return _bills_pdf(db, active_company, None, date_from, date_to, status, paper)


@router.get("/none/invoices", response_model=SalesPersonInvoicesOut)
def no_sales_person_invoices(
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """The bills with no sales person: the summary's no-sales-person row (#1484)."""
    _check_range(date_from, date_to)
    return _invoices_out(db, active_company.id, None, date_from, date_to, page, page_size, status)


@router.get("/{sales_person_id}/invoices", response_model=SalesPersonInvoicesOut)
def sales_person_invoices(
    sales_person_id: int,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    page: int = Query(1, ge=1, le=MAX_PAGE),
    page_size: int = Query(20, ge=1, le=500),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """One sales person's bills, oldest first (#1551), with totals over the whole filtered set (#1457)."""
    _check_range(date_from, date_to)
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")
    return _invoices_out(db, active_company.id, person, date_from, date_to, page, page_size, status)


@router.get("/{sales_person_id}/invoices/export")
def export_sales_person_invoices(
    sales_person_id: int,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """One sales person's bills as CSV (#1551): every page, the same order and totals as the screen."""
    _check_range(date_from, date_to)
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")
    return _bills_download(db, active_company.id, person, date_from, date_to, status)


@router.get("/{sales_person_id}/invoices/pdf")
def export_sales_person_invoices_pdf(
    sales_person_id: int,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    status: BillStatusFilter = Query("all"),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """One sales person's bills as a PDF (#1551): every page, the same order and totals as the screen and the CSV."""
    _check_range(date_from, date_to)
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")
    return _bills_pdf(db, active_company, person, date_from, date_to, status, paper)


@router.post("", response_model=SalesPersonOut, include_in_schema=False)
@router.post("/", response_model=SalesPersonOut)
def create_sales_person(
    payload: SalesPersonCreate,
    db: Session = Depends(get_db),
    _: User = Depends(editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    _refuse_duplicate(db, active_company.id, payload.name)
    person = SalesPerson(
        company_id=active_company.id, name=payload.name, phone=payload.phone, email=payload.email, is_active=True,
    )
    db.add(person)
    _commit(db, active_company.id, payload.name)
    db.refresh(person)
    return person


@router.put("/{sales_person_id}", response_model=SalesPersonOut)
def update_sales_person(
    sales_person_id: int,
    payload: SalesPersonUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    person = find_sales_person(db, active_company.id, sales_person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="Sales person not found")

    if payload.name is not None and payload.name != person.name:
        _refuse_duplicate(db, active_company.id, payload.name, keep_id=person.id)
        person.name = payload.name
    # Sent (even as null or blank) is a change; left out keeps what is saved.
    if "phone" in payload.model_fields_set:
        person.phone = payload.phone
    if "email" in payload.model_fields_set:
        person.email = payload.email
    if payload.is_active is not None:
        person.is_active = payload.is_active
        if payload.is_active is False:
            # Someone who has left must not keep an always-current public page
            # with customer names and amounts. Same transaction as the change.
            db.query(ShareLink).filter(
                ShareLink.company_id == active_company.id,
                ShareLink.resource_type == "sales_report",
                ShareLink.resource_id == person.id,
                ShareLink.revoked_at.is_(None),
            ).update({ShareLink.revoked_at: datetime.utcnow()}, synchronize_session=False)
    _commit(db, active_company.id, person.name)
    db.refresh(person)
    return person
