"""The Modern A4 sales invoice (#1307): a colour band with the logo, a strip of
invoice facts, party cards, the item table with CGST / SGST (or IGST) rate and
amount on the item-name line, an HSN/SAC-wise tax summary, a Totals card and a
signature space. Layout and values from Naina's v2/v3 mockups on #1307.

WeasyPrint notes: no ``color-mix()`` and no CSS variables (the accent colours are
written in), no ``:has()``, and no fixed-height page with ``margin-top: auto``:
the signature follows in normal flow.
"""

from __future__ import annotations

from src.core.currency import resolve_currency_code
from src.models.company_account import CompanyAccount
from src.models.invoice import Invoice
from src.models.product import Product

from src.services.composition import BILL_OF_SUPPLY_TITLE

from .builders import (
    composition_declaration_html,
    is_bill_of_supply,
    _build_pdf_payment_details_html,
    terms_flow_after_signature,
    _e,
    _pdf_display_quantity,
    _pdf_display_unit,
    _pdf_unit_price,
    invoice_cancellation_html,
)
from .design_parts import (
    TextStyleTargets,
    amount_in_words,
    bill_font,
    build_hsn_summary,
    buyer_state_code,
    invoice_date_text,
    item_sub_lines_html,
    line_tax,
    logo_img,
    money,
    multiline_html,
    page_footer_css,
    rate,
    rule48_copy_label,
    seller_state_code,
    serials_by_line,
    source_challan_text,
    state_name,
    terms_lines,
    text_styles_css,
    totals_lines,
)
from .invoice_design import InvoiceDesign
from .purchase_template import _extract_pan_from_gstin
from src.services.pdf_paper import page_css

# Column widths (%), from Naina's v2 build notes. Each list sums to 100.
# #, Item, HSN/SAC, Qty, Rate, Taxable value, <tax columns>, Amount
# CGST + SGST moves 3.5% from Item to the amounts (Naina's notes say to, if an
# amount wraps): with Noto Sans a crore line (taxable 1,19,98,800.00, CGST
# 10,79,892.00, amount 1,41,58,584.00) did not fit her 8.5% / 10% columns.
MODERN_COLUMNS_INTRA = [3.5, 22, 7.5, 7.5, 9, 11, 4.5, 9.5, 4.5, 9.5, 11.5]
MODERN_COLUMNS_INTER = [4, 31, 7.5, 7.5, 9, 11, 6, 11, 13]
# A bill of supply: #, Item, HSN/SAC, Qty, Rate, Amount.
MODERN_COLUMNS_NO_TAX = [4, 46, 10, 12, 13, 15]
# HSN/SAC, Taxable value, <tax columns>, Total tax
MODERN_HSN_COLUMNS_INTRA = [12, 18, 10, 15, 10, 15, 20]
MODERN_HSN_COLUMNS_INTER = [18, 22, 16, 22, 22]


# The grey of Modern's small labels (.eyebrow); the page footer uses it too.
MUTED = "#6b7280"


def text_style_targets(accent: str) -> TextStyleTargets:
    """Where Modern prints the parts the owner can highlight (#1307 PR 2)."""
    return TextStyleTargets(
        item_name=".items td.item > b",
        description=".items .sub.desc",
        serials=".items .sub.serials",
        ink="#1f2937",
        design_colour=accent,
        # The item name's size and line height (.items td).
        same_size="font-size: 9px; line-height: 13px;",
    )


def _colgroup(widths: list[float]) -> str:
    return "<colgroup>" + "".join(f'<col style="width: {w}%;" />' for w in widths) + "</colgroup>"


