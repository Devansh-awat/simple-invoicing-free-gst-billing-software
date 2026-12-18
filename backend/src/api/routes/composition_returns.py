"""Composition-scheme returns: the CMP-08 quarterly statement and the GSTR-4 summary.

Worked out from the books for the user to copy into the GST portal; nothing here
uploads anything. The payment / filing record per quarter is what the user tells
us, so they can see at a glance which quarters are still pending.
"""

import csv
import json
from datetime import date, datetime
from io import BytesIO, StringIO

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, require_company_role
from src.core.analytics import distinct_id_for, track
from src.core.csv_safety import csv_text as _csv_text
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.composition_return import CompositionReturnFiling
from src.models.user import User, UserRole
from src.schemas.composition_returns import (
    Cmp08QuarterBrief,
    Cmp08StatementOut,
    FilingOut,
    FilingUpdate,
    Gstr4SummaryOut,
)
from src.services.composition import (
    InvalidCompositionPeriod,
    composition_rate,
    category_rule,
    is_composition,
    quarter_for,
    resolve_quarter,
)
from src.services.gst_returns.cmp08 import (
    Cmp08Statement,
    FilingRecord,
    build_gstr4,
    compute_cmp08,
    filing_record,
    quarters_of,
)
from src.services.gst_tax_service import india_today
from src.services.pdf_paper import ReportPaper, render_pdf, resolve_paper
from src.services.pdf_templates.composition_returns_template import build_cmp08_html, build_gstr4_html

router = APIRouter()

CMP08_DISCLAIMER = (
    "Worked out from your own books to help you fill Form GST CMP-08 on the GST portal. "
    "It is not a filing. Check the rows marked 'check manually' before you pay."
)
GSTR4_DISCLAIMER = (
    "A working summary to help you fill GSTR-4 on the GST portal. It is not an upload: "
    "the portal does not accept this file."
)


def _require_composition(company: CompanyProfile) -> None:
    if not is_composition(company):
        raise HTTPException(
            status_code=409,
            detail=(
                "CMP-08 and GSTR-4 are for companies under the GST composition scheme. This company "
                "is a regular taxpayer: use the GSTR-1 and GSTR-3B reports, or change the GST "
                "registration type in Company settings."
            ),
        )


def _quarter(financial_year_start: int | None, quarter: int | None):
    if financial_year_start is None or quarter is None:
        current = quarter_for(india_today())
        financial_year_start = financial_year_start or current.financial_year_start
        quarter = quarter or current.quarter
    try:
        return resolve_quarter(financial_year_start, quarter)
    except InvalidCompositionPeriod as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _filing_row(db: Session, company_id: int, return_type: str, fy: int, quarter: int):
    return (
        db.query(CompositionReturnFiling)
        .filter(
            CompositionReturnFiling.company_id == company_id,
            CompositionReturnFiling.return_type == return_type,
            CompositionReturnFiling.financial_year_start == fy,
            CompositionReturnFiling.quarter == quarter,
        )
        .one_or_none()
    )


def _to_out(stmt: Cmp08Statement) -> Cmp08StatementOut:
    q = stmt.quarter
    return Cmp08StatementOut.model_validate(
        {
            **{k: getattr(stmt, k) for k in Cmp08StatementOut.model_fields if hasattr(stmt, k) and k != "quarter"},
            "financial_year_start": q.financial_year_start,
            "financial_year_label": q.financial_year_label,
            "quarter": q.quarter,
            "quarter_label": q.label,
            "from_date": q.from_date,
            "to_date": q.to_date,
            "due_date": q.due_date,
            "rows": [vars(r) for r in stmt.rows],
            "findings": [vars(f) for f in stmt.findings],
            "purchases": vars(stmt.purchases),
            "filing": vars(stmt.filing),
            "disclaimer": CMP08_DISCLAIMER,
        }
    )


def _statement(
    db: Session, company: CompanyProfile, fy: int | None, quarter: int | None, exempt_in_tax_base: bool | None
) -> Cmp08StatementOut:
    _require_composition(company)
    q = _quarter(fy, quarter)
    filing = filing_record(_filing_row(db, company.id, "cmp08", q.financial_year_start, q.quarter))
    stmt = compute_cmp08(
        db, company, q, today=india_today(), filing=filing, exempt_in_tax_base=exempt_in_tax_base
    )
    return _to_out(stmt)


