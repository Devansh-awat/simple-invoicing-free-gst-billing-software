"""The CMP-08 calculation on plain documents (no database)."""

from datetime import date, datetime
from decimal import Decimal as D

import pytest

from src.services.composition import (
    InvalidCompositionPeriod,
    composition_rate,
    gstr4_due_date,
    interest_estimate,
    quarter_for,
    resolve_quarter,
    split_tax,
)
from src.services.gst_returns.cmp08 import (
    BillLine,
    FilingRecord,
    NoteDocLine,
    OutwardNote,
    PurchaseSummary,
    SaleDoc,
    build_cmp08,
    build_gstr4,
)

Q = resolve_quarter(2026, 1)


def bill(n, *lines, bos=True, discount=0, pos="29", currency="INR"):
    return SaleDoc(
        id=n, number=f"B-{n}", invoice_date=datetime(2026, 5, 1), bill_of_supply=bos,
        lines=tuple(BillLine(D(str(v)), None if r is None else D(str(r))) for v, r in lines),
        bill_discount=D(str(discount)), place_of_supply=pos, seller_state="29", currency_code=currency,
    )


def note(n, *lines):
    return OutwardNote(
        id=n, number=f"CN-{n}", note_date=datetime(2026, 6, 1),
        lines=tuple(NoteDocLine(D(str(v)), src, bos, None if r is None else D(str(r))) for v, src, bos, r in lines),
    )


def run(sales=(), notes=(), category="trader", rate="1", **kw):
    return build_cmp08(
        Q, category=category, rate=D(rate), sales=list(sales), notes=list(notes),
        purchases=PurchaseSummary(), today=date(2026, 7, 1), **kw,
    )


def test_quarters_due_dates_and_labels():
    assert (Q.from_date, Q.to_date, Q.due_date) == (date(2026, 4, 1), date(2026, 6, 30), date(2026, 7, 18))
    q4 = resolve_quarter(2026, 4)
    assert (q4.from_date, q4.to_date, q4.due_date) == (date(2027, 1, 1), date(2027, 3, 31), date(2027, 4, 18))
    assert quarter_for(date(2027, 2, 3)) == q4
    assert gstr4_due_date(2026) == date(2027, 6, 30)
    with pytest.raises(InvalidCompositionPeriod):
        resolve_quarter(2026, 5)


def test_tax_splits_into_equal_halves_and_odd_paise_go_to_cgst():
    assert split_tax(D("11.00")) == (D("5.50"), D("5.50"))
    cgst, sgst = split_tax(D("0.03"))
    assert cgst + sgst == D("0.03")


def test_trader_pays_on_taxable_turnover_only():
    s = run([bill(1, (1000, 18), (500, 0)), bill(2, (300, 5))])
    assert (s.outward_value, s.exempt_value, s.tax_base_value, s.tax_exact) == (D("1800.00"), D("500.00"), D("1300.00"), D("13.00"))
    # Section 170: each head is rounded to the rupee, ₹6.50 + ₹6.50 → ₹7 + ₹7.
    assert (s.central_tax, s.state_tax, s.tax) == (D("7.00"), D("7.00"), D("14.00"))
    assert "rounded to the rupee" in s.rows[0].note
    assert s.rows[0].value == D("1800.00") and s.rows[0].integrated_tax == 0


def test_manufacturer_and_restaurant_pay_on_all_turnover():
    for category in ("manufacturer", "restaurant"):
        s = run([bill(1, (1000, 18), (500, 0))], category=category, rate="5")
        assert s.tax_base_value == D("1500.00") and s.tax_exact == D("75.00")
        # ₹37.50 a head rounds up to ₹38 each (s.170).
        assert s.tax == D("76.00")


def test_credit_notes_reduce_value_and_exempt_share():
    s = run([bill(1, (1000, 0), (1000, 5))], [note(1, (200, 1, True, 0))])
    assert s.outward_value == D("1800.00") and s.exempt_value == D("800.00")
    assert s.credit_note_value == D("200.00") and s.credit_notes_count == 1