def _css(accent: str, tint: str, rule: str) -> str:
    return f"""
  {page_css("a4", a4_margin="12mm 15mm 10mm")}
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{
    font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans', 'Noto Sans Devanagari', sans-serif;
    font-size: 10px; color: #1f2937; line-height: 1.5;
  }}
  .eyebrow {{ font-size: 8px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: {MUTED}; margin-bottom: 2px; }}
  .band {{ background: {accent}; color: #ffffff; border-radius: 8px; padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; }}
  .brand {{ display: flex; align-items: center; flex: 1 1 auto; min-width: 0; }}
  .brand .who {{ flex: 1 1 auto; min-width: 0; }}
  .brand .logo {{ margin-right: 14px; }}
  .brand h1 {{ font-size: 19px; font-weight: 700; line-height: 1.2; }}
  .brand p {{ font-size: 9px; }}
  .doc {{ text-align: right; flex: none; margin-left: 16px; }}
  .doc .t {{ font-size: 16px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }}
  .doc .decl {{ font-size: 8px; font-weight: 600; margin: 1px 0 2px; max-width: 230px; }}
  .band--centre .doc .decl {{ display: block; max-width: none; }}
  .doc .n {{ font-size: 11px; font-weight: 600; margin-top: 2px; }}
  .doc .copy {{ display: inline-block; margin-top: 5px; font-size: 7.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; border: 1px solid #ffffff; border-radius: 3px; padding: 1px 7px; }}
  .logo {{ height: 52px; min-width: 52px; max-width: 140px; padding: 5px 7px; border-radius: 8px; background: #ffffff; display: flex; align-items: center; justify-content: center; flex: none; }}
  .logo img {{ max-height: 42px; max-width: 126px; object-fit: contain; display: block; }}
  .band--centre {{ display: block; text-align: center; padding: 14px 20px 10px; }}
  .band--centre .brand {{ display: block; }}
  .band--centre .brand .logo {{ display: inline-flex; margin: 0 0 7px 0; }}
  .band--centre .doc {{ margin: 9px 0 0 0; text-align: center; border-top: 1px solid rgba(255, 255, 255, 0.4); padding-top: 8px; }}
  .band--centre .doc .t, .band--centre .doc .n, .band--centre .doc .copy {{ display: inline-block; vertical-align: middle; margin: 0 6px; }}
  .strip {{ display: flex; padding: 11px 4px; border-bottom: 1px solid #e5e7eb; margin-bottom: 12px; }}
  .strip > div {{ flex: 1 1 0; min-width: 0; padding-right: 10px; }}
  .strip .v {{ font-size: 11px; font-weight: 700; }}
  .parties {{ display: flex; margin-bottom: 14px; }}
  .parties .card {{ flex: 1 1 0; min-width: 0; margin-left: 10px; }}
  .parties .card:first-child {{ margin-left: 0; }}
  .parties .card--buyer {{ flex-grow: 1.1; }}
  .card {{ background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px 12px; }}
  .card h4 {{ font-size: 11.5px; font-weight: 600; margin-bottom: 2px; }}
  .card p {{ font-size: 9px; color: #4b5563; margin-bottom: 1px; overflow-wrap: anywhere; }}
  .refnotes {{ border: 1px dashed #d1d5db; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; background: #f9fafb; }}
  .refnotes .val {{ font-size: 9px; color: #374151; overflow-wrap: anywhere; }}
  table.items, table.hsn {{ width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9px; }}
  table.items {{ margin-bottom: 12px; }}
  .items th, .hsn th {{ background: {tint}; color: {accent}; font-size: 7.5px; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 700; padding: 3px 3px; text-align: left; vertical-align: bottom; line-height: 1.2; }}
  .items thead tr.h2 th, .hsn thead tr.h2 th, .items th.rs, .hsn th.rs {{ border-bottom: 2px solid {accent}; padding-bottom: 5px; }}
  .items thead tr.h1 th, .hsn thead tr.h1 th {{ padding-top: 6px; }}
  .items th.grp, .hsn th.grp {{ border-bottom: 1px solid {rule}; padding-bottom: 2px; }}
  .items th.sub2, .hsn th.sub2 {{ font-size: 7px; letter-spacing: 0.03em; }}
  .items td, .hsn td {{ padding: 5px 3px; vertical-align: top; line-height: 13px; }}
  .items tbody tr {{ break-inside: avoid; page-break-inside: avoid; }}
  .items tbody tr.even td, .hsn tbody tr.even td {{ background: #f6f7f9; }}
  .items tbody tr:last-child td {{ border-bottom: 1px solid #e5e7eb; }}
  .r {{ text-align: right; }} .c {{ text-align: center; }}
  .items th.r, .hsn th.r {{ text-align: right; }} .hsn th.c {{ text-align: center; }}
  .items td.r, .hsn td.r, .items td.num {{ white-space: nowrap; }}
  .items td.item {{ overflow-wrap: anywhere; }}
  .items .item b {{ display: block; font-weight: 700; }}
  .items .sub {{ display: block; font-size: 7.5px; color: #4b5563; font-weight: 400; line-height: 11px; margin-top: 1px; }}
  .items .serials {{ color: #374151; }}
  .sn {{ white-space: nowrap; }}
  .items td.amt {{ font-weight: 700; }}
  .hsnwrap {{ margin-bottom: 14px; break-inside: avoid; page-break-inside: avoid; }}
  .hsnwrap .eyebrow {{ margin-bottom: 4px; }}
  .hsn tr.tot td {{ font-weight: 700; background: #ffffff; border-top: 1px solid #e5e7eb; border-bottom: 1px solid #e5e7eb; }}
  .hsnwords {{ font-size: 8.5px; color: #374151; margin-top: 4px; }}
  .footer {{ display: flex; align-items: flex-start; break-inside: avoid; page-break-inside: avoid; }}
  .footer .left {{ flex: 1 1 auto; min-width: 0; margin-right: 22px; }}
  .footer .right {{ flex: 0 0 250px; margin-left: auto; }}
  .invoice-sheet__pay-panel {{ display: flex; align-items: stretch; border: 1px solid #e5e7eb; border-radius: 8px; background: #f9fafb; }}
  .invoice-sheet__pay-panel--qr-only {{ max-width: 150px; }}
  .invoice-sheet__pay-accounts {{ flex: 1 1 auto; min-width: 0; padding: 10px 12px; }}
  .invoice-sheet__bank-account + .invoice-sheet__bank-account {{ margin-top: 7px; padding-top: 7px; border-top: 1px dashed #d1d5db; }}
  .invoice-sheet__bank-rows {{ width: 100%; border-collapse: collapse; }}
  .invoice-sheet__bank-rows th {{ width: 62px; padding: 1.5px 6px 1.5px 0; text-align: left; vertical-align: top; font-size: 8px; font-weight: 500; color: #6b7280; }}
  .invoice-sheet__bank-rows td {{ padding: 1.5px 0; font-size: 9px; color: #1f2937; overflow-wrap: anywhere; }}
  .invoice-sheet__bank-key {{ font-weight: 700; letter-spacing: 0.03em; }}
  .pay-qr {{ flex: 0 0 148px; padding: 8px 10px 9px; text-align: center; background: #ffffff; border-left: 1px solid #e5e7eb; border-radius: 0 8px 8px 0; }}
  .invoice-sheet__pay-panel--qr-only .pay-qr {{ border-left: 0; border-radius: 8px; }}
  .pay-qr__title {{ font-size: 10px; font-weight: 700; color: #1f2937; margin-bottom: 4px; }}
  .pay-qr__img {{ width: 124px; height: 124px; display: block; margin: 0 auto 4px; image-rendering: pixelated; }}
  .pay-qr__hint {{ font-size: 8px; color: #6b7280; line-height: 1.35; }}
  .terms {{ margin-top: 12px; border-top: 1px solid #e5e7eb; padding-top: 8px; }}
  .terms .i {{ font-size: 9px; color: #4b5563; line-height: 1.6; overflow-wrap: anywhere; }}
  /* The heading must not be the last thing on a page, with all the terms it
     introduces on the next one (#1418). */
  .terms--flow .eyebrow {{ break-after: avoid; page-break-after: avoid; }}
  .totals {{ background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 11px 14px; }}
  .totals .row {{ display: flex; justify-content: space-between; font-size: 9.5px; color: #4b5563; padding: 1.5px 0; }}
  .totals .row b {{ color: #1f2937; font-weight: 600; white-space: nowrap; margin-left: 8px; }}
  .totals .row.strong span {{ font-weight: 700; color: #1f2937; }}
  .totals .grand {{ border-top: 2px solid {accent}; margin-top: 7px; padding-top: 7px; display: flex; justify-content: space-between; align-items: baseline; }}
  .totals .grand .l {{ font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; }}
  .totals .grand .v {{ font-size: 21px; font-weight: 800; color: {accent}; white-space: nowrap; }}
  .totals .words {{ font-size: 8.5px; font-style: italic; color: #374151; margin-top: 4px; text-align: right; }}
  /* In the right-hand column under the Totals card: the left column (payment and
     terms) is usually the taller one, so the signature costs no extra height. */
  .sign {{ margin: 14px 0 0 auto; width: 230px; text-align: right; }}
  .sign .for {{ font-size: 9.5px; overflow-wrap: anywhere; }}
  .sign .space {{ height: 40px; }}
  .sign .line {{ border-top: 1px solid #374151; padding-top: 3px; font-size: 9px; color: #374151; text-align: center; }}
"""


