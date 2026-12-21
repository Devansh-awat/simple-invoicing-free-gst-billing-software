"""Company document templates: CRUD, defaults, variable palette, preview, import/export."""

import json
import re
from datetime import datetime
from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_current_user, require_company_role
from src.core.analytics import distinct_id_for, track
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.document_template import DocumentTemplate
from src.models.user import User, UserRole
from src.schemas.document_template import (
    DocumentTemplateIn,
    DocumentTemplateOut,
    DocumentTemplateSummary,
    TemplateExport,
    TemplatePreviewIn,
    TemplateValidationOut,
    TemplateVariableOut,
    TemplateVariablesOut,
)
from src.services.composition import is_composition
from src.services.document_templates import (
    DOCUMENT_TYPES,
    GROUPS,
    STARTER_CSS,
    STARTER_HTML,
    STARTER_TAX_HTML,
    TAX_DOCUMENT_TYPES,
    TemplateValidationError,
    render_template_html,
    render_template_pdf,
    sample_context,
    validate_css,
    validate_template,
    variables_for,
)

router = APIRouter()
_editor = require_company_role(UserRole.admin, UserRole.manager)

MAX_TEMPLATES_PER_COMPANY = 50

CSS_NOTES = [
    "The PDF is drawn on the server, not by a browser, so it can look slightly different. There is no JavaScript.",
    "CSS custom properties (var(--x)) and color-mix() are not supported: write colours out in full.",
    "Flexbox works for simple rows; CSS grid and position: sticky are unreliable. Tables are the safest layout for line items.",
    "Use @page rules for margins and page numbers, e.g. @page { @bottom-right { content: counter(page) } }. Page size comes from the paper you pick.",
    "Images and fonts cannot be loaded from the internet or from files. Use {{ company.logo }} for the logo, and fonts installed on the server (Helvetica/Arial, DejaVu, Noto).",
    "tr { page-break-inside: avoid } keeps a line from splitting across pages; thead repeats on every page.",
    "The HTML preview is a browser approximation. Use Preview PDF to see exactly what prints.",
]


def _validation(payload, company) -> TemplateValidationOut:
    composition = is_composition(company)
    try:
        validate_css(payload.css or "")
        result = validate_template(
            payload.html,
            document_types=list(payload.document_types or [getattr(payload, "document_type", "tax_invoice")]),
            composition=composition,
            custom_keys=list((payload.custom_fields or {}).keys()),
        )
    except TemplateValidationError as exc:
        return TemplateValidationOut(ok=False, message=str(exc), variable=exc.variable, line=exc.line)
    return TemplateValidationOut(ok=True, variables=result.variables, uses_tax_variables=result.uses_tax)


def _check(payload: DocumentTemplateIn, company) -> bool:
    if set(payload.default_for) - set(payload.document_types):
        raise HTTPException(status_code=400, detail="A template can only be the default for document types it is for.")
    if is_composition(company) and "tax_invoice" in payload.document_types:
        raise HTTPException(
            status_code=400,
            detail="A composition dealer issues bills of supply, not tax invoices. Choose Bill of Supply instead.",
        )
    result = _validation(payload, company)
    if not result.ok:
        raise HTTPException(
            status_code=422,
            detail={"message": result.message, "variable": result.variable, "line": result.line},
        )
    return result.uses_tax_variables


def _out(row: DocumentTemplate, uses_tax: bool | None = None) -> DocumentTemplateOut:
    out = DocumentTemplateOut.model_validate(row)
    if uses_tax is None:
        uses_tax = bool(re.search(r"\b(gst_rate|cgst|sgst|igst|total_tax|reverse_charge)\b", row.html or ""))
    out.uses_tax_variables = uses_tax
    return out


