"""CMP-08 quarterly statement and GSTR-4 annual working summary for composition dealers.

Form GST CMP-08 (rule 62(1)(i), notification 20/2019-CT) is a challan-cum-statement.
Its Table 3 is a summary of self-assessed liability, net of advances, credit notes
and debit notes:

    1  Outward supplies (including exempt supplies)
    2  Inward supplies attracting reverse charge, including import of services
    3  Tax payable (1 + 2)
    4  Interest payable, if any
    5  Tax and interest paid

with value, integrated tax, central tax, State/UT tax and cess columns. A composition
dealer pays CGST and SGST in halves; integrated tax and cess stay 0 on outward rows.

The numbers come from the same books and the same date rules the GSTR-1 and GSTR-3B
services use: active documents, ``invoice_date`` / ``credit_note_date`` inside the
quarter, scoped to the company. Only bills of supply count as composition turnover. A
regular tax invoice dated on or after the joining date (the date was set back after it
was issued) is left out and listed in a warning, because it charged GST.

Anything the books cannot settle, reverse-charge inward supplies above all, is
returned as ``tracked=False`` with a reason. It is never a silent 0.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy.orm import Session, selectinload

from src.models.credit_note import CreditNote
from src.models.invoice import Invoice, InvoiceItem
from src.services.company_access import company_scope
from src.services.composition import (
    CATEGORY_RULES,
    INTEREST_RATE_PERCENT,
    CompositionQuarter,
    category_rule,
    composition_rate,
    gstr4_due_date,
    interest_estimate,
    resolve_quarter,
    split_tax,
)
from src.services.gst_returns.classification import to_decimal
from src.services.invoice_discounts import invoice_discount_amount, takes_discount_before_tax

ZERO = Decimal("0")
CENT = Decimal("0.01")


def _q(value: Decimal) -> Decimal:
    return value.quantize(CENT)


# ── Plain inputs ─────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class BillLine:
    value: Decimal
    # The product's own GST rate at billing time. 0 marks a nil-rated or exempt item.
    # None for a line billed before this was recorded.
    catalogue_rate: Decimal | None


@dataclass(frozen=True)
class SaleDoc:
    id: int
    number: str
    invoice_date: datetime
    bill_of_supply: bool
    lines: tuple[BillLine, ...]
    # An after-tax bill discount, recovered from the totals. Off the value of supply.
    bill_discount: Decimal = ZERO
    place_of_supply: str | None = None
    seller_state: str | None = None
    currency_code: str | None = None

    @property
    def value(self) -> Decimal:
        return sum((line.value for line in self.lines), ZERO) - self.bill_discount

    @property
    def exempt_value(self) -> Decimal:
        gross = sum((line.value for line in self.lines), ZERO)
        exempt = sum((line.value for line in self.lines if line.catalogue_rate == 0), ZERO)
        if gross <= 0 or exempt == 0:
            return exempt
        # The bill discount is shared over the lines in proportion to their value.
        return exempt - self.bill_discount * exempt / gross


@dataclass(frozen=True)
class NoteDocLine:
    value: Decimal
    source_invoice_id: int | None
    source_bill_of_supply: bool | None
    source_catalogue_rate: Decimal | None


@dataclass(frozen=True)
class OutwardNote:
    id: int
    number: str
    note_date: datetime
    lines: tuple[NoteDocLine, ...]


@dataclass(frozen=True)
class PurchaseSummary:
    count: int = 0
    value: Decimal = ZERO
    registered_count: int = 0
    registered_value: Decimal = ZERO
    unregistered_count: int = 0
    unregistered_value: Decimal = ZERO
    # GST the suppliers charged. Not claimable by a composition dealer (s.10(4)).
    tax_paid_to_suppliers: Decimal = ZERO


@dataclass(frozen=True)
class FilingRecord:
    status: str = "pending"  # pending / paid / filed
    tax_paid: Decimal | None = None
    interest_paid: Decimal | None = None
    paid_on: date | None = None
    filed_on: date | None = None
    arn: str | None = None
    notes: str | None = None
    # The rate recorded with a paid or filed quarter (see CompositionReturnFiling.rate).
    rate: Decimal | None = None


# ── Results ──────────────────────────────────────────────────────────────────


@dataclass
class TableRow:
    """One row of CMP-08 Table 3. ``tracked=False`` means: check manually."""

    sl_no: str
    description: str
    value: Decimal | None
    integrated_tax: Decimal | None
    central_tax: Decimal | None
    state_tax: Decimal | None
    cess: Decimal | None
    tracked: bool = True
    note: str = ""


@dataclass
class Finding:
    code: str
    severity: str  # "warning" (looks wrong) or "check" (cannot be worked out)
    message: str
    documents: list[str] = field(default_factory=list)


@dataclass
class Cmp08Statement:
    quarter: CompositionQuarter
    category: str
    category_label: str
    rate: Decimal
    tax_base: str
    bills_count: int
    gross_bill_value: Decimal
    credit_notes_count: int
    credit_note_value: Decimal
    outward_value: Decimal
    exempt_value: Decimal
    exempt_counted_in_tax_base: bool
    tax_base_value: Decimal
    tax: Decimal
    central_tax: Decimal
    state_tax: Decimal
    interest_estimate: Decimal
    rows: list[TableRow]
    findings: list[Finding]
    purchases: PurchaseSummary
    filing: FilingRecord
    overdue: bool
    notes: list[str]
    # The quarter ended before the company joined the scheme: no CMP-08 is due for it.
    before_scheme: bool = False
    # The first day counted: the quarter's start, or the joining date inside it.
    period_from: date | None = None
    # True when the rate is the one recorded with a paid or filed quarter.
    rate_recorded: bool = False
    # Tax before rounding each head to the rupee (s.170).
    tax_exact: Decimal = ZERO


def rupees(value: Decimal) -> Decimal:
    """Section 170 CGST Act: tax and interest are rounded to the nearest rupee (50 paise up)."""
    return value.quantize(Decimal("1"), rounding=ROUND_HALF_UP).quantize(Decimal("0.01"))


def head_tax(base: Decimal, rate: Decimal) -> Decimal:
    """CGST payable on ``base``, and SGST too: half the rate each, rounded once to the rupee.

    Both heads have the same rate on the same base, so they are always equal. Rounding
    the total to paise and halving it first can put the halves on either side of 50 paise.
    """
    return rupees(base * rate / Decimal("200"))


def _before_scheme(quarter: CompositionQuarter, category: str, rule, rate: Decimal, since: date, filing) -> Cmp08Statement:
    return Cmp08Statement(
        quarter=quarter, category=category, category_label=rule.label, rate=rate, tax_base=rule.tax_base,
        bills_count=0, gross_bill_value=ZERO, credit_notes_count=0, credit_note_value=ZERO,
        outward_value=ZERO, exempt_value=ZERO, exempt_counted_in_tax_base=rule.tax_base == "turnover",
        tax_base_value=ZERO, tax=ZERO, central_tax=ZERO, state_tax=ZERO, interest_estimate=ZERO,
        rows=[], findings=[], purchases=PurchaseSummary(), filing=filing, overdue=False,
        notes=[
            f"This quarter ended before the company joined the composition scheme on {since:%d-%m-%Y}. "
            "No CMP-08 is due for it: it was a regular dealer then (GSTR-1 and GSTR-3B)."
        ],
        before_scheme=True, period_from=quarter.from_date,
    )


# ── Calculation (pure) ───────────────────────────────────────────────────────


def build_cmp08(
    quarter: CompositionQuarter,
    *,
    category: str,
    rate: Decimal,
    sales: list[SaleDoc],
    notes: list[OutwardNote],
    purchases: PurchaseSummary,
    filing: FilingRecord | None = None,
    today: date,
    exempt_in_tax_base: bool | None = None,
    since: date | None = None,
) -> Cmp08Statement:
    """The CMP-08 figures for one quarter from plain documents.

    ``since`` is the date the company joined the scheme: a quarter that ended before
    it has no CMP-08, and one that contains it counts from that day. ``sales`` and
    ``notes`` are expected to start there already (see ``compute_cmp08``).

    ``exempt_in_tax_base``: whether nil-rated/exempt items (catalogue GST 0%) are
    taxed. ``None`` follows the category: a trader or a service provider pays on
    taxable supplies only, a manufacturer or restaurant on turnover in the State
    (rule 7). A product marked 0% is not always exempt (it may just have no rate set),
    so the exempt figure is always shown for the user to confirm.
    """
    rule = category_rule(category)
    filing = filing or FilingRecord()
    findings: list[Finding] = []
    # A quarter that is paid or filed keeps the rate it was paid at.
    rate_recorded = filing.status != "pending" and filing.rate is not None
    if rate_recorded:
        rate = filing.rate
    if since and quarter.to_date < since:
        return _before_scheme(quarter, category, rule, rate, since, filing)
    period_from = max(quarter.from_date, since) if since else quarter.from_date

    bills = [doc for doc in sales if doc.bill_of_supply]
    tax_invoices = [doc for doc in sales if not doc.bill_of_supply]
    if tax_invoices:
        findings.append(
            Finding(
                "regular_tax_invoices",
                "warning",
                f"These tax invoices charged GST, but they are dated on or after {period_from:%d-%m-%Y}, "
                "when you were already in the composition scheme. They are not counted here, so your "
                "turnover and tax may be too low. Check the date you joined in Settings > Company > GST "
                "registration. If it is right, ask your accountant how to correct these bills.",
                [doc.number for doc in tax_invoices],
            )
        )

    interstate = [
        doc.number for doc in bills
        if doc.place_of_supply and doc.seller_state and doc.place_of_supply != doc.seller_state
    ]
    if interstate:
        findings.append(
            Finding(
                "interstate_bills",
                "warning",
                "Bills of supply with a place of supply in another State. A composition dealer may "
                "not make inter-State supplies of goods (s.10(2)(c)); service providers under "
                "s.10(2A) are limited the same way. They are counted below, but check them.",
                interstate,
            )
        )
    foreign = [doc.number for doc in bills if (doc.currency_code or "INR").upper() != "INR"]
    if foreign:
        findings.append(
            Finding(
                "foreign_currency_bills",
                "warning",
                "Bills in a foreign currency. Exports are inter-State supplies and are not allowed "
                "under the composition scheme. Their stored INR value is counted; check them.",
                foreign,
            )
        )

    gross = _q(sum((doc.value for doc in bills), ZERO))
    exempt = sum((doc.exempt_value for doc in bills), ZERO)
    unknown_rate = [doc.number for doc in bills if any(line.catalogue_rate is None for line in doc.lines)]

    note_value = ZERO
    note_exempt = ZERO
    counted_notes: set[int] = set()
    regular_notes: list[str] = []
    orphan_notes: list[str] = []
    for note in notes:
        for line in note.lines:
            if line.source_invoice_id is None or line.source_bill_of_supply is None:
                orphan_notes.append(note.number)
                continue
            if not line.source_bill_of_supply:
                regular_notes.append(note.number)
                continue
            counted_notes.add(note.id)
            note_value += line.value
            if line.source_catalogue_rate == 0:
                note_exempt += line.value
    if regular_notes:
        findings.append(
            Finding(
                "notes_against_tax_invoices",
                "warning",
                "Credit notes against regular tax invoices. They adjust GSTR-1/3B, not CMP-08, and "
                "are left out here.",
                sorted(set(regular_notes)),
            )
        )
    if orphan_notes:
        findings.append(
            Finding(
                "notes_without_source",
                "check",
                "Credit notes whose lines are not linked to a sale this company made. Not tracked "
                "here: if they reduce your turnover, take them off the value by hand.",
                sorted(set(orphan_notes)),
            )
        )

    outward = _q(gross - note_value)
    exempt = _q(exempt - note_exempt)
    if unknown_rate:
        findings.append(
            Finding(
                "exempt_unknown",
                "check",
                "Bills saved before composition support recorded each product's own GST rate, so "
                "their exempt (nil-rated) part is not known and counts as taxable here. Check them "
                "if they include exempt goods.",
                unknown_rate,
            )
        )

    in_base = (rule.tax_base == "turnover") if exempt_in_tax_base is None else exempt_in_tax_base
    base = outward if in_base else _q(outward - exempt)
    tax_exact = _q(base * rate / Decimal("100"))
    cgst = sgst = head_tax(base, rate)
    tax = cgst + sgst

    rcm_note = (
        "Reverse charge on inward supplies is not recorded in this app. Work out tax on "
        "supplies notified under s.9(3)/9(4) (for example legal services, GTA, renting by the "
        "Central Government) and on import of services, and enter it on the portal."
    )
    if purchases.unregistered_count:
        rcm_note += (
            f" This quarter has {purchases.unregistered_count} purchase(s) worth "
            f"₹{_q(purchases.unregistered_value):,.2f} from unregistered suppliers; check whether any is notified."
        )
    findings.append(Finding("reverse_charge_not_tracked", "check", rcm_note))

    overdue = filing.status == "pending" and today > quarter.due_date
    paid_on = filing.paid_on or (today if filing.status == "pending" else None)
    interest_cgst = interest_sgst = (
        rupees(interest_estimate(cgst, quarter.due_date, paid_on)) if paid_on else ZERO
    )
    interest = interest_cgst + interest_sgst
    rows = [
        TableRow(
            "1",
            "Outward supplies (including exempt supplies)",
            outward, ZERO, cgst, sgst, ZERO,
            note=(
                f"Tax at {rate}% on {'turnover' if in_base else 'taxable turnover'} "
                f"₹{base:,.2f}" + ("" if in_base else f" (exempt ₹{exempt:,.2f} left out)")
                + (f" = ₹{tax_exact:,.2f}, rounded to the rupee for each tax (s.170)." if tax_exact != tax else ".")
                + (" Rate as recorded when this quarter was paid." if rate_recorded else "")
                + (f" Counted from {period_from:%d-%m-%Y}, the day you joined the scheme." if period_from != quarter.from_date else "")
            ),
        ),
        TableRow(
            "2",
            "Inward supplies attracting reverse charge including import of services",
            None, None, None, None, None,
            tracked=False,
            note="Not tracked: check manually and add on the portal.",
        ),
        TableRow(
            "3",
            "Tax payable (1 + 2)",
            None, ZERO, cgst, sgst, ZERO,
            tracked=False,
            note="Row 1 only. Add row 2 if you had reverse-charge inward supplies.",
        ),
        TableRow(
            "4",
            "Interest payable, if any",
            None, ZERO, interest_cgst, interest_sgst, ZERO,
            note=(
                f"Estimate at {INTEREST_RATE_PERCENT}% a year (s.50) from the due date "
                f"{quarter.due_date:%d %b %Y} to "
                f"{'the payment date' if filing.paid_on else 'today'}."
                if interest else "None if paid by the due date."
            ),
        ),
        TableRow(
            "5",
            "Tax and interest paid",
            None,
            ZERO,
            *(
                split_tax(_q((filing.tax_paid or ZERO) + (filing.interest_paid or ZERO)))
                if filing.status != "pending" else (None, None)
            ),
            ZERO,
            tracked=filing.status != "pending",
            note="From your payment record." if filing.status != "pending" else "Not paid yet.",
        ),
    ]

    notes_out = [
        "CMP-08 has no late fee; interest applies to tax paid late. Tax is paid in cash only.",
        "File a NIL statement even in a quarter with no turnover.",
        "CMP-08 cannot be revised after filing. Correct an error in the next quarter's statement.",
    ]
    if outward < 0:
        notes_out.append(
            "The value is negative (credit notes exceed sales). The portal carries negative tax "
            "forward to the next quarter (Table 4 of the next CMP-08)."
        )

    return Cmp08Statement(
        quarter=quarter,
        category=category,
        category_label=rule.label,
        rate=rate,
        tax_base=rule.tax_base,
        bills_count=len(bills),
        gross_bill_value=gross,
        credit_notes_count=len(counted_notes),
        credit_note_value=_q(note_value),
        outward_value=outward,
        exempt_value=exempt,
        exempt_counted_in_tax_base=in_base,
        tax_base_value=base,
        tax=tax,
        central_tax=cgst,
        state_tax=sgst,
        interest_estimate=interest,
        rows=rows,
        findings=findings,
        purchases=purchases,
        filing=filing,
        overdue=overdue,
        notes=notes_out,
        period_from=period_from,
        rate_recorded=rate_recorded,
        tax_exact=tax_exact,
    )


@dataclass
class Gstr4Summary:
    financial_year_start: int
    financial_year_label: str
    due_date: date
    quarters: list[Cmp08Statement]
    outward_value: Decimal
    exempt_value: Decimal
    tax: Decimal
    central_tax: Decimal
    state_tax: Decimal
    tax_paid: Decimal
    purchases: PurchaseSummary
    filing: FilingRecord
    notes: list[str]


def build_gstr4(financial_year_start: int, quarters: list[Cmp08Statement], filing: FilingRecord | None) -> Gstr4Summary:
    def total(attr: str) -> Decimal:
        return _q(sum((getattr(stmt, attr) for stmt in quarters), ZERO))

    def ptotal(attr: str):
        return sum((getattr(stmt.purchases, attr) for stmt in quarters), type(getattr(quarters[0].purchases, attr))())

    purchases = PurchaseSummary(**{name: ptotal(name) for name in PurchaseSummary.__dataclass_fields__})
    paid = _q(sum(((stmt.filing.tax_paid or ZERO) for stmt in quarters if stmt.filing.status != "pending"), ZERO))
    return Gstr4Summary(
        financial_year_start=financial_year_start,
        financial_year_label=quarters[0].quarter.financial_year_label,
        due_date=gstr4_due_date(financial_year_start),
        quarters=quarters,
        outward_value=total("outward_value"),
        exempt_value=total("exempt_value"),
        tax=total("tax"),
        central_tax=total("central_tax"),
        state_tax=total("state_tax"),
        tax_paid=paid,
        purchases=purchases,
        filing=filing or FilingRecord(),
        notes=[
            "A working summary to help you fill GSTR-4 on the GST portal. It is not a file the portal accepts.",
            "Table 5 (tax paid through CMP-08) is auto-filled on the portal from the statements you filed.",
            "Tables 4A-4D list inward supplies by supplier; the purchase totals here are a check figure. "
            "Inward supplies attracting reverse charge are not tracked in this app.",
            "Table 6 needs the outward supplies by composition rate; it is the outward value below at your rate.",
            "Previous financial year's aggregate turnover is needed on the portal; it is not worked out here.",
            "Late fee for GSTR-4 is charged by the portal per day of delay; check the current amount there.",
        ],
    )


# ── Loading from the database ────────────────────────────────────────────────


def _window(quarter: CompositionQuarter, since: date | None = None):
    start = max(quarter.from_date, since) if since else quarter.from_date
    return datetime.combine(start, time.min), datetime.combine(quarter.to_date, time.max)


def load_sales(
    db: Session, quarter: CompositionQuarter, company_id: int | None, since: date | None = None
) -> list[SaleDoc]:
    start, end = _window(quarter, since)
    invoices = (
        db.query(Invoice)
        .options(selectinload(Invoice.items))
        .filter(
            Invoice.status == "active",
            Invoice.voucher_type == "sales",
            Invoice.invoice_date >= start,
            Invoice.invoice_date <= end,
            company_scope(Invoice.company_id, company_id),
        )
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc())
        .all()
    )
    docs = []
    for inv in invoices:
        after_tax_discount = (
            ZERO if takes_discount_before_tax(inv) or not inv.discount_type else invoice_discount_amount(inv)
        )
        docs.append(
            SaleDoc(
                id=inv.id,
                number=inv.invoice_number or f"INV-{inv.id}",
                invoice_date=inv.invoice_date,
                bill_of_supply=bool(inv.bill_of_supply),
                lines=tuple(
                    BillLine(
                        value=to_decimal(item.taxable_amount),
                        catalogue_rate=(
                            to_decimal(item.catalogue_gst_rate) if item.catalogue_gst_rate is not None else None
                        ),
                    )
                    for item in inv.items
                ),
                bill_discount=max(after_tax_discount, ZERO),
                place_of_supply=inv.place_of_supply,
                seller_state=(inv.company_gst or "")[:2] or None,
                currency_code=inv.company_currency_code,
            )
        )
    return docs


def load_outward_notes(
    db: Session, quarter: CompositionQuarter, company_id: int | None, since: date | None = None
) -> list[OutwardNote]:
    start, end = _window(quarter, since)
    notes = (
        db.query(CreditNote)
        .options(selectinload(CreditNote.items))
        .filter(
            CreditNote.status == "active",
            CreditNote.direction == "outward",
            CreditNote.credit_note_date >= start,
            CreditNote.credit_note_date <= end,
            company_scope(CreditNote.company_id, company_id),
        )
        .order_by(CreditNote.credit_note_date.asc(), CreditNote.id.asc())
        .all()
    )
    invoice_ids = {item.invoice_id for note in notes for item in note.items if item.invoice_id}
    item_ids = {item.invoice_item_id for note in notes for item in note.items if item.invoice_item_id}
    # Scoped like the GSTR-3B loader: another company's invoice reads as unknown.
    sources = {}
    if invoice_ids:
        sources = {
            row.id: row
            for row in db.query(Invoice.id, Invoice.bill_of_supply, Invoice.voucher_type)
            .filter(Invoice.id.in_(invoice_ids), company_scope(Invoice.company_id, company_id))
            .all()
        }
    source_lines = {}
    if item_ids:
        source_lines = {
            row.id: row
            for row in db.query(InvoiceItem.id, InvoiceItem.catalogue_gst_rate)
            .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
            .filter(InvoiceItem.id.in_(item_ids), company_scope(Invoice.company_id, company_id))
            .all()
        }
    docs = []
    for note in notes:
        lines = []
        for item in note.items:
            source = sources.get(item.invoice_id)
            if source is not None and source.voucher_type != "sales":
                source = None
            src_line = source_lines.get(item.invoice_item_id)
            lines.append(
                NoteDocLine(
                    value=to_decimal(item.taxable_amount),
                    source_invoice_id=source.id if source is not None else None,
                    source_bill_of_supply=bool(source.bill_of_supply) if source is not None else None,
                    source_catalogue_rate=(
                        to_decimal(src_line.catalogue_gst_rate)
                        if src_line is not None and src_line.catalogue_gst_rate is not None
                        else None
                    ),
                )
            )
        docs.append(
            OutwardNote(
                id=note.id,
                number=note.credit_note_number,
                note_date=note.credit_note_date,
                lines=tuple(lines),
            )
        )
    return docs


def load_purchases(
    db: Session, quarter: CompositionQuarter, company_id: int | None, since: date | None = None
) -> PurchaseSummary:
    start, end = _window(quarter, since)
    rows = (
        db.query(Invoice.ledger_gst, Invoice.taxable_amount, Invoice.total_tax_amount)
        .filter(
            Invoice.status == "active",
            Invoice.voucher_type == "purchase",
            Invoice.invoice_date >= start,
            Invoice.invoice_date <= end,
            company_scope(Invoice.company_id, company_id),
        )
        .all()
    )
    reg = [r for r in rows if (r.ledger_gst or "").strip()]
    unreg = [r for r in rows if not (r.ledger_gst or "").strip()]

    def value(items) -> Decimal:
        return _q(sum((to_decimal(r.taxable_amount) for r in items), ZERO))

    return PurchaseSummary(
        count=len(rows),
        value=value(rows),
        registered_count=len(reg),
        registered_value=value(reg),
        unregistered_count=len(unreg),
        unregistered_value=value(unreg),
        tax_paid_to_suppliers=_q(sum((to_decimal(r.total_tax_amount) for r in rows), ZERO)),
    )


def filing_record(row) -> FilingRecord | None:
    if row is None:
        return None
    return FilingRecord(
        status=row.status,
        tax_paid=to_decimal(row.tax_paid) if row.tax_paid is not None else None,
        interest_paid=to_decimal(row.interest_paid) if row.interest_paid is not None else None,
        paid_on=row.paid_on,
        filed_on=row.filed_on,
        arn=row.arn,
        notes=row.notes,
        rate=to_decimal(row.rate) if getattr(row, "rate", None) is not None else None,
    )


def compute_cmp08(
    db: Session,
    company,
    quarter: CompositionQuarter,
    *,
    today: date,
    filing: FilingRecord | None = None,
    exempt_in_tax_base: bool | None = None,
) -> Cmp08Statement:
    company_id = company.id
    category = company.composition_category or "trader"
    since = getattr(company, "composition_since", None)
    kwargs = dict(
        category=category if category in CATEGORY_RULES else "trader",
        rate=composition_rate(company),
        filing=filing,
        today=today,
        exempt_in_tax_base=exempt_in_tax_base,
        since=since,
    )
    if since and quarter.to_date < since:
        return build_cmp08(quarter, sales=[], notes=[], purchases=PurchaseSummary(), **kwargs)
    return build_cmp08(
        quarter,
        sales=load_sales(db, quarter, company_id, since),
        notes=load_outward_notes(db, quarter, company_id, since),
        purchases=load_purchases(db, quarter, company_id, since),
        **kwargs,
    )


def quarters_of(financial_year_start: int) -> list[CompositionQuarter]:
    return [resolve_quarter(financial_year_start, q) for q in (1, 2, 3, 4)]
