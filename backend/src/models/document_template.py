from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, Column, DateTime, ForeignKey, Integer, String, Text

from src.db.base import Base


class DocumentTemplate(Base):
    """A company's own HTML + CSS design for a document PDF.

    Rendered by src/services/document_templates.py in a sandboxed Jinja
    environment, then by WeasyPrint through pdf_paper.render_pdf, so it gets the
    same safe URL fetcher as the built-in designs.
    """

    __tablename__ = "document_templates"
    __table_args__ = (
        CheckConstraint("paper IN ('a4', 'a5', 'thermal80', 'thermal58')", name="ck_document_templates_paper"),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(String(500), nullable=True)
    # Which documents it may print, e.g. ["tax_invoice", "bill_of_supply"].
    document_types = Column(JSON, nullable=False, default=list)
    # The subset of document_types it is the company's default for. At most one
    # template per company is the default for a type; the service keeps it so.
    default_for = Column(JSON, nullable=False, default=list)
    paper = Column(String(16), nullable=False, default="a4")
    html = Column(Text, nullable=False)
    css = Column(Text, nullable=False, default="")
    # {"fssai": "11521999000123"}: printed with {{ custom.fssai }}.
    custom_fields = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
