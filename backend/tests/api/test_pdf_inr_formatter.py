"""Unit tests for the INR money formatter used by PDF templates.

Covers the float-precision rounding bug that could drop a rupee from totals
(see issue #791), and the Indian-grouping / negative-sign bug in the
invoice, purchase, quotation, credit note and receipt PDFs (see issue #819).
"""

from src.core.currency import format_balance_dr_cr
from src.services.pdf_templates.builders import _fmt_currency
from src.services.pdf_templates.design_parts import money
from src.services.pdf_templates.ledger_template import _fmt_inr
from src.api.routes.payments import _fmt_amt


def test_fmt_inr_rounds_float_just_below_whole_rupee():
    # 6490.999999999999 must not become ₹6,490.00
    assert _fmt_inr(6490.999999999999) == "₹6,491.00"


def test_fmt_inr_indian_grouping_with_carry():
    assert _fmt_inr(166506.99999999997) == "₹1,66,507.00"


def test_fmt_inr_negative_balance():
    assert _fmt_inr(-1234.56) == "-₹1,234.56"


def test_fmt_inr_tiny_negative_residue_does_not_show_minus_zero():
    # A float residue that rounds to zero must not print as -₹0.00
    assert _fmt_inr(-0.0000001) == "₹0.00"
    assert _fmt_inr(-0.004) == "₹0.00"
    assert _fmt_inr(-0.005) == "-₹0.01"  # ROUND_HALF_UP


def test_fmt_inr_zero_and_positive():
    assert _fmt_inr(0.0) == "₹0.00"
    assert _fmt_inr(1000) == "₹1,000.00"
    assert _fmt_inr(1234567.89) == "₹12,34,567.89"


def test_fmt_inr_non_inr_currency():
    assert _fmt_inr(1234.5, currency="USD") == "1,234.50 USD"


# --- issue #819: invoice/purchase/quotation/credit-note PDFs used Western
# grouping and printed negatives as "₹-500.00" instead of "-₹500.00". ---


def test_fmt_currency_inr_uses_indian_grouping():
    assert _fmt_currency(1234567.5, "INR") == "₹12,34,567.50"


def test_fmt_currency_inr_negative_sign_in_front_of_symbol():
    assert _fmt_currency(-500, "INR") == "-₹500.00"


def test_fmt_currency_non_inr_keeps_western_grouping():
    assert _fmt_currency(1234567.5, "USD") == "$1,234,567.50"
    assert _fmt_currency(1234567.5, "EUR") == "€1,234,567.50"
    assert _fmt_currency(1234567.5, "GBP") == "£1,234,567.50"


def test_fmt_currency_non_inr_negative_sign_in_front_of_symbol():
    assert _fmt_currency(-500, "USD") == "-$500.00"


def test_fmt_amt_inr_uses_indian_grouping():
    assert _fmt_amt(1234567.5, "INR") == "₹12,34,567.50"


def test_fmt_amt_inr_negative_sign_in_front_of_symbol():
    assert _fmt_amt(-500, "INR") == "-₹500.00"


def test_fmt_amt_non_inr_keeps_western_grouping():
    assert _fmt_amt(1234567.5, "USD") == "$1,234,567.50"


# --- Currencies with no symbol of their own (AED is on the company page)
# must not borrow the dollar sign; they print the code after the amount. ---


def test_fmt_currency_aed_prints_code_not_dollar_sign():
    assert _fmt_currency(1234567.5, "AED") == "1,234,567.50 AED"
    assert _fmt_currency(-500, "AED") == "-500.00 AED"
    assert "$" not in _fmt_currency(1234.5, "AED")


def test_fmt_amt_aed_prints_code_not_dollar_sign():
    assert _fmt_amt(1234567.5, "AED") == "1,234,567.50 AED"
    assert _fmt_amt(-500, "AED") == "-500.00 AED"


def test_statement_balance_aed_prints_code_not_dollar_sign():
    assert format_balance_dr_cr(4200, "AED") == "4,200.00 AED Dr"
    assert format_balance_dr_cr(-2500, "AED") == "2,500.00 AED Cr"
    assert format_balance_dr_cr(0, "AED") == "0.00 AED"


def test_money_without_symbol_strips_trailing_currency_code():
    assert money(1234.5, "AED", symbol=False) == "1,234.50"
    assert money(-1234.5, "AED", symbol=False) == "-1,234.50"
    assert money(1234.5, "USD", symbol=False) == "1,234.50"