def _gstr4(db: Session, company: CompanyProfile, fy: int | None) -> Gstr4SummaryOut:
    _require_composition(company)
    fy = fy or quarter_for(india_today()).financial_year_start
    today = india_today()
    statements = []
    for q in quarters_of(fy):
        filing = filing_record(_filing_row(db, company.id, "cmp08", fy, q.quarter))
        statements.append(compute_cmp08(db, company, q, today=today, filing=filing))
    summary = build_gstr4(fy, statements, filing_record(_filing_row(db, company.id, "gstr4", fy, 0)))
    rule = category_rule(company.composition_category)
    return Gstr4SummaryOut.model_validate(
        {
            "financial_year_start": fy,
            "financial_year_label": summary.financial_year_label,
            "due_date": summary.due_date,
            "category_label": rule.label,
            "rate": composition_rate(company),
            "quarters": [
                Cmp08QuarterBrief(
                    quarter=s.quarter.quarter,
                    quarter_label=s.quarter.label,
                    from_date=s.quarter.from_date,
                    to_date=s.quarter.to_date,
                    due_date=s.quarter.due_date,
                    outward_value=s.outward_value,
                    exempt_value=s.exempt_value,
                    tax=s.tax,
                    central_tax=s.central_tax,
                    state_tax=s.state_tax,
                    filing=FilingOut.model_validate(vars(s.filing)),
                    overdue=s.overdue,
                    check_count=len(s.findings),
                    before_scheme=s.before_scheme,
                )
                for s in statements
            ],
            "outward_value": summary.outward_value,
            "exempt_value": summary.exempt_value,
            "tax": summary.tax,
            "central_tax": summary.central_tax,
            "state_tax": summary.state_tax,
            "tax_paid": summary.tax_paid,
            "purchases": vars(summary.purchases),
            "filing": vars(summary.filing),
            "notes": summary.notes,
            "disclaimer": GSTR4_DISCLAIMER,
        }
    )


def _amount(value: float | None) -> str:
    return "" if value is None else f"{value:.2f}"


def _cmp08_csv(stmt: Cmp08StatementOut, company: CompanyProfile) -> bytes:
    buffer = StringIO(newline="")
    w = csv.writer(buffer)
    w.writerow(["Form GST CMP-08 statement (worked out from books, not a filing)"])
    w.writerow([stmt.disclaimer])
    w.writerow(["Company", _csv_text(company.name), "GSTIN", _csv_text(company.gst)])
    w.writerow(["Quarter", stmt.quarter_label, str(stmt.from_date), str(stmt.to_date), "Due", str(stmt.due_date)])
    w.writerow(["Category", stmt.category_label, "Rate %", f"{stmt.rate:g}"])
    if stmt.before_scheme:
        w.writerow([])
        for note in stmt.notes:
            w.writerow([_csv_text(note)])
        return buffer.getvalue().encode("utf-8-sig")
    if stmt.period_from and stmt.period_from != stmt.from_date:
        w.writerow(["Counted from", str(stmt.period_from), "the day the company joined the scheme"])
    w.writerow([])
    w.writerow(["Sl", "Description", "Value", "Integrated tax", "Central tax", "State/UT tax", "Cess", "Tracked", "Note"])
    for row in stmt.rows:
        w.writerow([
            row.sl_no, row.description, _amount(row.value), _amount(row.integrated_tax),
            _amount(row.central_tax), _amount(row.state_tax), _amount(row.cess),
            "yes" if row.tracked else "check manually", _csv_text(row.note),
        ])
    w.writerow([])
    w.writerow(["Exempt / nil-rated part of outward value", _amount(stmt.exempt_value)])
    w.writerow(["Tax charged on", _amount(stmt.tax_base_value)])
    w.writerow(["Status", stmt.filing.status, "Paid on", str(stmt.filing.paid_on or ""), "Filed on", str(stmt.filing.filed_on or "")])
    w.writerow([])
    w.writerow(["Check", "Kind", "Message", "Documents"])
    for f in stmt.findings:
        w.writerow([f.code, f.severity, _csv_text(f.message), _csv_text(", ".join(f.documents))])
    return buffer.getvalue().encode("utf-8-sig")


