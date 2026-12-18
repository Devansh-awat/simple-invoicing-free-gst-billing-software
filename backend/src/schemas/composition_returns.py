"""Responses for the composition-scheme returns (CMP-08 statement, GSTR-4 summary)."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

FilingStatus = Literal["pending", "paid", "filed"]


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Cmp08RowOut(_Out):
    sl_no: str
    description: str
    value: float | None
    integrated_tax: float | None
    central_tax: float | None
    state_tax: float | None
    cess: float | None
    tracked: bool
    note: str


class FindingOut(_Out):
    code: str
    severity: str
    message: str
    documents: list[str]


class PurchaseSummaryOut(_Out):
    count: int
    value: float
    registered_count: int
    registered_value: float
    unregistered_count: int
    unregistered_value: float
    tax_paid_to_suppliers: float


class FilingOut(_Out):
    status: FilingStatus
    tax_paid: float | None = None
    interest_paid: float | None = None
    paid_on: date | None = None
    filed_on: date | None = None
    arn: str | None = None
    notes: str | None = None
    # The rate recorded with a paid or filed quarter.
    rate: float | None = None


class Cmp08StatementOut(_Out):
    financial_year_start: int
    financial_year_label: str
    quarter: int
    quarter_label: str
    from_date: date
    to_date: date
    due_date: date
    category: str
    category_label: str
    rate: float
    tax_base: str
    bills_count: int
    gross_bill_value: float
    credit_notes_count: int
    credit_note_value: float
    outward_value: float
    exempt_value: float
    exempt_counted_in_tax_base: bool
    tax_base_value: float
    tax: float
    central_tax: float
    state_tax: float
    interest_estimate: float
    rows: list[Cmp08RowOut]
    findings: list[FindingOut]
    purchases: PurchaseSummaryOut
    filing: FilingOut
    overdue: bool
    notes: list[str]
    disclaimer: str
    # The quarter ended before the company joined the scheme: nothing to file.
    before_scheme: bool = False
    period_from: date | None = None
    rate_recorded: bool = False
    tax_exact: float = 0


class Cmp08QuarterBrief(_Out):
    quarter: int
    quarter_label: str
    from_date: date
    to_date: date
    due_date: date
    outward_value: float
    exempt_value: float
    tax: float
    central_tax: float
    state_tax: float
    filing: FilingOut
    overdue: bool
    check_count: int
    before_scheme: bool = False


class Gstr4SummaryOut(_Out):
    financial_year_start: int
    financial_year_label: str
    due_date: date
    category_label: str
    rate: float
    quarters: list[Cmp08QuarterBrief]
    outward_value: float
    exempt_value: float
    tax: float
    central_tax: float
    state_tax: float
    tax_paid: float
    purchases: PurchaseSummaryOut
    filing: FilingOut
    notes: list[str]
    disclaimer: str


class FilingUpdate(BaseModel):
    status: FilingStatus
    tax_paid: float | None = Field(default=None, ge=0, le=1e12)
    interest_paid: float | None = Field(default=None, ge=0, le=1e12)
    paid_on: date | None = None
    filed_on: date | None = None
    arn: str | None = Field(default=None, max_length=32)
    notes: str | None = Field(default=None, max_length=2000)
