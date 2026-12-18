"""PDF HTML for the CMP-08 statement and the GSTR-4 working summary.

Laid out like the forms so the figures can be copied into the GST portal row by
row. Every page says it is worked out from the books and is not a filing.
"""

from datetime import datetime

from src.schemas.composition_returns import Cmp08StatementOut, FindingOut, Gstr4SummaryOut
from src.services.pdf_paper import ReportPaper, page_css

from .builders import _e
from .ledger_template import _fmt_inr

_MAX_DOCUMENTS = 15
_STATUS = {"pending": "Pending", "paid": "Tax paid", "filed": "Filed"}

_CSS = """
    body { font-family: Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; }
    h1 { font-size: 17pt; margin: 0 0 2px; color: #134e4a; }
    .subtitle { font-size: 11pt; margin: 0 0 6px; }
    .meta { color: #555; margin: 0 0 10px; }
    .disclaimer { border: 1.5pt solid #134e4a; background: #f0f7f6; padding: 7px 10px; margin-bottom: 12px; font-weight: bold; }
    h2 { font-size: 11.5pt; margin: 16px 0 5px; page-break-after: avoid; }
    table { border-collapse: collapse; width: 100%; margin-bottom: 8px; }
    th, td { border: 0.5pt solid #bbb; padding: 4px 6px; vertical-align: top; }
    th { background: #f1f1f1; text-align: left; font-size: 8.5pt; }
    tr { page-break-inside: avoid; }
    .right { text-align: right; white-space: nowrap; }
    .note { font-size: 8pt; color: #666; margin-top: 2px; }
    .untracked { color: #8a4b00; font-weight: bold; }
    .finding { border-left: 3pt solid #b7791f; padding: 3px 8px; margin-bottom: 7px; page-break-inside: avoid; }
    .finding--check { border-left-color: #888; }
    .docs { font-size: 8.5pt; color: #444; margin-top: 2px; }
    .kv td:first-child { width: 45%; color: #444; }
    ul { margin: 4px 0; padding-left: 16px; }
    li { margin-bottom: 3px; }
    .generated { font-size: 8pt; color: #888; margin-top: 12px; }
"""


def _amount(value: float | None) -> str:
    return "" if value is None else _e(_fmt_inr(value))


def _findings(findings: list[FindingOut]) -> str:
    if not findings:
        return "<p>Nothing to check.</p>"
    parts = []
    for finding in findings:
        docs = ""
        if finding.documents:
            shown = ", ".join(_e(d) for d in finding.documents[:_MAX_DOCUMENTS])
            more = len(finding.documents) - _MAX_DOCUMENTS
            docs = f'<div class="docs">{shown}{f" and {more} more" if more > 0 else ""}</div>'
        label = "Check manually" if finding.severity == "check" else "Warning"
        parts.append(
            f'<div class="finding finding--{_e(finding.severity)}"><b>{label}:</b> {_e(finding.message)}{docs}</div>'
        )
    return "".join(parts)