def test_notes_against_tax_invoices_or_unknown_sources_are_flagged_not_counted():
    s = run([bill(1, (1000, 5))], [note(1, (100, 9, False, 18)), note(2, (50, None, None, None))])
    assert s.outward_value == D("1000.00")
    codes = {f.code: f for f in s.findings}
    assert codes["notes_against_tax_invoices"].documents == ["CN-1"]
    assert codes["notes_without_source"].severity == "check"


def test_after_tax_bill_discount_reduces_value_and_exempt_share_pro_rata():
    s = run([bill(1, (600, 0), (400, 18), discount=100)])
    assert s.outward_value == D("900.00") and s.exempt_value == D("540.00")


def test_regular_tax_invoices_inter_state_and_foreign_bills_are_warned():
    s = run([bill(1, (100, 5), bos=False), bill(2, (100, 5), pos="27"), bill(3, (100, 5), currency="USD")])
    codes = {f.code: f.documents for f in s.findings}
    assert codes["regular_tax_invoices"] == ["B-1"]
    assert codes["interstate_bills"] == ["B-2"]
    assert codes["foreign_currency_bills"] == ["B-3"]
    assert s.outward_value == D("200.00")


def test_unknown_catalogue_rate_and_reverse_charge_are_check_manually_not_zero():
    s = run([bill(1, (100, None))])
    codes = {f.code: f.severity for f in s.findings}
    assert codes["exempt_unknown"] == "check"
    assert codes["reverse_charge_not_tracked"] == "check"
    assert s.rows[1].tracked is False and s.rows[1].value is None


def test_negative_quarter_is_carried_forward_note():
    s = run([bill(1, (100, 5))], [note(1, (300, 7, True, 5))])
    assert s.outward_value == D("-200.00") and s.tax == D("-2.00")
    assert any("carries negative tax forward" in n for n in s.notes)


def test_late_payment_interest_estimate_and_overdue():
    assert interest_estimate(D("1000"), date(2026, 7, 18), date(2026, 7, 18)) == 0
    assert round(interest_estimate(D("1000"), date(2026, 7, 18), date(2026, 8, 17)), 2) == D("14.79")
    s = build_cmp08(Q, category="trader", rate=D("1"), sales=[bill(1, (100000, 5))], notes=[],
                    purchases=PurchaseSummary(), today=date(2026, 8, 17))
    # ₹7.40 on each head's ₹500, rounded to the rupee.
    assert s.overdue is True and s.interest_estimate == D("14.00")
    paid = build_cmp08(Q, category="trader", rate=D("1"), sales=[bill(1, (100000, 5))], notes=[],
                       purchases=PurchaseSummary(), today=date(2026, 8, 17),
                       filing=FilingRecord(status="paid", paid_on=date(2026, 7, 15), tax_paid=D("1000")))
    assert paid.overdue is False and paid.interest_estimate == 0
    assert paid.rows[4].tracked and paid.rows[4].central_tax == D("500.00")


def test_gstr4_adds_the_four_quarters():
    quarters = [
        build_cmp08(resolve_quarter(2026, q), category="trader", rate=D("1"), sales=[bill(q, (1000 * q, 5))],
                    notes=[], purchases=PurchaseSummary(count=1, value=D("10")), today=date(2027, 5, 1),
                    filing=FilingRecord(status="filed", tax_paid=D(10 * q)))
        for q in (1, 2, 3, 4)
    ]
    summary = build_gstr4(2026, quarters, None)
    assert summary.outward_value == D("10000.00") and summary.tax == D("100.00") and summary.tax_paid == D("100.00")
    assert summary.purchases.count == 4 and summary.purchases.value == D("40")
    assert summary.due_date == date(2027, 6, 30)


