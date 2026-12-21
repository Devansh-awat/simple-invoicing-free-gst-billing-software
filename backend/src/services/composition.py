"""The GST composition scheme (section 10 CGST Act): the rules the app applies.

Pure values and helpers, no database. Each figure says where it comes from, so a
change in the law is a change here. Checked in December 2026 against:

* CBIC, "Composition Levy Scheme" flyer (updated November 2022),
  https://www.gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/composition-levy-scheme.pdf
  -- limits Rs 1.5 crore (Rs 75 lakh in the special category States) for goods,
  Rs 50 lakh for services under section 10(2A); rates 1% manufacturers and traders,
  5% restaurants, 6% services, always CGST + SGST/UTGST in equal halves; bill of
  supply with "composition taxable person, not eligible to collect tax on supplies";
  no input tax credit; no inter-State outward supply.
* CGST Rules, Chapter II (Composition Rules), https://cbic-gst.gov.in/composition-rules.html
* Notification 14/2019-Central Tax (7 March 2019): the Rs 75 lakh States.
* Notification 50/2020-Central Tax: rule 7 as substituted, with the 6% rate for services
  under section 10(2A) (first allowed by Notification 2/2019-Central Tax (Rate)).
* Form GST CMP-08 as inserted by Notification 20/2019-Central Tax (23 April 2019),
  and the GST portal's CMP-08 FAQ, https://tutorial.gst.gov.in/userguide/returns/FAQs_CMP02.htm
  -- due on the 18th of the month after the quarter; no late fee; interest on late payment.
* Notification 12/2024-Central Tax (10 July 2024): GSTR-4 due 30 June after the
  financial year, from FY 2024-25 (30 April before that).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal

RegistrationType = Literal["regular", "composition"]
CompositionCategory = Literal["trader", "manufacturer", "restaurant", "services"]

REGISTRATION_TYPES: tuple[str, ...] = ("regular", "composition")
COMPOSITION_CATEGORIES: tuple[str, ...] = ("trader", "manufacturer", "restaurant", "services")

# The words rule 5(1)(g) of the CGST Rules (as CBIC numbers it) puts at the top of
# every bill of supply a composition dealer issues. Printed exactly as the rule has them.
COMPOSITION_DECLARATION = "Composition taxable person, not eligible to collect tax on supplies"
BILL_OF_SUPPLY_TITLE = "Bill of Supply"


@dataclass(frozen=True)
class CategoryRule:
    label: str
    # Total rate in percent: half is CGST and half SGST/UTGST.
    default_rate: Decimal
    # What the rate is charged on. "turnover": all supplies in the State, exempt
    # ones included (manufacturers, restaurants). "taxable": taxable supplies only
    # (traders and section 10(2A) services, rule 7 as substituted by 50/2020-CT).
    tax_base: Literal["turnover", "taxable"]
    turnover_limit_note: str
    source: str


CATEGORY_RULES: dict[str, CategoryRule] = {
    "trader": CategoryRule(
        label="Trader of goods",
        default_rate=Decimal("1.00"),
        tax_base="taxable",
        turnover_limit_note="Rs 1.5 crore (Rs 75 lakh in Arunachal Pradesh, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura, Uttarakhand)",
        source="Rule 7 CGST Rules: 0.5% CGST + 0.5% SGST of the turnover of taxable supplies in the State",
    ),
    "manufacturer": CategoryRule(
        label="Manufacturer of goods",
        default_rate=Decimal("1.00"),
        tax_base="turnover",
        turnover_limit_note="Rs 1.5 crore (Rs 75 lakh in the special category States)",
        source="Rule 7 CGST Rules: 0.5% CGST + 0.5% SGST of the turnover in the State",
    ),
    "restaurant": CategoryRule(
        label="Restaurant (not serving alcohol)",
        default_rate=Decimal("5.00"),
        tax_base="turnover",
        turnover_limit_note="Rs 1.5 crore (Rs 75 lakh in the special category States)",
        source="Rule 7 CGST Rules: 2.5% CGST + 2.5% SGST of the turnover in the State",
    ),
    "services": CategoryRule(
        label="Supplier of services (section 10(2A))",
        default_rate=Decimal("6.00"),
        tax_base="taxable",
        turnover_limit_note="Rs 50 lakh",
        source=(
            "Rule 7 CGST Rules (Notification 50/2020-Central Tax): 3% CGST + 3% SGST of the turnover "
            "of taxable supplies in the State"
        ),
    ),
}

# Notification 14/2019-Central Tax: the Rs 75 lakh limit for goods. GST state codes.
SPECIAL_CATEGORY_STATE_CODES: frozenset[str] = frozenset({"12", "14", "17", "15", "13", "11", "16", "05"})


def is_composition(company) -> bool:
    return getattr(company, "gst_registration_type", None) == "composition"


def category_rule(category: str | None) -> CategoryRule:
    return CATEGORY_RULES.get(category or "trader", CATEGORY_RULES["trader"])


def composition_rate(company) -> Decimal:
    """The company's total composition rate in percent: what it stored, else its category's."""
    stored = getattr(company, "composition_rate", None)
    if stored is not None:
        return Decimal(str(stored))
    return category_rule(getattr(company, "composition_category", None)).default_rate


def split_tax(tax: Decimal) -> tuple[Decimal, Decimal]:
    """(CGST, SGST) halves that add back up to ``tax`` exactly. Never IGST."""
    cgst = (tax / 2).quantize(Decimal("0.01"))
    return cgst, tax - cgst


# --- return periods ------------------------------------------------------------

QUARTER_LABELS = {1: "Apr-Jun", 2: "Jul-Sep", 3: "Oct-Dec", 4: "Jan-Mar"}


class InvalidCompositionPeriod(ValueError):
    pass


@dataclass(frozen=True)
class CompositionQuarter:
    financial_year_start: int  # 2025 for FY 2025-26
    quarter: int  # 1 = Apr-Jun ... 4 = Jan-Mar

    @property
    def from_date(self) -> date:
        month = 1 + 3 * self.quarter if self.quarter < 4 else 1
        year = self.financial_year_start if self.quarter < 4 else self.financial_year_start + 1
        return date(year, month, 1)

    @property
    def to_date(self) -> date:
        ends = {1: (6, 30), 2: (9, 30), 3: (12, 31), 4: (3, 31)}
        month, day = ends[self.quarter]
        year = self.financial_year_start if self.quarter < 4 else self.financial_year_start + 1
        return date(year, month, day)

    @property
    def due_date(self) -> date:
        """CMP-08: the 18th of the month after the quarter (rule 62(1)(i))."""
        end = self.to_date
        if end.month == 12:
            return date(end.year + 1, 1, 18)
        return date(end.year, end.month + 1, 18)

    @property
    def financial_year_label(self) -> str:
        return fy_label(self.financial_year_start)

    @property
    def label(self) -> str:
        return f"{QUARTER_LABELS[self.quarter]} {self.financial_year_label}"


def fy_label(financial_year_start: int) -> str:
    return f"{financial_year_start}-{str(financial_year_start + 1)[-2:]}"


def resolve_quarter(financial_year_start: int, quarter: int) -> CompositionQuarter:
    if quarter not in QUARTER_LABELS:
        raise InvalidCompositionPeriod("Quarter must be 1 (Apr-Jun), 2 (Jul-Sep), 3 (Oct-Dec) or 4 (Jan-Mar).")
    if not 2017 <= financial_year_start <= 2100:
        raise InvalidCompositionPeriod("Financial year must start between 2017 and 2100.")
    return CompositionQuarter(financial_year_start, quarter)


def quarter_for(day: date) -> CompositionQuarter:
    if day.month >= 4:
        return CompositionQuarter(day.year, (day.month - 4) // 3 + 1)
    return CompositionQuarter(day.year - 1, 4)


def gstr4_due_date(financial_year_start: int) -> date:
    """30 June after the year from FY 2024-25 (Notification 12/2024-CT), 30 April before."""
    if financial_year_start >= 2024:
        return date(financial_year_start + 1, 6, 30)
    return date(financial_year_start + 1, 4, 30)


# Section 50(1) CGST Act read with Notification 13/2017-Central Tax: 18% a year on
# tax paid late. An estimate only: the portal computes the interest it charges.
INTEREST_RATE_PERCENT = Decimal("18")


def interest_estimate(tax: Decimal, due: date, paid_on: date) -> Decimal:
    """Exact, so the caller rounds it once."""
    if tax <= 0 or paid_on <= due:
        return Decimal("0.00")
    days = (paid_on - due).days
    return tax * INTEREST_RATE_PERCENT / Decimal("100") * Decimal(days) / Decimal("365")


# Shown wherever the app would otherwise compute input tax credit.
NO_ITC_NOTE = (
    "Composition scheme: input tax credit is not available (section 10(4), CGST Act). GST "
    "on your purchases is part of their cost, so it is recorded but never set off against "
    "tax. Your tax is a flat rate on turnover, paid through CMP-08."
)
