"""Currency codes, and money as people read it (₹1,234.00)."""

from decimal import Decimal, ROUND_HALF_UP

# Default used when older company records have no currency configured.
DEFAULT_CURRENCY_CODE = "INR"


def resolve_currency_code(value: str | None) -> str:
    return (value or "").strip() or DEFAULT_CURRENCY_CODE


def format_inr(value: float, currency: str = "INR") -> str:
    """Format a money value using Indian (lakh/crore) digit grouping for INR.

    e.g. 1234567.5 -> "₹12,34,567.50". The minus sign, when present, goes in
    front of the ₹ symbol rather than between it and the digits. Non-INR
    currency codes fall back to a plain "<amount> <code>" string (Western
    grouping) so this stays a drop-in formatter for callers that pass through
    whatever currency the company is configured with.
    """
    try:
        if currency == "INR":
            # Round to 2 decimal places first so float precision cannot drop a rupee.
            # (e.g. 6490.999999999999 must become ₹6,491.00, not ₹6,490.00)
            d = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            neg = d < 0
            d = abs(d)
            integer_part = int(d)
            decimal_part = f"{d - Decimal(integer_part):.2f}"[1:]  # ".xx"
            s = str(integer_part)
            if len(s) > 3:
                last3 = s[-3:]
                rest = s[:-3]
                groups = []
                while rest:
                    groups.append(rest[-2:])
                    rest = rest[:-2]
                groups.reverse()
                s = ",".join(groups) + "," + last3
            result = f"₹{s}{decimal_part}"
            return f"-{result}" if neg else result
        return f"{value:,.2f} {currency}"
    except Exception:
        return f"{value:,.2f}"


def format_currency(value: float, currency_code: str | None = None) -> str:
    """Format a currency value with the appropriate symbol.

    INR uses Indian (lakh/crore) digit grouping via :func:`format_inr`; other
    currencies keep Western (thousands) grouping. Either way, a negative
    amount's minus sign is printed in front of the symbol (``-$500.00``),
    not between the symbol and the digits (``$-500.00``). Only USD, EUR and
    GBP get a symbol; any other code (AED, say) prints as "1,234.50 AED"
    rather than borrowing the dollar sign.
    """
    code = resolve_currency_code(currency_code)
    try:
        if code == "INR":
            return format_inr(value, "INR")
        symbol = {"USD": "$", "EUR": "€", "GBP": "£"}.get(code)
        if symbol is None:
            return format_inr(value, code)
        neg = value < 0
        formatted = f"{symbol}{abs(value):,.2f}"
        return f"-{formatted}" if neg else formatted
    except Exception:
        return f"{value:,.2f}"


def format_balance_dr_cr(value: float, currency_code: str | None = None) -> str:
    """A ledger balance as an unsigned amount with its side: "₹4,200.00 Dr".

    Dr means the party owes us; Cr means we owe them. A balance that rounds
    to zero at 2 places reads "₹0.00" with no side, so a settled account
    (0.10 + 0.20 - 0.30 in floats) never prints a minus sign or a stray Cr.
    This is the one wording the statement screen, PDF, email and share page
    share, so they cannot disagree about a balance.
    """
    rounded = Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if rounded == 0:
        return format_currency(0, currency_code)
    side = "Dr" if rounded > 0 else "Cr"
    return f"{format_currency(float(abs(rounded)), currency_code)} {side}"