def build_modern_invoice_html(
    invoice: Invoice,
    products: list[Product],
    bank_accounts: list[CompanyAccount],
    *,
    design: InvoiceDesign,
    copy_number: int = 1,
    show_sku: bool = True,
    serials: dict[int, list[str]] | None = None,
    pay_qr_html: str = "",
    interstate_supply: bool,
) -> str:
    accent, tint, rule = design.colours
    currency = resolve_currency_code(invoice.company_currency_code)
    cancelled = getattr(invoice, "status", None) == "cancelled"
    tax_inclusive = bool(invoice.tax_inclusive)
    product_map = {p.id: p for p in products}
    items = list(invoice.items or [])
    line_serials = serials_by_line(items, serials)
    inv_number = invoice.invoice_number or f"#{invoice.id}"
    no_tax = is_bill_of_supply(invoice)
    title = BILL_OF_SUPPLY_TITLE if no_tax else "Tax Invoice" if invoice.ledger_gst else "Sales Invoice"
    copy_label = rule48_copy_label(copy_number)
    company_name = _e(invoice.company_name) or "Company not set"

    # --- band ------------------------------------------------------------
    logo = logo_img(invoice, "logo-img")
    logo_html = f'<div class="logo">{logo.replace("logo-img", "")}</div>' if logo else ""
    id_parts = []
    if invoice.company_gst:
        id_parts.append(f"GSTIN {_e(invoice.company_gst)}")
        pan = _extract_pan_from_gstin(invoice.company_gst)
        if pan:
            id_parts.append(f"PAN {_e(pan)}")
    address = (invoice.company_address or "").strip()
    band_class = "band band--centre" if design.logo_position == "centre" else "band"
    band = f"""
  <div class="{band_class}">
    <div class="brand">{logo_html}<div class="who">
      <h1>{company_name}</h1>
      {f"<p>{_e(address)}</p>" if address else ""}
      {f"<p>{' &middot; '.join(id_parts)}</p>" if id_parts else ""}
    </div></div>
    <div class="doc"><div class="t">{title}</div>{composition_declaration_html("decl") if no_tax else ""}<div class="n">{_e(inv_number)}</div><span class="copy">{_e(copy_label)}</span></div>
  </div>"""

    # --- strip -----------------------------------------------------------
    pos = getattr(invoice, "place_of_supply", None) or buyer_state_code(invoice)
    strip_cells = [("Invoice no.", _e(inv_number)), ("Date", invoice_date_text(invoice))]
    if invoice.due_date:
        strip_cells.append(("Due date", f"{invoice.due_date:%d %b %Y}"))
    if pos:
        strip_cells.append(("Place of supply", f"{_e(state_name(pos))} ({_e(pos)})"))
    # Fixed until the invoice has a reverse-charge field (Naina, #1307 v3).
    if not no_tax:
        strip_cells.append(("Reverse charge", "No"))
    challan = source_challan_text(invoice)
    if challan:
        strip_cells.append(("Delivery challan", _e(challan)))
    if currency != "INR":
        strip_cells.append(("Currency", _e(currency)))
    strip = '<div class="strip">' + "".join(
        f'<div><p class="eyebrow">{k}</p><div class="v">{v}</div></div>' for k, v in strip_cells
    ) + "</div>"

    # --- parties ---------------------------------------------------------
    seller_lines = []
    if invoice.company_phone:
        seller_lines.append(f"Phone: {_e(invoice.company_phone)}")
    if invoice.company_email:
        seller_lines.append(_e(invoice.company_email))
    if invoice.company_website:
        seller_lines.append(_e(invoice.company_website))
    if invoice.company_additional_info:
        seller_lines.append(multiline_html(invoice.company_additional_info))
    seller_state = seller_state_code(invoice)
    if seller_state:
        seller_lines.append(f"State: {_e(state_name(seller_state))} ({seller_state})")
    buyer_lines = []
    if (invoice.ledger_address or "").strip():
        buyer_lines.append(_e(invoice.ledger_address.strip()))
    if invoice.ledger_gst:
        buyer_lines.append(f"GSTIN: {_e(invoice.ledger_gst)}")
    if invoice.ledger_phone:
        buyer_lines.append(f"Phone: {_e(invoice.ledger_phone)}")
    buyer_state = buyer_state_code(invoice)
    if buyer_state:
        buyer_lines.append(f"State: {_e(state_name(buyer_state))} ({buyer_state})")
    ship_card = ""
    if invoice.shipping_address:
        ship_name = f"<h4>{_e(invoice.shipping_address_label)}</h4>" if invoice.shipping_address_label else ""
        ship_card = f"""
    <div class="card"><p class="eyebrow">Ship to</p>{ship_name}<p>{_e(invoice.shipping_address)}</p></div>"""
    parties = f"""
  <div class="parties">
    <div class="card"><p class="eyebrow">Billed by</p><h4>{company_name}</h4>{"".join(f"<p>{x}</p>" for x in seller_lines)}</div>
    <div class="card card--buyer"><p class="eyebrow">Bill to</p><h4>{_e(invoice.ledger_name) or "Unknown ledger"}</h4>{"".join(f"<p>{x}</p>" for x in buyer_lines)}</div>{ship_card}
  </div>"""

    reference_notes = ""
    if invoice.reference_notes:
        reference_notes = f"""
  <div class="refnotes"><p class="eyebrow">Reference notes</p><p class="val">{_e(invoice.reference_notes)}</p></div>"""

    # --- items -----------------------------------------------------------
    rows = []
    for idx, (item, item_serials) in enumerate(zip(items, line_serials), start=1):
        prod = product_map.get(item.product_id)
        name = _e(prod.name) if prod else f"Product #{item.product_id}"
        hsn = _e(item.hsn_sac or (prod.hsn_sac if prod else None) or "N/A")
        unit = _e(_pdf_display_unit(getattr(prod, "unit", None) if prod else None))
        qty = _pdf_display_quantity(item.quantity, getattr(prod, "allow_decimal", None) if prod else None)
        split = line_tax(item, interstate_supply)
        if interstate_supply:
            tax_cells = f'<td class="r">{rate(split.igst_rate)}</td><td class="r">{money(split.igst, currency, symbol=False)}</td>'
        else:
            tax_cells = (
                f'<td class="r">{rate(split.half_rate)}</td><td class="r">{money(split.cgst, currency, symbol=False)}</td>'
                f'<td class="r">{rate(split.half_rate)}</td><td class="r">{money(split.sgst, currency, symbol=False)}</td>'
            )
        sub = item_sub_lines_html(item, prod, item_serials, currency, tax_inclusive=tax_inclusive, show_sku=show_sku)
        row_class = "li even" if idx % 2 == 0 else "li"
        if no_tax:
            rows.append(
                f'<tr class="{row_class}"><td class="num">{idx}</td><td class="item"><b>{name}</b>{sub}</td><td class="num">{hsn}</td>'
                f'<td class="r">{qty} {unit}</td>'
                f'<td class="r">{money(_pdf_unit_price(item, tax_inclusive=False), currency, symbol=False)}</td>'
                f'<td class="r amt">{money(item.line_total or 0, currency, symbol=False)}</td></tr>'
            )
            continue
        rows.append(
            f'<tr class="{row_class}"><td class="num">{idx}</td><td class="item"><b>{name}</b>{sub}</td><td class="num">{hsn}</td>'
            f'<td class="r">{qty} {unit}</td>'
            f'<td class="r">{money(_pdf_unit_price(item, tax_inclusive=tax_inclusive), currency, symbol=False)}</td>'
            f'<td class="r">{money(item.taxable_amount or 0, currency, symbol=False)}</td>'
            f'{tax_cells}<td class="r amt">{money(item.line_total or 0, currency, symbol=False)}</td></tr>'
        )
    if interstate_supply:
        columns = MODERN_COLUMNS_INTER
        tax_head1 = '<th class="r grp" colspan="2">IGST</th>'
        tax_head2 = '<th class="r sub2">Rate</th><th class="r sub2">Amount</th>'
    else:
        columns = MODERN_COLUMNS_INTRA
        tax_head1 = '<th class="r grp" colspan="2">CGST</th><th class="r grp" colspan="2">SGST</th>'
        tax_head2 = '<th class="r sub2">Rate</th><th class="r sub2">Amount</th>' * 2
    rate_head = "Rate (incl. tax)" if tax_inclusive else "Rate"
    currency_mark = "&#8377;" if currency == "INR" else _e(currency)
    if no_tax:
        # A bill of supply: no tax columns and no taxable-value column, the amount is the value.
        items_table = f"""
  <table class="items">
    {_colgroup(MODERN_COLUMNS_NO_TAX)}
    <thead>
      <tr class="h1"><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount ({currency_mark})</th></tr>
    </thead>
    <tbody>{"".join(rows)}</tbody>
  </table>"""
    else:
        items_table = f"""
  <table class="items">
    {_colgroup(columns)}
    <thead>
      <tr class="h1"><th class="rs" rowspan="2">#</th><th class="rs" rowspan="2">Item</th><th class="rs" rowspan="2">HSN/SAC</th><th class="r rs" rowspan="2">Qty</th><th class="r rs" rowspan="2">{rate_head}</th><th class="r rs" rowspan="2">Taxable value</th>{tax_head1}<th class="r rs" rowspan="2">Amount ({currency_mark})</th></tr>
      <tr class="h2">{tax_head2}</tr>
    </thead>
    <tbody>{"".join(rows)}</tbody>
  </table>"""

    # --- HSN summary (a tax summary, so never on a bill of supply) ----------
    summary = build_hsn_summary(items, product_map, interstate_supply)
    m = lambda v: money(v, currency, symbol=False)  # noqa: E731
    hsn_rows = []
    for n, row in enumerate(summary.rows, start=1):
        if interstate_supply:
            t = f'<td class="r">{rate(row.igst_rate)}</td><td class="r">{m(row.igst)}</td>'
        else:
            t = (f'<td class="r">{rate(row.half_rate)}</td><td class="r">{m(row.cgst)}</td>'
                 f'<td class="r">{rate(row.half_rate)}</td><td class="r">{m(row.sgst)}</td>')
        cls = ' class="even"' if n % 2 == 0 else ""
        hsn_rows.append(f'<tr{cls}><td>{_e(row.hsn)}</td><td class="r">{m(row.taxable)}</td>{t}<td class="r">{m(row.tax)}</td></tr>')
    tot = summary.total
    if interstate_supply:
        hsn_head = ('<tr class="h1"><th class="rs" rowspan="2">HSN/SAC</th><th class="r rs" rowspan="2">Taxable value</th>'
                    '<th class="c grp" colspan="2">IGST</th><th class="r rs" rowspan="2">Total tax</th></tr>'
                    '<tr class="h2"><th class="r sub2">Rate</th><th class="r sub2">Amount</th></tr>')
        hsn_total = (f'<tr class="tot"><td>Total</td><td class="r">{m(tot.taxable)}</td><td></td>'
                     f'<td class="r">{m(tot.igst)}</td><td class="r">{m(tot.tax)}</td></tr>')
        hsn_columns = MODERN_HSN_COLUMNS_INTER
    else:
        hsn_head = ('<tr class="h1"><th class="rs" rowspan="2">HSN/SAC</th><th class="r rs" rowspan="2">Taxable value</th>'
                    '<th class="c grp" colspan="2">CGST</th><th class="c grp" colspan="2">SGST</th>'
                    '<th class="r rs" rowspan="2">Total tax</th></tr>'
                    '<tr class="h2">' + '<th class="r sub2">Rate</th><th class="r sub2">Amount</th>' * 2 + '</tr>')
        hsn_total = (f'<tr class="tot"><td>Total</td><td class="r">{m(tot.taxable)}</td><td></td><td class="r">{m(tot.cgst)}</td>'
                     f'<td></td><td class="r">{m(tot.sgst)}</td><td class="r">{m(tot.tax)}</td></tr>')
        hsn_columns = MODERN_HSN_COLUMNS_INTRA
    hsn_section = "" if no_tax else f"""
  <div class="hsnwrap">
    <p class="eyebrow">HSN/SAC-wise tax summary</p>
    <table class="hsn">{_colgroup(hsn_columns)}<thead>{hsn_head}</thead><tbody>{"".join(hsn_rows)}{hsn_total}</tbody></table>
    <p class="hsnwords">Tax amount (in words): <b>{_e(amount_in_words(tot.tax, currency))}</b></p>
  </div>"""

    # --- footer ----------------------------------------------------------
    payment = _build_pdf_payment_details_html(bank_accounts, "" if cancelled else pay_qr_html)
    payment_html = (
        f'<p class="eyebrow" style="margin-bottom: 5px;">Payment details</p>{payment}' if payment else ""
    )
    terms = terms_lines(invoice)
    # Very long terms flow after the footer instead of growing its left column,
    # so payment details, totals and signature stay on page 1 (#1418).
    terms_flow_html = ""
    if terms_flow_after_signature(terms):
        terms_flow_html = (
            '<div class="terms terms--flow"><p class="eyebrow">Terms &amp; Conditions</p>'
            + "".join(f'<div class="i">{_e(line)}</div>' for line in terms)
            + "</div>"
        )
    terms_html = (
        '<div class="terms"><p class="eyebrow">Terms &amp; Conditions</p>'
        + "".join(f'<div class="i">{_e(line)}</div>' for line in terms)
        + "</div>"
        if terms and not terms_flow_html
        else ""
    )
    if not payment_html and terms_html:
        terms_html = terms_html.replace('class="terms"', 'class="terms" style="margin-top: 0; border-top: 0; padding-top: 0;"', 1)
    total_rows = "".join(
        f'<div class="row{" strong" if line.bold else ""}"><span>{_e(line.label)}</span><b>{_e(money(line.amount, currency))}</b></div>'
        for line in totals_lines(invoice, interstate_supply)
    )
    grand_label = "Cancelled invoice total" if cancelled else "Total due"
    footer = f"""
  <div class="footer">
    <div class="left">{payment_html}{terms_html}</div>
    <div class="right"><div class="totals">
      <p class="eyebrow">Totals</p>
      {total_rows}
      <div class="grand"><span class="l">{grand_label}</span><span class="v">{_e(money(invoice.total_amount or 0, currency))}</span></div>
      <p class="words">{_e(amount_in_words(invoice.total_amount or 0, currency))}</p>
    </div>
    <div class="sign"><p class="for">for <b>{company_name}</b></p><div class="space"></div><div class="line">Authorised Signatory</div></div>
    </div>
  </div>"""

    logo_class = "invoice-sheet--logo-centre" if design.logo_position == "centre" else "invoice-sheet--logo-left"
    # Highlight styles and font (#1307 PR 2): nothing chosen adds nothing.
    text_css = "".join(f"\n  {r}" for r in text_styles_css(design.text_styles, text_style_targets(accent)))
    font = bill_font(design.text_styles)
    footer_font = (font,) if font else ()
    return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>{_css(accent, tint, rule)}
  {page_footer_css(inv_number, MUTED, *footer_font)}{text_css}
</style>
</head>
<body>
<div class="invoice-sheet invoice-sheet--modern {logo_class}">
  {band}
  {invoice_cancellation_html(invoice)}
  {strip}
  {parties}
  {reference_notes}
  {items_table}
  {hsn_section}
  {footer}
  {terms_flow_html}
</div>
</body>
</html>"""