def _get(db: Session, company: CompanyProfile, template_id: int) -> DocumentTemplate:
    row = (
        db.query(DocumentTemplate)
        .filter(DocumentTemplate.id == template_id, DocumentTemplate.company_id == company.id)
        .first()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Template not found")
    return row


def _claim_defaults(db: Session, company: CompanyProfile, row: DocumentTemplate) -> None:
    """One default per document type: taking a type off every other template."""
    if not row.default_for:
        return
    others = (
        db.query(DocumentTemplate)
        .filter(DocumentTemplate.company_id == company.id, DocumentTemplate.id != row.id)
        .all()
    )
    for other in others:
        kept = [t for t in (other.default_for or []) if t not in row.default_for]
        if kept != (other.default_for or []):
            other.default_for = kept


def _apply(row: DocumentTemplate, payload: DocumentTemplateIn) -> None:
    for key, value in payload.model_dump().items():
        setattr(row, key, value)


@router.get("/variables", response_model=TemplateVariablesOut)
def template_variables(
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    composition = is_composition(active_company)
    return TemplateVariablesOut(
        document_types=DOCUMENT_TYPES,
        tax_document_types=sorted(TAX_DOCUMENT_TYPES),
        composition=composition,
        variables=[
            TemplateVariableOut(
                path=v.path, group=v.group, group_label=GROUPS[v.group], description=v.description,
                example=v.example, tax=v.tax, kind=v.kind,
            )
            for v in variables_for(sorted(TAX_DOCUMENT_TYPES), composition=False)
        ],
        css_notes=CSS_NOTES,
        starter_html=STARTER_HTML,
        starter_tax_html=STARTER_TAX_HTML,
        starter_css=STARTER_CSS,
    )


@router.get("/", response_model=list[DocumentTemplateSummary])
def list_templates(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return (
        db.query(DocumentTemplate)
        .filter(DocumentTemplate.company_id == active_company.id)
        .order_by(DocumentTemplate.name.asc(), DocumentTemplate.id.asc())
        .all()
    )


@router.get("/{template_id}", response_model=DocumentTemplateOut)
def get_template(
    template_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return _out(_get(db, active_company, template_id))


@router.post("/", response_model=DocumentTemplateOut, status_code=status.HTTP_201_CREATED)
def create_template(
    payload: DocumentTemplateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    count = db.query(DocumentTemplate).filter(DocumentTemplate.company_id == active_company.id).count()
    if count >= MAX_TEMPLATES_PER_COMPANY:
        raise HTTPException(status_code=400, detail=f"A company can keep at most {MAX_TEMPLATES_PER_COMPANY} templates.")
    uses_tax = _check(payload, active_company)
    row = DocumentTemplate(company_id=active_company.id)
    _apply(row, payload)
    db.add(row)
    db.flush()
    _claim_defaults(db, active_company, row)
    db.commit()
    db.refresh(row)
    track("document_template_created", distinct_id_for(current_user), {"types": payload.document_types})
    return _out(row, uses_tax)


@router.put("/{template_id}", response_model=DocumentTemplateOut)
def update_template(
    template_id: int,
    payload: DocumentTemplateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = _get(db, active_company, template_id)
    uses_tax = _check(payload, active_company)
    _apply(row, payload)
    _claim_defaults(db, active_company, row)
    db.commit()
    db.refresh(row)
    track("document_template_updated", distinct_id_for(current_user), {})
    return _out(row, uses_tax)


@router.post("/{template_id}/duplicate", response_model=DocumentTemplateOut, status_code=status.HTTP_201_CREATED)
def duplicate_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    source = _get(db, active_company, template_id)
    row = DocumentTemplate(
        company_id=active_company.id,
        name=f"{source.name} (copy)"[:100],
        description=source.description,
        document_types=list(source.document_types or []),
        default_for=[],  # the copy never steals the default
        paper=source.paper,
        html=source.html,
        css=source.css,
        custom_fields=dict(source.custom_fields or {}),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    track("document_template_duplicated", distinct_id_for(current_user), {})
    return _out(row)


@router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template(
    template_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = _get(db, active_company, template_id)
    db.delete(row)
    db.commit()
    track("document_template_deleted", distinct_id_for(current_user), {})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/validate", response_model=TemplateValidationOut)
def validate(
    payload: TemplatePreviewIn,
    _: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return _validation(payload, active_company)


def _preview(payload: TemplatePreviewIn, company: CompanyProfile, render):
    """The sample document drawn by ``render``: the HTML or the PDF renderer, both limited."""
    result = _validation(payload, company)
    if not result.ok:
        raise HTTPException(
            status_code=422, detail={"message": result.message, "variable": result.variable, "line": result.line}
        )
    composition = is_composition(company)
    context = sample_context(payload.document_type, composition=composition, custom=payload.custom_fields)
    # The preview uses the real company details where it has them.
    context["company"].update(
        {k: v for k, v in {
            "name": company.name, "address": company.address, "gstin": company.gst,
            "phone": company.phone_number, "email": company.email,
        }.items() if v}
    )
    if company.name:
        context["document"]["signature_label"] = f"For {company.name}"
    if company.address:
        context["company"]["address_lines"] = [l.strip() for l in company.address.splitlines() if l.strip()]
    if company.logo_data and company.logo_mime_type:
        context["company"]["logo"] = f"data:{company.logo_mime_type};base64,{company.logo_data}"
    try:
        return render(payload.html, payload.css, context, paper=payload.paper)
    except TemplateValidationError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc), "variable": None, "line": None}) from exc


@router.post("/preview-html")
def preview_html(
    payload: TemplatePreviewIn,
    _: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    return Response(content=_preview(payload, active_company, render_template_html), media_type="text/html; charset=utf-8")


@router.post("/preview-pdf")
def preview_pdf(
    payload: TemplatePreviewIn,
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    pdf = _preview(payload, active_company, render_template_pdf)
    track("document_template_pdf_previewed", distinct_id_for(current_user), {"paper": payload.paper})
    return StreamingResponse(
        BytesIO(pdf), media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="template-preview.pdf"'},
    )


@router.get("/{template_id}/export")
def export_template(
    template_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
    active_company: CompanyProfile = Depends(get_active_company),
):
    row = _get(db, active_company, template_id)
    body = TemplateExport(
        name=row.name, description=row.description, document_types=row.document_types or ["tax_invoice"],
        paper=row.paper, html=row.html, css=row.css or "", custom_fields=row.custom_fields or {},
    )
    slug = re.sub(r"[^a-z0-9]+", "-", row.name.lower()).strip("-") or "template"
    return StreamingResponse(
        BytesIO(json.dumps(body.model_dump(), indent=2, ensure_ascii=False).encode("utf-8")),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{slug}.template.json"'},
    )


@router.post("/import", response_model=DocumentTemplateOut, status_code=status.HTTP_201_CREATED)
def import_template(
    payload: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(_editor),
    active_company: CompanyProfile = Depends(get_active_company),
):
    """Imports a shared template file. It is validated like any other save, and never becomes a default."""
    try:
        shared = TemplateExport.model_validate(payload)
        types = list(shared.document_types)
        if is_composition(active_company):
            # A shared Tax Invoice design arrives as a Bill of Supply one; tax variables are still refused.
            types = ["bill_of_supply" if t == "tax_invoice" else t for t in types]
        data = DocumentTemplateIn(
            name=shared.name[:100], description=shared.description, document_types=list(dict.fromkeys(types)),
            default_for=[], paper=shared.paper, html=shared.html, css=shared.css, custom_fields=shared.custom_fields,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail="This is not a Simple Invoicing template file.") from exc
    return create_template(data, db=db, current_user=current_user, active_company=active_company)
