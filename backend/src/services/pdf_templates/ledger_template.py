"""Ledger-related PDF HTML template generation."""

from datetime import date, datetime
from html import escape

from src.core.currency import format_balance_dr_cr
from src.models.buyer import Buyer as Ledger
from src.models.company import CompanyProfile
from src.schemas.ledger import DayBookEntry, LedgerStatementEntry

# Re-exported from builders.py (the shared home for currency formatting, see
# issue #819) so existing imports of `_fmt_inr` from this module keep working.
from .builders import _fmt_currency, _fmt_inr
from src.services.pdf_paper import ReportPaper, page_css

__all__ = ["_fmt_inr"]


# A5 overrides, appended after the template's own styles so they win. They are only
# emitted for A5; A4 output is unchanged.
_A5_REPORT_CSS = """
  body { font-size: 9px; }
  .sheet__header { padding-bottom: 8px; margin-bottom: 8px; gap: 8px; }
  .sheet__header h3 { font-size: 13px; }
  .sheet__meta h2 { font-size: 11px; }
  .ledger-info { padding: 6px 8px; margin-bottom: 8px; }
  .summary { gap: 6px; margin-bottom: 8px; }
  .summary-item { padding: 5px 6px; }
  .summary-item .value { font-size: 11px; white-space: nowrap; }
  .summary-item.highlight .value { font-size: 11px; }
  table { margin-bottom: 8px; }
  thead th, tbody td { padding: 3px 2px; }
  tbody td:first-child { white-space: nowrap; }
  .footer .total-value { font-size: 14px; }
  .pay-qr { margin-top: 6px; }
  .pay-qr__img { width: 98px; height: 98px; }
"""

_A5_DAY_BOOK_CSS = """
  thead th, tbody td { padding-left: 3px; padding-right: 3px; font-size: 7.5px; }
"""


def _a5_style(paper: ReportPaper, *extra: str) -> str:
    if paper != "a5":
        return ""
    return "<style>" + _A5_REPORT_CSS + "".join(extra) + "</style>"


def _e(text: str | None) -> str:
    return escape(text or "")


def _build_day_book_html(
    company: CompanyProfile | None,
    from_date: date,
    to_date: date,
    entries: list[DayBookEntry],
    total_debit: float,
    total_credit: float,
    currency: str = "INR",
    paper: ReportPaper = "a4",
) -> str:
    entry_rows = ""
    for entry in entries:
        entry_date = entry.date.strftime("%d %b %Y") if entry.date else "N/A"
        dr = _fmt_inr(entry.debit, currency) if entry.debit > 0 else ""
        cr = _fmt_inr(entry.credit, currency) if entry.credit > 0 else ""
        reference = _e(entry.reference_number) if entry.reference_number else f"{_e(entry.voucher_type)} #{entry.entry_id}"
        entry_rows += f"""
        <tr>
          <td>{_e(entry_date)}</td>
          <td>{_e(entry.voucher_type)}</td>
          <td>{reference}</td>
          <td>{_e(entry.ledger_name)}</td>
          <td>{_e(entry.particulars)}</td>
          <td class=\"right\">{dr}</td>
          <td class=\"right\">{cr}</td>
        </tr>"""

    company_name = _e(company.name) if company else "Company"
    company_address = _e(company.address) if company else ""
    company_gst = f"GSTIN: {_e(company.gst)}" if company and company.gst else ""
    company_phone = f"Phone: {_e(company.phone_number)}" if company and company.phone_number else ""
    company_details = " &middot; ".join(p for p in [company_gst, company_phone] if p)

    closing_balance = total_debit - total_credit

    html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset=\"utf-8\">