def _gstr4_csv(summary: Gstr4SummaryOut, company: CompanyProfile) -> bytes:
    buffer = StringIO(newline="")
    w = csv.writer(buffer)
    w.writerow(["GSTR-4 working summary (not an upload to the GST portal)"])
    w.writerow([summary.disclaimer])
    w.writerow(["Company", _csv_text(company.name), "GSTIN", _csv_text(company.gst)])
    w.writerow(["Financial year", summary.financial_year_label, "Due", str(summary.due_date)])
    w.writerow(["Category", summary.category_label, "Rate %", f"{summary.rate:g}"])
    w.writerow([])
    w.writerow(["Quarter", "Outward value", "Exempt", "Central tax", "State/UT tax", "Tax payable", "CMP-08 status", "Items to check"])
    for q in summary.quarters:
        w.writerow([q.quarter_label, _amount(q.outward_value), _amount(q.exempt_value), _amount(q.central_tax),
                    _amount(q.state_tax), _amount(q.tax),
                    "before the scheme" if q.before_scheme else q.filing.status, q.check_count])
    w.writerow(["Total", _amount(summary.outward_value), _amount(summary.exempt_value), _amount(summary.central_tax),
                _amount(summary.state_tax), _amount(summary.tax), f"paid {_amount(summary.tax_paid)}", ""])
    w.writerow([])
    p = summary.purchases
    w.writerow(["Purchases from registered suppliers", p.registered_count, _amount(p.registered_value)])
    w.writerow(["Purchases from unregistered suppliers", p.unregistered_count, _amount(p.unregistered_value)])
    w.writerow(["Reverse charge inward supplies", "not tracked", "check manually"])
    return buffer.getvalue().encode("utf-8-sig")