def _head(paper: ReportPaper, header: str) -> str:
    page_rule = page_css(paper, landscape=False, a4_margin="16mm 12mm 14mm", a5_margin="10mm 8mm 9mm")
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
    {page_rule}
    @page {{
        @top-center {{ content: "{_e(header)}. Worked out from your books, not a filing."; font-size: 8pt; color: #134e4a; font-family: Arial, sans-serif; }}
        @bottom-right {{ content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #666; font-family: Arial, sans-serif; }}
    }}
    {_CSS}
    {"body { font-size: 8pt; } th, td { padding: 2px 4px; }" if paper == "a5" else ""}
</style></head><body>"""


def build_cmp08_html(
    statement: Cmp08StatementOut,
    *,
    company_name: str | None,
    company_gstin: str | None,
    generated_at: datetime,
    paper: ReportPaper = "a4",
) -> str:
    if statement.before_scheme:
        notes = "".join(f"<li>{_e(n)}</li>" for n in statement.notes)
        return f"""{_head(paper, "CMP-08 statement")}
<h1>Form GST CMP-08 statement</h1>
<p class="subtitle">{_e(statement.quarter_label)} ({statement.from_date:%d %b %Y} to {statement.to_date:%d %b %Y}), FY {_e(statement.financial_year_label)}</p>
<p class="meta">{_e(company_name)}{" &middot; GSTIN " + _e(company_gstin) if company_gstin else ""}</p>
<h2>Nothing to file for this quarter</h2>
<ul>{notes}</ul>
<p class="generated">Generated {generated_at:%d %b %Y %H:%M}</p>
</body></html>"""
    rows = []
    for row in statement.rows:
        if row.tracked or row.sl_no in {"3", "5"}:
            figures = "".join(
                f'<td class="right">{_amount(v)}</td>'
                for v in (row.value, row.integrated_tax, row.central_tax, row.state_tax, row.cess)
            )
        else:
            figures = '<td colspan="5" class="untracked">Not tracked: check manually</td>'
        note = f'<div class="note">{_e(row.note)}</div>' if row.note else ""
        rows.append(f"<tr><td>{_e(row.sl_no)}</td><td>{_e(row.description)}{note}</td>{figures}</tr>")

    filing = statement.filing
    purchases = statement.purchases
    notes = "".join(f"<li>{_e(n)}</li>" for n in statement.notes)
    return f"""{_head(paper, "CMP-08 statement")}
<h1>Form GST CMP-08 statement</h1>
<p class="subtitle">{_e(statement.quarter_label)} ({(statement.period_from or statement.from_date):%d %b %Y} to {statement.to_date:%d %b %Y}), FY {_e(statement.financial_year_label)}</p>
<p class="meta">{_e(company_name)}{" &middot; GSTIN " + _e(company_gstin) if company_gstin else ""} &middot; Composition: {_e(statement.category_label)} at {statement.rate:g}% &middot; Due {statement.due_date:%d %b %Y}</p>
<div class="disclaimer">{_e(statement.disclaimer)}</div>

<h2>Table 3: Summary of self-assessed liability (net of advances, credit and debit notes)</h2>
<table>
  <thead><tr><th>Sl.</th><th>Description</th><th class="right">Value</th><th class="right">Integrated tax</th>
  <th class="right">Central tax</th><th class="right">State/UT tax</th><th class="right">Cess</th></tr></thead>
  <tbody>{"".join(rows)}</tbody>
</table>

<h2>How the figures were worked out</h2>
<table class="kv"><tbody>
  <tr><td>Bills of supply in the quarter</td><td class="right">{statement.bills_count} &middot; {_amount(statement.gross_bill_value)}</td></tr>
  <tr><td>Less credit notes against them</td><td class="right">{statement.credit_notes_count} &middot; {_amount(statement.credit_note_value)}</td></tr>
  <tr><td>Outward supplies (row 1 value)</td><td class="right">{_amount(statement.outward_value)}</td></tr>
  <tr><td>of which exempt / nil-rated items (product GST 0%)</td><td class="right">{_amount(statement.exempt_value)}</td></tr>
  <tr><td>Tax charged on ({"all turnover" if statement.exempt_counted_in_tax_base else "taxable turnover only"})</td><td class="right">{_amount(statement.tax_base_value)}</td></tr>
  <tr><td>Tax at {statement.rate:g}% (CGST + SGST in halves, each rounded to the rupee)</td><td class="right">{_amount(statement.tax)}</td></tr>
  <tr><td>Purchases in the quarter (GST paid to suppliers, not claimable)</td><td class="right">{purchases.count} &middot; {_amount(purchases.value)} ({_amount(purchases.tax_paid_to_suppliers)})</td></tr>
</tbody></table>

<h2>Payment and filing</h2>
<table class="kv"><tbody>
  <tr><td>Status</td><td>{_STATUS.get(filing.status, filing.status)}{" (overdue)" if statement.overdue else ""}</td></tr>
  <tr><td>Tax paid / interest paid</td><td>{_amount(filing.tax_paid) or "-"} / {_amount(filing.interest_paid) or "-"}</td></tr>
  <tr><td>Paid on / filed on</td><td>{filing.paid_on or "-"} / {filing.filed_on or "-"}</td></tr>
  <tr><td>ARN</td><td>{_e(filing.arn or "-")}</td></tr>
</tbody></table>

<h2>To check before filing</h2>
{_findings(statement.findings)}

<h2>Notes</h2>
<ul>{notes}</ul>
<p class="generated">Generated {generated_at:%d %b %Y %H:%M}</p>
</body></html>"""


def build_gstr4_html(
    summary: Gstr4SummaryOut,
    *,
    company_name: str | None,
    company_gstin: str | None,
    generated_at: datetime,
    paper: ReportPaper = "a4",
) -> str:
    quarter_rows = "".join(
        f"<tr><td>{_e(q.quarter_label)}</td><td class=\"right\">{_amount(q.outward_value)}</td>"
        f"<td class=\"right\">{_amount(q.exempt_value)}</td><td class=\"right\">{_amount(q.central_tax)}</td>"
        f"<td class=\"right\">{_amount(q.state_tax)}</td><td class=\"right\">{_amount(q.tax)}</td>"
        f"<td>{'Before you joined the scheme' if q.before_scheme else _STATUS.get(q.filing.status, q.filing.status)}"
        f"{' (overdue)' if q.overdue else ''}"
        f"{' &middot; ' + str(q.check_count) + ' to check' if q.check_count else ''}</td></tr>"
        for q in summary.quarters
    )
    p = summary.purchases
    notes = "".join(f"<li>{_e(n)}</li>" for n in summary.notes)
    return f"""{_head(paper, "GSTR-4 working summary")}
<h1>GSTR-4 annual return: working summary</h1>
<p class="subtitle">Financial year {_e(summary.financial_year_label)} &middot; due {summary.due_date:%d %b %Y}</p>
<p class="meta">{_e(company_name)}{" &middot; GSTIN " + _e(company_gstin) if company_gstin else ""} &middot; {_e(summary.category_label)} at {summary.rate:g}%</p>
<div class="disclaimer">{_e(summary.disclaimer)}</div>

<h2>Table 5: Tax paid through CMP-08, by quarter</h2>
<table>
  <thead><tr><th>Quarter</th><th class="right">Outward value</th><th class="right">of which exempt</th>
  <th class="right">Central tax</th><th class="right">State/UT tax</th><th class="right">Tax payable</th><th>CMP-08</th></tr></thead>
  <tbody>{quarter_rows}
  <tr><td><b>Total</b></td><td class="right"><b>{_amount(summary.outward_value)}</b></td><td class="right"><b>{_amount(summary.exempt_value)}</b></td>
  <td class="right"><b>{_amount(summary.central_tax)}</b></td><td class="right"><b>{_amount(summary.state_tax)}</b></td>
  <td class="right"><b>{_amount(summary.tax)}</b></td><td>Recorded paid: {_amount(summary.tax_paid)}</td></tr>
  </tbody>
</table>

<h2>Table 6: Outward supplies at the composition rate</h2>
<table><thead><tr><th>Rate</th><th class="right">Turnover</th><th class="right">Central tax</th><th class="right">State/UT tax</th></tr></thead>
<tbody><tr><td>{summary.rate:g}%</td><td class="right">{_amount(summary.outward_value)}</td><td class="right">{_amount(summary.central_tax)}</td><td class="right">{_amount(summary.state_tax)}</td></tr></tbody></table>

<h2>Tables 4A-4D: Inward supplies (check figures)</h2>
<table class="kv"><tbody>
  <tr><td>From registered suppliers (4A, without reverse charge)</td><td class="right">{p.registered_count} &middot; {_amount(p.registered_value)}</td></tr>
  <tr><td>From unregistered suppliers (4C)</td><td class="right">{p.unregistered_count} &middot; {_amount(p.unregistered_value)}</td></tr>
  <tr><td>Reverse charge (4B, 4C) and import of services (4D)</td><td class="untracked">Not tracked: check manually</td></tr>
  <tr><td>GST charged by suppliers (not claimable)</td><td class="right">{_amount(p.tax_paid_to_suppliers)}</td></tr>
</tbody></table>

<h2>Notes</h2>
<ul>{notes}</ul>
<p class="generated">Generated {generated_at:%d %b %Y %H:%M}</p>
</body></html>"""