<style>
  {page_css(paper)}
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{
    font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans', 'Noto Sans Devanagari', sans-serif;
    font-size: 10px;
    color: #1f2937;
    line-height: 1.45;
  }}
  .eyebrow {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .sheet {{ width: 100%; }}
  .sheet__header {{
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding-bottom: 14px;
    border-bottom: 2px solid #e5e7eb;
    margin-bottom: 14px;
  }}
  .sheet__company {{
    display: block;
  }}
  .sheet__header h3 {{
    font-size: 15px;
    font-weight: 700;
    margin-bottom: 3px;
  }}
  .sheet__header p {{
    font-size: 9px;
    color: #6b7280;
    margin-bottom: 1px;
  }}
  .sheet__meta {{ text-align: right; }}
  .sheet__meta h2 {{
    font-size: 14px;
    font-weight: 700;
    margin-bottom: 2px;
  }}
  .badge {{
    display: inline-block;
    padding: 3px 10px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 600;
    color: #1a56db;
    background: #eff6ff;
    margin-bottom: 6px;
  }}
  .summary {{
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
  }}
  .summary-item {{
    flex: 1;
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    padding: 10px 12px;
    text-align: center;
  }}
  .summary-item .label {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .summary-item .value {{
    font-size: 13px;
    font-weight: 700;
    color: #1f2937;
  }}
  .summary-item.highlight .value {{
    color: #1a56db;
    font-size: 15px;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 9px;
  }}
  thead th {{
    background: #f3f4f6;
    color: #374151;
    font-weight: 600;
    font-size: 8px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 7px 8px;
    border-bottom: 2px solid #d1d5db;
    text-align: left;
  }}
  thead th.right {{ text-align: right; }}
  tbody td {{
    padding: 6px 8px;
    border-bottom: 1px solid #e5e7eb;
    vertical-align: top;
  }}
  tbody td.right {{ text-align: right; }}
  tbody tr:last-child td {{ border-bottom: 2px solid #d1d5db; }}
  .footer {{
    margin-top: 8px;
    text-align: right;
  }}
  .footer .total-label {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .footer .total-value {{
    font-size: 18px;
    font-weight: 700;
    color: #1a56db;
  }}
  .muted {{ font-size: 8px; color: #9ca3af; }}
</style>
{_a5_style(paper, _A5_DAY_BOOK_CSS)}
</head>
<body>
<div class=\"sheet\">
  <header class=\"sheet__header\">
    <div class=\"sheet__company\">
      <div>
        <p class=\"eyebrow\">Issued by</p>
        <h3>{company_name}</h3>
        <p>{company_address}</p>
        <p>{company_details}</p>
      </div>
    </div>
    <div class=\"sheet__meta\">
      <span class=\"badge\">Day Book</span>
      <h2>{from_date.strftime('%d %b %Y')} &ndash; {to_date.strftime('%d %b %Y')}</h2>
      <p>{len(entries)} voucher entries</p>
    </div>
  </header>

  <section class=\"summary\">
    <div class=\"summary-item\">
      <p class=\"label\">Total Debit</p>
      <p class=\"value\">{_fmt_inr(total_debit, currency)}</p>
    </div>
    <div class=\"summary-item\">
      <p class=\"label\">Total Credit</p>
      <p class=\"value\">{_fmt_inr(total_credit, currency)}</p>
    </div>
    <div class=\"summary-item highlight\">
      <p class=\"label\">Net Movement</p>
      <p class=\"value\">{_fmt_inr(closing_balance, currency)}</p>
    </div>
  </section>

  <section>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Voucher</th>
          <th>Reference</th>
          <th>Ledger</th>
          <th>Particulars</th>
          <th class=\"right\">Debit</th>
          <th class=\"right\">Credit</th>
        </tr>
      </thead>
      <tbody>
        {entry_rows if entry_rows else '<tr><td colspan="7" style="text-align:center;color:#9ca3af;">No entries in this period</td></tr>'}
      </tbody>
    </table>
  </section>

  <section class=\"footer\">
    <p class=\"total-label\">Net Movement</p>
    <p class=\"total-value\">{_fmt_inr(closing_balance, currency)}</p>
    <p class=\"muted\">Generated on {datetime.utcnow().strftime('%d %b %Y %H:%M UTC')}</p>
  </section>
</div>
</body>
</html>"""
    return html



def _build_statement_html(
    ledger: Ledger,
    company: CompanyProfile | None,
    from_date: date,
    to_date: date,
    opening_balance: float,
    period_debit: float,
    period_credit: float,
    closing_balance: float,
    entries: list[LedgerStatementEntry],
    currency: str = "INR",
    pay_qr_html: str = "",
    paper: ReportPaper = "a4",
) -> str:
    entry_rows = ""
    if round(opening_balance, 2) != 0:
        # The balance the period starts from, so the first row's running
        # balance can be checked against it. No amount: nothing moved yet.
        entry_rows += f"""
        <tr>
          <td>{from_date.strftime('%d %b %Y')}</td>
          <td></td>
          <td>Balance brought forward</td>
          <td class=\"right\"></td>
          <td class=\"right\"></td>
          <td class=\"right balance-cell\">{format_balance_dr_cr(opening_balance, currency)}</td>
        </tr>"""
    for entry in entries:
        entry_date = entry.date.strftime("%d %b %Y") if entry.date else "N/A"
        dr = _fmt_currency(entry.debit, currency) if entry.debit > 0 else ""
        cr = _fmt_currency(entry.credit, currency) if entry.credit > 0 else ""
        ref_number = (
            _e(entry.reference_number)
            if entry.reference_number
            else _e(entry.voucher_type)
        )
        note = f'<span class=\"entry-note\">{_e(entry.notes)}</span>' if entry.notes else ""
        ref = f' &middot; Ref: {_e(entry.payment_reference)}' if entry.payment_reference else ""
        entry_rows += f"""
        <tr>
          <td>{_e(entry_date)}</td>
          <td>{ref_number}</td>
          <td>{_e(entry.particulars)}{ref}{note}</td>
          <td class=\"right\">{dr}</td>
          <td class=\"right\">{cr}</td>
          <td class=\"right balance-cell\">{format_balance_dr_cr(entry.balance, currency)}</td>
        </tr>"""

    company_name = _e(company.name) if company else "Company"
    company_address = _e(company.address) if company else ""
    company_gst = f"GSTIN: {_e(company.gst)}" if company and company.gst else ""
    company_phone = f"Phone: {_e(company.phone_number)}" if company and company.phone_number else ""
    company_details = " &middot; ".join(p for p in [company_gst, company_phone] if p)
    company_email = f"Email: {_e(company.email)}" if company and company.email else ""
    company_website = f"Web: {_e(company.website)}" if company and company.website else ""
    company_contact = " &middot; ".join(p for p in [company_email, company_website] if p)
    ledger_gst = f"GSTIN: {_e(ledger.gst)}" if ledger.gst else ""
    ledger_phone = f"Phone: {_e(ledger.phone_number)}" if ledger.phone_number else ""
    ledger_email = _e(ledger.email) if ledger.email else ""
    ledger_details = " &middot; ".join(p for p in [ledger_gst, ledger_phone, ledger_email] if p)

    html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset=\"utf-8\">
<style>
  {page_css(paper)}
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{
    font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans', 'Noto Sans Devanagari', sans-serif;
    font-size: 10px;
    color: #1f2937;
    line-height: 1.5;
  }}
  .eyebrow {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .sheet {{ width: 100%; }}
  .sheet__header {{
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding-bottom: 16px;
    border-bottom: 2px solid #e5e7eb;
    margin-bottom: 16px;
  }}
  .sheet__header h3 {{
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 4px;
  }}
  .sheet__header p {{
    font-size: 9px;
    color: #6b7280;
    margin-bottom: 1px;
  }}
  .sheet__meta {{
    text-align: right;
  }}
  .sheet__meta h2 {{
    font-size: 14px;
    font-weight: 700;
    margin-bottom: 2px;
  }}
  .sheet__meta p {{
    font-size: 9px;
    color: #6b7280;
  }}
  .badge {{
    display: inline-block;
    padding: 3px 10px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 600;
    color: #1a56db;
    background: #eff6ff;
    margin-bottom: 6px;
  }}
  .ledger-info {{
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    padding: 12px 14px;
    margin-bottom: 16px;
  }}
  .ledger-info h4 {{
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 2px;
  }}
  .ledger-info p {{
    font-size: 9px;
    color: #4b5563;
    margin-bottom: 1px;
  }}
  .summary {{
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }}
  .summary-item {{
    flex: 1;
    background: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    padding: 10px 12px;
    text-align: center;
  }}
  .summary-item .label {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .summary-item .value {{
    font-size: 13px;
    font-weight: 700;
    color: #1f2937;
  }}
  .summary-item.highlight .value {{
    color: #1a56db;
    font-size: 15px;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 16px;
    font-size: 9px;
  }}
  thead th {{
    background: #f3f4f6;
    color: #374151;
    font-weight: 600;
    font-size: 8px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 7px 8px;
    border-bottom: 2px solid #d1d5db;
    text-align: left;
  }}
  thead th.right {{ text-align: right; }}
  tbody td {{
    padding: 6px 8px;
    border-bottom: 1px solid #e5e7eb;
    vertical-align: top;
  }}
  tbody td.right {{ text-align: right; }}
  tbody tr:last-child td {{
    border-bottom: 2px solid #d1d5db;
  }}
  tbody td.balance-cell {{
    font-weight: 700;
    white-space: nowrap;
  }}
  .balance-legend {{
    margin-top: -8px;
    margin-bottom: 16px;
  }}
  .entry-note {{
    display: block;
    margin-top: 2px;
    font-size: 8px;
    font-style: italic;
    color: #6b7280;
  }}
  .footer {{
    margin-top: 8px;
    text-align: right;
  }}
  .footer .total-label {{
    font-size: 8px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6b7280;
    margin-bottom: 2px;
  }}
  .footer .total-value {{
    font-size: 20px;
    font-weight: 700;
    color: #1a56db;
  }}
  .muted {{ font-size: 8px; color: #9ca3af; }}
  .pay-qr {{
    margin-top: 10px;
    text-align: right;
  }}
  .pay-qr__title {{
    font-size: 8px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6b7280;
    margin-bottom: 3px;
  }}
  .pay-qr__img {{
    width: 110px;
    height: 110px;
    display: inline-block;
    image-rendering: pixelated;
  }}
  .pay-qr__hint {{ font-size: 8px; color: #9ca3af; }}
</style>
{_a5_style(paper)}
</head>
<body>
<div class=\"sheet\">
  <header class=\"sheet__header\">
    <div>
      <p class=\"eyebrow\">Issued by</p>
      <h3>{company_name}</h3>
      <p>{company_address}</p>
      <p>{company_details}</p>
      <p>{company_contact}</p>
    </div>
    <div class=\"sheet__meta\">
      <span class=\"badge\">Ledger Statement</span>
      <h2>{_e(ledger.name)}</h2>
      <p>{from_date.strftime('%d %b %Y')} &ndash; {to_date.strftime('%d %b %Y')}</p>
    </div>
  </header>

  <section class=\"ledger-info\">
    <p class=\"eyebrow\">Ledger</p>
    <h4>{_e(ledger.name)}</h4>
    <p>{_e(ledger.address)}</p>
    <p>{ledger_details}</p>
  </section>

  <section class=\"summary\">
    <div class=\"summary-item\">
      <p class=\"label\">Opening Balance</p>
      <p class=\"value\">{format_balance_dr_cr(opening_balance, currency)}</p>
    </div>
    <div class=\"summary-item\">
      <p class=\"label\">Period Debit</p>
      <p class=\"value\">{_fmt_currency(period_debit, currency)}</p>
    </div>
    <div class=\"summary-item\">
      <p class=\"label\">Period Credit</p>
      <p class=\"value\">{_fmt_currency(period_credit, currency)}</p>
    </div>
    <div class=\"summary-item highlight\">
      <p class=\"label\">Closing Balance</p>
      <p class=\"value\">{format_balance_dr_cr(closing_balance, currency)}</p>
    </div>
  </section>

  <section>
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Voucher</th>
          <th>Particulars</th>
          <th class=\"right\">Debit</th>
          <th class=\"right\">Credit</th>
          <th class=\"right\" style=\"width:16%\">Balance</th>
        </tr>
      </thead>
      <tbody>
        {entry_rows if entry_rows else '<tr><td colspan="6" style="text-align:center;color:#9ca3af;">No entries in this period</td></tr>'}
      </tbody>
    </table>
    <p class=\"muted balance-legend\">Dr = amount due to {company_name}. Cr = amount due to {_e(ledger.name)}.</p>
  </section>

  <section class=\"footer\">
    <p class=\"total-label\">Closing Balance</p>
    <p class=\"total-value\">{format_balance_dr_cr(closing_balance, currency)}</p>
    {pay_qr_html}
    <p class=\"muted\">Generated on {datetime.utcnow().strftime('%d %b %Y %H:%M UTC')}</p>
  </section>
</div>
</body>
</html>"""
    return html