def test_rate_defaults_to_category_and_honours_an_override():
    from types import SimpleNamespace as NS

    assert composition_rate(NS(composition_category="services", composition_rate=None)) == D("6.00")
    assert composition_rate(NS(composition_category="trader", composition_rate=D("0.5"))) == D("0.5")


def test_rounding_each_head_to_the_rupee():
    from src.services.gst_returns.cmp08 import head_tax, rupees

    assert rupees(D("6.49")) == D("6.00") and rupees(D("6.50")) == D("7.00")
    assert head_tax(D("1300"), D("1")) == D("7.00")
    assert head_tax(D("1298"), D("1")) == D("6.00")
    # ₹50.495 and ₹50.4975 a head: under 50 paise, so ₹50 + ₹50. Rounding to paise first gave ₹51.
    for base in ("10099", "10099.50"):
        s = run([bill(1, (base, 5))])
        assert (s.central_tax, s.state_tax, s.tax) == (D("50.00"), D("50.00"), D("100.00")), base
        assert (s.rows[0].central_tax, s.rows[0].state_tax) == (D("50.00"), D("50.00"))
        assert (s.rows[2].central_tax, s.rows[2].state_tax) == (D("50.00"), D("50.00"))


@pytest.mark.parametrize("sales_value,today,head", [
    (100000, date(2026, 8, 25), "9.00"),  # ₹500 a head, 38 days late: ₹9.3699
    (101400, date(2026, 8, 17), "8.00"),  # ₹507 a head, 30 days late: ₹7.5008
    (121600, date(2026, 8, 12), "7.00"),  # ₹608 a head, 25 days late: ₹7.4959, which is ₹7.50 in paise
])
def test_interest_is_rounded_once_and_equal_for_both_heads(sales_value, today, head):
    s = build_cmp08(Q, category="trader", rate=D("1"), sales=[bill(1, (sales_value, 5))], notes=[],
                    purchases=PurchaseSummary(), today=today)
    assert (s.rows[3].central_tax, s.rows[3].state_tax) == (D(head), D(head))
    assert s.interest_estimate == D(head) * 2


def test_tax_invoices_dated_inside_the_scheme_are_listed_as_not_counted():
    s = run([bill(1, (1000, 18), bos=False), bill(2, (400, 18))], since=date(2026, 5, 1))
    finding = next(f for f in s.findings if f.code == "regular_tax_invoices")
    assert finding.documents == ["B-1"] and s.outward_value == D("400.00")
    assert "dated on or after 01-05-2026" in finding.message and "not counted" in finding.message
    # They are not from before the company joined, so GSTR-1/3B "before you opted in" is wrong for them.
    assert "GSTR" not in finding.message


def test_a_quarter_before_joining_the_scheme_has_nothing_to_file():
    s = run([bill(1, (1000, 5))], since=date(2026, 7, 15))
    assert s.before_scheme and s.rows == [] and s.tax == 0 and not s.overdue
    assert "before the company joined" in s.notes[0]


def test_the_joining_quarter_counts_from_the_joining_day():
    s = run([bill(1, (1000, 5))], since=date(2026, 5, 10))
    assert not s.before_scheme and s.period_from == date(2026, 5, 10)
    assert "Counted from 10-05-2026" in s.rows[0].note


def test_a_paid_quarter_keeps_the_rate_it_was_paid_at():
    paid = FilingRecord(status="paid", paid_on=date(2026, 7, 10), tax_paid=D("10"), rate=D("1"))
    s = run([bill(1, (1000, 5))], rate="2", filing=paid)
    assert s.rate == D("1") and s.rate_recorded and s.tax == D("10.00")
    assert "Rate as recorded" in s.rows[0].note
    # A pending quarter follows today's rate.
    s = run([bill(1, (1000, 5))], rate="2", filing=FilingRecord(rate=D("1")))
    assert s.rate == D("2") and not s.rate_recorded
