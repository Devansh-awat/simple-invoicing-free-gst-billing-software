"""Pieces the Modern and Classic invoice designs share (#1307).

Today's layout (``standard``) does not use these, so its output is unchanged.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal

from src.core.validation import GST_STATE_NAMES
from src.models.invoice import Invoice, InvoiceItem
from src.models.product import Product
from src.services.line_serials import serials_by_line as _serials_by_line

from .builders import terms_lines as printed_terms_lines
from .builders import (
    is_bill_of_supply,
    _amount_in_words_indian,
    _e,
    _fmt_currency,
    _fmt_rate,
    _money,
    bill_discount_label,
    bill_discount_share_label,
    bill_discount_total,
    invoice_discount_amount,
    LineTax,
    line_discount_label,
    line_tax_split,
    shows_discount_before_tax,
    takes_discount_before_tax,
    tcs_label,
)
from .invoice_design import TEXT_COLOURS, TEXT_PARTS, PartStyle, TextStyles

# Rule 48(4) CGST Rules: the copies of a tax invoice for goods. The challan
# template uses the same pattern (CHALLAN_COPY_LABELS). A5 and thermal bills keep
# today's "Original" / "Duplicate" / "Triplicate".
RULE48_COPY_LABELS = ("Original for recipient", "Duplicate for transporter", "Triplicate for supplier")


def rule48_copy_label(copy_number: int) -> str:
    if 1 <= copy_number <= len(RULE48_COPY_LABELS):
        return RULE48_COPY_LABELS[copy_number - 1]
    n = copy_number
    suffix = "th" if (n % 100) in (11, 12, 13) else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix} Copy"


def money(value: Decimal | float, currency: str | None, *, symbol: bool = True) -> str:
    """An amount for a number cell: ``1,19,98,800.00``, with the symbol only when asked."""
    text = _fmt_currency(float(value), currency)
    if symbol:
        return text
    # Strip a leading currency symbol or code (e.g. "₹", "$", "AED "), keep the sign.
    sign = "-" if text.startswith("-") else ""
    body = text[1:] if sign else text
    i = 0
    while i < len(body) and not body[i].isdigit():
        i += 1
    return sign + body[i:]


def rate(value: Decimal | float) -> str:
    return f"{_fmt_rate(float(value))}%"


# ---------------------------------------------------------------------------
# States
# ---------------------------------------------------------------------------

def gstin_state_code(gstin: str | None) -> str | None:
    """The 2-digit state code a GSTIN starts with, when it is a known state."""
    code = (gstin or "").strip()[:2]
    return code if code in GST_STATE_NAMES else None


def seller_state_code(invoice: Invoice) -> str | None:
    """The seller's state: the company has no state field, so its GSTIN decides."""
    return gstin_state_code(invoice.company_gst)


def buyer_state_code(invoice: Invoice) -> str | None:
    """The buyer's state, from their GSTIN. None for a walk-in customer.

    A customer has no state field of its own yet; when one lands it goes first.
    """
    return gstin_state_code(invoice.ledger_gst)


def state_name(code: str) -> str:
    return GST_STATE_NAMES.get(code, code)


# ---------------------------------------------------------------------------
# Item rows
# ---------------------------------------------------------------------------

def serials_by_line(items: list[InvoiceItem], serials_map: dict[int, list[str]] | None) -> list[list[str]]:
    """Each line's serials: a product on two lines shows each serial on one line (#1369)."""
    return _serials_by_line(items, serials_map)


def item_sub_lines_html(
    item: InvoiceItem,
    product: Product | None,
    serials: list[str],
    currency: str | None,
    *,
    tax_inclusive: bool,
    show_sku: bool,
) -> str:
    """Under the item name: SKU, description, discounts, then ``IMEI/SN: …``.

    Each serial is its own nowrap span joined with ", ", so a long list breaks only
    between numbers, never inside an IMEI.
    """
    out = []
    if show_sku and product is not None and product.sku:
        out.append(f'<span class="sub sku">SKU: {_e(product.sku)}</span>')
    if item.description:
        out.append(f'<span class="sub desc">{_e(item.description)}</span>')
    for label in (
        line_discount_label(item, currency, tax_inclusive=tax_inclusive),
        bill_discount_share_label(item, currency),
    ):
        if label:
            out.append(f'<span class="sub disc">{_e(label)}</span>')
    if serials:
        numbers = ", ".join(f'<span class="sn">{_e(s)}</span>' for s in serials)
        out.append(f'<span class="sub serials">IMEI/SN: {numbers}</span>')
    return "".join(out)