def _download(body: bytes, media_type: str, filename: str) -> StreamingResponse:
    return StreamingResponse(
        BytesIO(body), media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


def _cmp08_name(stmt: Cmp08StatementOut, ext: str) -> str:
    return f"cmp08_statement_FY{stmt.financial_year_label}_Q{stmt.quarter}.{ext}"


# ── CMP-08 ───────────────────────────────────────────────────────────────────


@router.get("/cmp08", response_model=Cmp08StatementOut, summary="CMP-08 quarterly statement")
def cmp08_statement(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    quarter: int | None = Query(None, ge=1, le=4),
    exempt_in_tax_base: bool | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    stmt = _statement(db, active_company, financial_year_start, quarter, exempt_in_tax_base)
    track("cmp08_viewed", distinct_id_for(current_user), {"check_count": len(stmt.findings)})
    return stmt


@router.get("/cmp08/export-csv", summary="CMP-08 statement as CSV")
def cmp08_export_csv(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    quarter: int | None = Query(None, ge=1, le=4),
    exempt_in_tax_base: bool | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    stmt = _statement(db, active_company, financial_year_start, quarter, exempt_in_tax_base)
    track("cmp08_exported", distinct_id_for(current_user), {"format": "csv"})
    return _download(_cmp08_csv(stmt, active_company), "text/csv; charset=utf-8", _cmp08_name(stmt, "csv"))


@router.get("/cmp08/export-json", summary="CMP-08 statement as JSON")
def cmp08_export_json(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    quarter: int | None = Query(None, ge=1, le=4),
    exempt_in_tax_base: bool | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    stmt = _statement(db, active_company, financial_year_start, quarter, exempt_in_tax_base)
    body = {"company": {"name": active_company.name, "gstin": active_company.gst}, **stmt.model_dump(mode="json")}
    track("cmp08_exported", distinct_id_for(current_user), {"format": "json"})
    return _download(json.dumps(body, indent=2).encode(), "application/json", _cmp08_name(stmt, "json"))


@router.get("/cmp08/export-pdf", summary="CMP-08 statement as PDF")
def cmp08_export_pdf(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    quarter: int | None = Query(None, ge=1, le=4),
    exempt_in_tax_base: bool | None = Query(None),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    stmt = _statement(db, active_company, financial_year_start, quarter, exempt_in_tax_base)
    resolved = resolve_paper(paper, active_company, report=True)
    html = build_cmp08_html(
        stmt, company_name=active_company.name, company_gstin=active_company.gst,
        generated_at=datetime.now(), paper=resolved,
    )
    track("cmp08_exported", distinct_id_for(current_user), {"format": "pdf"})
    return _download(render_pdf(html, resolved), "application/pdf", _cmp08_name(stmt, "pdf"))


def _save_filing(db: Session, company: CompanyProfile, return_type: str, fy: int, quarter: int, payload: FilingUpdate) -> FilingOut:
    _require_composition(company)
    if payload.filed_on and payload.filed_on > india_today():
        raise HTTPException(status_code=400, detail="The filing date cannot be in the future.")
    if payload.paid_on and payload.paid_on > india_today():
        raise HTTPException(status_code=400, detail="The payment date cannot be in the future.")
    row = _filing_row(db, company.id, return_type, fy, quarter)
    if row is None:
        row = CompositionReturnFiling(
            company_id=company.id, return_type=return_type, financial_year_start=fy, quarter=quarter
        )
        db.add(row)
    for key, value in payload.model_dump().items():
        setattr(row, key, value)
    # Keep the rate the quarter was paid at, so a later rate change leaves it alone.
    if payload.status == "pending":
        row.rate = None
    elif row.rate is None:
        row.rate = composition_rate(company)
    db.commit()
    db.refresh(row)
    return FilingOut.model_validate(vars(filing_record(row)))


@router.put("/cmp08/filing", response_model=FilingOut, summary="Record CMP-08 payment / filing for a quarter")
def cmp08_save_filing(
    payload: FilingUpdate,
    financial_year_start: int = Query(..., ge=2017, le=2100),
    quarter: int = Query(..., ge=1, le=4),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    q = _quarter(financial_year_start, quarter)
    out = _save_filing(db, active_company, "cmp08", q.financial_year_start, q.quarter, payload)
    track("cmp08_filing_saved", distinct_id_for(current_user), {"status": payload.status})
    return out


# ── GSTR-4 ───────────────────────────────────────────────────────────────────


@router.get("/gstr4", response_model=Gstr4SummaryOut, summary="GSTR-4 annual working summary")
def gstr4_summary(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    summary = _gstr4(db, active_company, financial_year_start)
    track("gstr4_viewed", distinct_id_for(current_user), {})
    return summary


@router.get("/gstr4/export-csv", summary="GSTR-4 working summary as CSV")
def gstr4_export_csv(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    s = _gstr4(db, active_company, financial_year_start)
    track("gstr4_exported", distinct_id_for(current_user), {"format": "csv"})
    return _download(_gstr4_csv(s, active_company), "text/csv; charset=utf-8", f"gstr4_working_summary_FY{s.financial_year_label}.csv")


@router.get("/gstr4/export-json", summary="GSTR-4 working summary as JSON")
def gstr4_export_json(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    s = _gstr4(db, active_company, financial_year_start)
    body = {"company": {"name": active_company.name, "gstin": active_company.gst}, **s.model_dump(mode="json")}
    track("gstr4_exported", distinct_id_for(current_user), {"format": "json"})
    return _download(json.dumps(body, indent=2).encode(), "application/json", f"gstr4_working_summary_FY{s.financial_year_label}.json")


@router.get("/gstr4/export-pdf", summary="GSTR-4 working summary as PDF")
def gstr4_export_pdf(
    financial_year_start: int | None = Query(None, ge=2017, le=2100),
    paper: ReportPaper | None = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    s = _gstr4(db, active_company, financial_year_start)
    resolved = resolve_paper(paper, active_company, report=True)
    html = build_gstr4_html(s, company_name=active_company.name, company_gstin=active_company.gst,
                            generated_at=datetime.now(), paper=resolved)
    track("gstr4_exported", distinct_id_for(current_user), {"format": "pdf"})
    return _download(render_pdf(html, resolved), "application/pdf", f"gstr4_working_summary_FY{s.financial_year_label}.pdf")


@router.put("/gstr4/filing", response_model=FilingOut, summary="Record GSTR-4 filing for a financial year")
def gstr4_save_filing(
    payload: FilingUpdate,
    financial_year_start: int = Query(..., ge=2017, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    active_company: CompanyProfile = Depends(get_active_company),
):
    out = _save_filing(db, active_company, "gstr4", financial_year_start, 0, payload)
    track("gstr4_filing_saved", distinct_id_for(current_user), {"status": payload.status})
    return out
