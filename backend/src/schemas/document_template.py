"""Company document templates (HTML + CSS rendered by WeasyPrint)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from src.services.document_templates import CUSTOM_KEY, DOCUMENT_TYPES

DocumentType = Literal["tax_invoice", "bill_of_supply", "quotation", "proforma", "credit_note", "delivery_challan"]
TemplatePaper = Literal["a4", "a5", "thermal80", "thermal58"]


def _check_custom_fields(value: dict[str, str]) -> dict[str, str]:
    if len(value) > 30:
        raise ValueError("At most 30 custom fields.")
    for key, text in value.items():
        if not CUSTOM_KEY.match(key):
            raise ValueError(
                f"Custom field name '{key}' must start with a letter and use only a-z, 0-9 and _ (40 max)."
            )
        if len(text) > 500:
            raise ValueError(f"Custom field '{key}' is longer than 500 characters.")
    return value


class DocumentTemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    document_types: list[DocumentType] = Field(min_length=1)
    default_for: list[DocumentType] = Field(default_factory=list)
    paper: TemplatePaper = "a4"
    html: str = Field(min_length=1)
    css: str = ""
    custom_fields: dict[str, str] = Field(default_factory=dict)

    @field_validator("document_types", "default_for")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))

    @field_validator("custom_fields")
    @classmethod
    def _keys(cls, value: dict[str, str]) -> dict[str, str]:
        return _check_custom_fields(value)


class DocumentTemplateOut(DocumentTemplateIn):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    updated_at: datetime
    uses_tax_variables: bool = False


class DocumentTemplateSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None
    document_types: list[str]
    default_for: list[str]
    paper: str
    updated_at: datetime


class TemplateVariableOut(BaseModel):
    path: str
    group: str
    group_label: str
    description: str
    example: str
    tax: bool
    kind: str


class TemplateVariablesOut(BaseModel):
    document_types: dict[str, str]
    tax_document_types: list[str]
    composition: bool
    variables: list[TemplateVariableOut]
    css_notes: list[str]
    # For documents without tax, and for those that must show it.
    starter_html: str
    starter_tax_html: str
    starter_css: str


class TemplatePreviewIn(BaseModel):
    html: str = Field(min_length=1)
    css: str = ""
    document_type: DocumentType = "tax_invoice"
    document_types: list[DocumentType] | None = None
    paper: TemplatePaper = "a4"
    custom_fields: dict[str, str] = Field(default_factory=dict)

    @field_validator("custom_fields")
    @classmethod
    def _keys(cls, value: dict[str, str]) -> dict[str, str]:
        return _check_custom_fields(value)


class TemplateValidationOut(BaseModel):
    ok: bool
    message: str | None = None
    variable: str | None = None
    line: int | None = None
    variables: list[str] = []
    uses_tax_variables: bool = False


class TemplateExport(BaseModel):
    """The shareable file: one JSON document with the HTML and CSS."""

    format: Literal["simple-invoicing-template"] = "simple-invoicing-template"
    version: int = 1
    name: str
    description: str | None = None
    document_types: list[DocumentType]
    paper: TemplatePaper = "a4"
    html: str
    css: str = ""
    custom_fields: dict[str, str] = Field(default_factory=dict)


__all__ = ["DOCUMENT_TYPES"]