def line_tax(item: InvoiceItem, interstate_supply: bool) -> LineTax:
    """A line's GST as Modern and Classic print it: ``line_tax_split``, made to add
    up to the line's own ``tax_amount``.

    A line saved today always does (CGST + SGST, or IGST, is its tax). On a bill
    saved before the split columns, the ``20260416000002`` backfill gave the last
    line whatever the bill-level split left over, which on an odd-paise intrastate
    bill is a paisa too much (tax 30.01 split 15.01 + 15.01). Such a line is split
    again from its tax: half each, the odd paisa on CGST. Today's layout keeps
    ``line_tax_split`` as it is.
    """
    split = line_tax_split(item, interstate_supply)
    tax = Decimal(str(item.tax_amount or 0))
    if tax <= 0 or split.tax == tax:
        return split
    zero = Decimal("0")
    gst_rate = Decimal(str(item.gst_rate or 0))
    if interstate_supply:
        return LineTax(zero, zero, tax, zero, gst_rate)
    cgst = _money(tax / Decimal("2"))
    return LineTax(cgst, tax - cgst, zero, gst_rate / 2, zero)


# ---------------------------------------------------------------------------
# HSN/SAC-wise tax summary
# ---------------------------------------------------------------------------

@dataclass
class HsnRow:
    hsn: str
    gst_rate: Decimal
    half_rate: Decimal = Decimal("0")
    igst_rate: Decimal = Decimal("0")
    taxable: Decimal = Decimal("0")
    cgst: Decimal = Decimal("0")
    sgst: Decimal = Decimal("0")
    igst: Decimal = Decimal("0")

    @property
    def tax(self) -> Decimal:
        return self.cgst + self.sgst + self.igst


@dataclass
class HsnSummary:
    rows: list[HsnRow] = field(default_factory=list)
    total: HsnRow = field(default_factory=lambda: HsnRow(hsn="Total", gst_rate=Decimal("0")))


def line_hsn(item: InvoiceItem, product: Product | None) -> str:
    """The line's HSN/SAC, falling back to the product's, else ``N/A``."""
    return (item.hsn_sac or (product.hsn_sac if product else None) or "N/A").strip() or "N/A"


def build_hsn_summary(
    items: list[InvoiceItem], product_map: dict[int, Product], interstate_supply: bool
) -> HsnSummary:
    """One row per (HSN/SAC, GST rate), in the order they first appear on the bill.

    Two lines on the same HSN and rate merge; the same HSN at two rates stays two
    rows. Each line's tax is split the way its item row prints it, so the rows
    always add up to the item table.
    """
    summary = HsnSummary()
    by_key: dict[tuple[str, Decimal], HsnRow] = {}
    for item in items:
        product = product_map.get(item.product_id)
        gst_rate = Decimal(str(item.gst_rate or 0)).normalize()
        key = (line_hsn(item, product), gst_rate)
        split = line_tax(item, interstate_supply)
        row = by_key.get(key)
        if row is None:
            row = HsnRow(hsn=key[0], gst_rate=gst_rate)
            by_key[key] = row
            summary.rows.append(row)
        row.half_rate = max(row.half_rate, split.half_rate)
        row.igst_rate = max(row.igst_rate, split.igst_rate)
        row.taxable += Decimal(str(item.taxable_amount or 0))
        row.cgst += split.cgst
        row.sgst += split.sgst
        row.igst += split.igst
    total = summary.total
    for row in summary.rows:
        total.taxable += row.taxable
        total.cgst += row.cgst
        total.sgst += row.sgst
        total.igst += row.igst
    return summary


# ---------------------------------------------------------------------------
# Totals
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class TotalLine:
    label: str
    amount: float
    bold: bool = False


@dataclass(frozen=True)
class BillTax:
    cgst: Decimal
    sgst: Decimal
    igst: Decimal


