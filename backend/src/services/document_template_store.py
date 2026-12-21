"""Finds and renders a company's default custom template for a document.

The built-in designs stay the fallback: when the company has no default template
for the document type and paper, or the template cannot be used safely (a tax
template for a document that carries no tax, or one that no longer validates),
the callers in ``share_documents`` print the built-in design as before.
"""

from __future__ import annotations

import logging
from collections.abc import Callable

from sqlalchemy.orm import Session

from src.models.document_template import DocumentTemplate
from src.services.composition import is_composition
from src.services.document_templates import (
    TAX_DOCUMENT_TYPES,
    TemplateDocument,
    TemplateValidationError,
    build_context,
    compose_html,
    ensure_bill_of_supply_wording,
    render_document_pdf,
    render_template_html,
    validate_template,
)

logger = logging.getLogger(__name__)


def default_template(db: Session, company_id: int, document_type: str) -> DocumentTemplate | None:
    rows = (
        db.query(DocumentTemplate)
        .filter(DocumentTemplate.company_id == company_id)
        .order_by(DocumentTemplate.updated_at.desc(), DocumentTemplate.id.desc())
        .all()
    )
    for row in rows:
        if document_type in (row.default_for or []):
            return row
    return None


def usable_for(template: DocumentTemplate, document_type: str, *, composition: bool, no_tax: bool) -> bool:
    """Re-checks a stored template at print time; the rules may have changed since it was saved."""
    try:
        result = validate_template(
            template.html,
            document_types=[document_type],
            composition=composition,
            custom_keys=list((template.custom_fields or {}).keys()),
        )
    except TemplateValidationError as exc:
        logger.info("Custom template %s not used for %s: %s", template.id, document_type, exc)
        return False
    if result.uses_tax and (no_tax or document_type not in TAX_DOCUMENT_TYPES):
        return False
    return True


def render_custom(
    db: Session,
    company,
    document_type: str,
    paper: str,
    doc,
    *,
    copy_labels: list[str] | None = None,
    no_tax: bool = False,
    **context_kwargs,
) -> str | list[str] | None:
    """The document in the company's default template, or None for the built-in design."""
    if company is None:
        return None
    template = default_template(db, company.id, document_type)
    if template is None or template.paper != paper:
        return None
    composition = is_composition(company)
    if not usable_for(template, document_type, composition=composition, no_tax=no_tax):
        return None
    labels = copy_labels or [""]
    htmls = []
    for label in labels:
        context = build_context(
            doc,
            document_type=document_type,
            company=company,
            copy_label=label,
            custom=template.custom_fields or {},
            **context_kwargs,
        )
        try:
            rendered = render_template_html(template.html, template.css or "", context, paper=paper)
            if document_type == "bill_of_supply":
                rendered = ensure_bill_of_supply_wording(rendered)
            htmls.append(TemplateDocument(rendered))
        except TemplateValidationError as exc:
            logger.warning("Custom template %s failed to render: %s", template.id, exc)
            return None
    return htmls[0] if len(htmls) == 1 else htmls


def document_pdf(
    build: Callable[[bool], str | list[str]], paper: str, render_built_in: Callable[[str | list[str], str], bytes]
) -> bytes:
    """The PDF of a document. ``build(use_template)`` returns its HTML.

    A page drawn with the company's own template goes through the limited worker, and
    falls back to the built-in design when it cannot be laid out within the limits. A
    built-in page is drawn by the caller's ``render_built_in``, as it always was.
    """
    html = build(True)
    first = html if isinstance(html, str) else (html[0] if html else "")
    if isinstance(first, TemplateDocument):
        try:
            return render_document_pdf(html, paper)
        except TemplateValidationError as exc:
            logger.warning("A custom template could not be drawn as a PDF, using the built-in design: %s", exc)
            html = build(False)
    return render_built_in(html, paper)


__all__ = ["default_template", "document_pdf", "render_custom", "usable_for", "compose_html"]