def bill_tax(invoice: Invoice, interstate_supply: bool) -> BillTax:
    """The bill's CGST, SGST and IGST as saved on the invoice: what its total adds up from.

    Every bill saved today stores the split, equal to its lines' sums, and that is
    used as is. Bills saved before the split columns (April 2026) can store only
    ``total_tax_amount``, with CGST, SGST and IGST all 0. The
    ``20260416000002`` backfill split their lines, and on an intrastate bill with
    an odd-paise tax it rounded the tax up by a paisa (60.01 became 30.01 + 30.01).
    So neither the stored split nor the lines add up to the bill there; the saved
    total tax does. It is split here as ``line_tax`` splits a line: half each, the
    odd paisa on CGST, or all IGST.
    """
    cgst = Decimal(str(invoice.cgst_amount or 0))
    sgst = Decimal(str(invoice.sgst_amount or 0))
    igst = Decimal(str(invoice.igst_amount or 0))
    total = Decimal(str(invoice.total_tax_amount or 0)) or (cgst + sgst + igst)
    zero = Decimal("0")
    if interstate_supply:
        return BillTax(zero, zero, total)
    if igst == 0 and cgst + sgst == total:
        return BillTax(cgst, sgst, zero)
    half = _money(total / Decimal("2"))
    return BillTax(half, total - half, zero)


def totals_lines(invoice: Invoice, interstate_supply: bool) -> list[TotalLine]:
    """Everything between the taxable value and the total due, in today's order.

    A before-GST bill discount (#1154) is read before the GST it reduced; an
    after-GST one, TCS and round off come after the tax.
    """
    lines: list[TotalLine] = []
    taxable = Decimal(str(invoice.taxable_amount or 0))
    # A bill of supply has no tax lines; its taxable value is the value of supply.
    no_tax = is_bill_of_supply(invoice)
    value_label = "Value of supply" if no_tax else "Taxable value"
    if shows_discount_before_tax(invoice):
        discount = bill_discount_total(invoice)
        lines.append(TotalLine("Subtotal", float(_money(taxable + discount))))
        lines.append(TotalLine(bill_discount_label(invoice), -float(discount)))
        lines.append(TotalLine(value_label, float(taxable), bold=True))
    else:
        lines.append(TotalLine(value_label, float(taxable)))
    if no_tax:
        lines.extend(after_tax_lines(invoice))
        return lines
    tax = bill_tax(invoice, interstate_supply)
    if interstate_supply:
        lines.append(TotalLine("IGST", float(tax.igst)))
    else:
        lines.append(TotalLine("CGST", float(tax.cgst)))
        lines.append(TotalLine("SGST", float(tax.sgst)))
    lines.extend(after_tax_lines(invoice))
    return lines


def after_tax_lines(invoice: Invoice) -> list[TotalLine]:
    """After-GST bill discount, TCS and round off: the lines below the tax."""
    lines: list[TotalLine] = []
    raw = float(invoice.discount_value or 0)
    if invoice.discount_type and raw > 0 and not takes_discount_before_tax(invoice):
        label = f"Discount ({_fmt_rate(raw)}%)" if invoice.discount_type == "percentage" else "Discount"
        lines.append(TotalLine(label, -float(invoice_discount_amount(invoice))))
    tcs = float(getattr(invoice, "tcs_amount", 0) or 0)
    if tcs:
        label = tcs_label(getattr(invoice, "tcs_rate", None), getattr(invoice, "tcs_section_ref", None))
        lines.append(TotalLine(label, tcs))
    round_off = float(invoice.round_off_amount or 0)
    if invoice.apply_round_off and round_off != 0:
        lines.append(TotalLine("Round off", round_off))
    return lines


def amount_in_words(value: Decimal | float, currency: str | None) -> str:
    """Today's words and today's order (``… Rupees Only``), as on A5, thermal and the share page."""
    return _amount_in_words_indian(float(value), currency)


# ---------------------------------------------------------------------------
# Page footer
# ---------------------------------------------------------------------------

# Characters that must not appear raw in a CSS string inside <style>: they could
# end the string or the style element.
_CSS_UNSAFE = set('\\"\'<>&')


def css_string(text: str) -> str:
    """``text`` as a double-quoted CSS string, safe inside a ``<style>`` element.

    Quotes, backslashes, ``<``, ``>``, ``&`` and control characters become CSS hex
    escapes; everything else (``INV/25-26/014``, Hindi) stays as typed.
    """
    out = []
    for ch in text:
        if ch in _CSS_UNSAFE or ord(ch) < 0x20 or ord(ch) == 0x7F:
            out.append(f"\\{ord(ch):x} ")
        else:
            out.append(ch)
    return '"' + "".join(out) + '"'


PAGE_FOOTER_FONT = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans', 'Noto Sans Devanagari', sans-serif"


def page_footer_css(invoice_number: str, colour: str, font: str = PAGE_FOOTER_FONT) -> str:
    """``<invoice no.> · Page n of N`` in the bottom-right page margin (Naina, #1358).

    A bill whose footer moves to page 2 still says which bill that page belongs
    to. WeasyPrint counts ``pages`` per document, so each copy of a multi-copy
    print is rendered as its own document (see ``_build_multi_copy_invoice_html``).
    The template's bottom page margin must leave room for it: 10mm.
    """
    label = css_string(f"{invoice_number} · Page ")
    return (
        "@page { @bottom-right { "
        f'content: {label} counter(page) " of " counter(pages); '
        f"font-family: {font}; font-size: 7.5pt; color: {colour}; "
        # Just under the content, not in the middle of the margin: the bottom 4-5mm
        # of a sheet is out of reach of many printers.
        "vertical-align: top; padding-top: 2mm; "
        "} }"
    )


# ---------------------------------------------------------------------------
# Highlight styles and the bill's font (#1307 PR 2)
# ---------------------------------------------------------------------------

# "Classic (Noto Serif)" in Settings. Noto Serif prints ₹; Hindi falls back to
# Noto Serif Devanagari, then Noto Sans Devanagari. All three ship with
# fonts-noto-core in the backend image. Georgia is for a dev machine without Noto.
SERIF_FONT = "'Noto Serif', 'Noto Serif Devanagari', 'Noto Sans Devanagari', Georgia, serif"


def bill_font(styles: TextStyles) -> str | None:
    """The font stack for the whole bill, or None for the design's own sans-serif."""
    return SERIF_FONT if styles.font == "serif" else None


@dataclass(frozen=True)
class TextStyleTargets:
    """Where a design prints each part, and the colours its presets map to."""

    item_name: str
    description: str
    serials: str
    ink: str  # "Black": the design's own text colour
    design_colour: str  # "Design colour": Modern's accent; Classic has none, so black
    same_size: str  # the description at the item name's size


def text_colour_hex(colour: str, targets: TextStyleTargets) -> str:
    if colour == "black":
        return targets.ink
    if colour == "design":
        return targets.design_colour
    return TEXT_COLOURS[colour]


def text_styles_css(styles: TextStyles, targets: TextStyleTargets) -> list[str]:
    """CSS rules for the styles the owner chose, to go after the design's own CSS.

    Only chosen values make a rule, so with nothing chosen this is empty and the
    bill is exactly the design's own. The whole part is styled, so on the serials
    line the ``IMEI/SN:`` prefix goes with the numbers (as in Naina's mockups).
    Colours come only from the preset map, never from the request.
    """
    rules: list[str] = []
    font = bill_font(styles)
    if font:
        rules.append(f"body {{ font-family: {font}; }}")
    for part in TEXT_PARTS:
        style: PartStyle = getattr(styles, part)
        decl: list[str] = []
        if style.bold is not None:
            decl.append(f"font-weight: {700 if style.bold else 400};")
        if style.italic is not None:
            decl.append(f"font-style: {'italic' if style.italic else 'normal'};")
        if style.underline is not None:
            decl.append(f"text-decoration: {'underline' if style.underline else 'none'};")
        if style.colour is not None:
            decl.append(f"color: {text_colour_hex(style.colour, targets)};")
        if style.size == "same":
            decl.append(targets.same_size)
        if decl:
            rules.append(f"{getattr(targets, part)} {{ {' '.join(decl)} }}")
    return rules


# ---------------------------------------------------------------------------
# Small blocks
# ---------------------------------------------------------------------------

def logo_img(invoice: Invoice, css_class: str) -> str:
    if not (invoice.company_logo_data and invoice.company_logo_mime_type):
        return ""
    return (
        f'<img class="{css_class}" src="data:{_e(invoice.company_logo_mime_type)};base64,'
        f'{_e(invoice.company_logo_data)}" alt="Company logo" />'
    )


def multiline_html(text: str | None) -> str:
    lines = [line for line in (text or "").split("\n")]
    return "<br>".join(_e(line) for line in lines)


def terms_lines(invoice: Invoice) -> list[str]:
    """The terms as the bill prints them: one number per term, like the Standard layout."""
    return printed_terms_lines(invoice.company_terms_text)


def source_challan_text(invoice: Invoice) -> str:
    """``DC-2026-031 dt 01 Dec 2026``, when the bill was made from a challan (#840)."""
    challan = getattr(invoice, "source_challan", None)
    if challan is None:
        return ""
    when = f" dt {challan.challan_date:%d %b %Y}" if getattr(challan, "challan_date", None) else ""
    return f"{challan.challan_number}{when}"


def invoice_date_text(invoice: Invoice) -> str:
    when = invoice.invoice_date or invoice.created_at
    return when.strftime("%d %b %Y") if when else "N/A"
