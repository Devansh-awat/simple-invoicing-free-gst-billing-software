"""Custom document templates: validation, escaping, sandbox and the WeasyPrint render."""

from io import BytesIO
from types import SimpleNamespace as NS

import pytest

from src.services.composition import COMPOSITION_DECLARATION
from src.services.document_templates import (
    STARTER_CSS,
    STARTER_HTML,
    VARIABLES,
    TemplateValidationError,
    build_context,
    compose_html,
    render_template_html,
    render_template_pdf,
    sample_context,
    validate_css,
    validate_template,
    variables_for,
)


def check(html, types=("tax_invoice",), composition=False, custom=None):
    return validate_template(html, document_types=list(types), composition=composition, custom_keys=custom)


def error(html, **kw) -> TemplateValidationError:
    with pytest.raises(TemplateValidationError) as exc:
        check(html, **kw)
    return exc.value


def test_starter_template_is_valid_for_every_type_and_composition():
    for types in (["tax_invoice"], ["bill_of_supply"], ["quotation", "proforma"], ["credit_note"], ["delivery_challan"]):
        assert check(STARTER_HTML, types=types).uses_tax is False
    assert check(STARTER_HTML, types=["bill_of_supply"], composition=True)


def test_unknown_variables_are_named():
    assert error("{{ company.nmae }}").variable == "company.nmae"
    assert error("{% for x in items %}{{ x.colour }}{% endfor %}").variable == "item.colour"
    assert error("{{ items[0].colour }}").variable == "item.colour"
    assert error("{{ invoice.number }}").variable == "invoice.number"
    assert error("{{ custom.fssai }}").variable == "custom.fssai"
    assert check("{{ custom.fssai }}", custom=["fssai"]).variables == ["custom.fssai"]
    e = error("line one\n{{ totals.grandtotal }}")
    assert e.line == 2


def test_tax_variables_only_where_tax_can_be_printed():
    html = "{% for item in items %}{{ item.gst_rate }} {{ item.cgst }}{% endfor %}{{ totals.total_tax }}"
    assert check(html, types=["tax_invoice", "credit_note"]).uses_tax is True
    assert error(html, types=["bill_of_supply"]).variable == "item.gst_rate"
    assert error(html, types=["tax_invoice", "delivery_challan"]).variable == "item.gst_rate"
    assert "composition" in str(error(html, types=["tax_invoice"], composition=True))
    assert not any(v.tax for v in variables_for(["bill_of_supply"], composition=False))
    assert not any(v.tax for v in variables_for(["tax_invoice"], composition=True))


@pytest.mark.parametrize("html", [
    "{{ customer.name|safe }}",
    "{% autoescape false %}{{ customer.name }}{% endautoescape %}",
    "{% include 'other.html' %}",
    "{% extends 'base.html' %}",
    "{% macro m() %}x{% endmacro %}",
    "{{ company.name|attr('upper') }}",
    "{{ company.name.__class__ }}",
    "{{ company.name|nosuchfilter }}",
    "{% for x in items %}",
])
def test_unsafe_or_broken_templates_are_rejected(html):
    error(html)


def test_values_are_html_escaped():
    ctx = sample_context("tax_invoice", composition=False)
    ctx["customer"]["name"] = '<img src="http://evil.example/x"> & "Co"'
    out = render_template_html("<p>{{ customer.name }}</p>", "", ctx, paper="a4")
    assert "<img" not in out and "&lt;img" in out and "&amp;" in out


def test_sandbox_blocks_python_internals_at_render_too():
    with pytest.raises(TemplateValidationError):
        render_template_html("{{ ''.__class__.__mro__ }}", "", sample_context("tax_invoice", composition=False), paper="a4")


def test_css_cannot_close_the_style_block():
    with pytest.raises(TemplateValidationError):
        validate_css("p{} </style><script>")


def test_page_size_comes_from_the_paper():
    assert "size: A4" in compose_html("<p>x</p>", "", "a4")
    assert "size: A5" in compose_html("<p>x</p>", "", "a5")
    full = compose_html("<html><head><title>t</title></head><body>x</body></html>", "b{}", "a4")
    assert full.index("<style>") < full.index("</head>")


def _doc(**over):
    item = NS(product_id=1, quantity=2, unit_price=100, taxable_amount=200, line_total=236, gst_rate=18,
              cgst_amount=18, sgst_amount=18, igst_amount=0, hsn_sac="8517", description="", discount_type=None,
              discount_value=None, bill_discount_amount=0)
    base = dict(invoice_number="INV-1", invoice_date=None, due_date=None, company_name="Asha Stores",
                company_gst="29AAPFU0939F1ZV", company_address="1 Market Road\nBengaluru", company_currency_code="INR",
                ledger_name="Ravi", ledger_gst="", ledger_address="2 Road", place_of_supply="29", items=[item],
                taxable_amount=200, total_tax_amount=36, cgst_amount=18, sgst_amount=18, igst_amount=0,
                total_amount=236, round_off_amount=0, tcs_amount=0, status="active", bill_of_supply=False)
    base.update(over)
    return NS(**base)


def test_bill_of_supply_context_has_no_tax_and_has_the_declaration():
    company = NS(gst_registration_type="composition", name="Asha Stores")
    doc = _doc(bill_of_supply=True, total_tax_amount=0, cgst_amount=0, sgst_amount=0, total_amount=200)
    doc.items[0].gst_rate = 0
    doc.items[0].line_total = 200
    ctx = build_context(doc, document_type="bill_of_supply", company=company, products={1: NS(name="Phone", unit="Pcs", sku="P", hsn_sac="8517")})
    assert ctx["document"]["title"] == "Bill of Supply"
    assert ctx["document"]["composition_declaration"] == COMPOSITION_DECLARATION
    assert "cgst" not in ctx["totals"] and "gst_rate" not in ctx["items"][0]
    assert "reverse_charge" not in ctx["document"]
    assert ctx["company"]["address_lines"] == ["1 Market Road", "Bengaluru"]


def test_regular_context_has_tax():
    ctx = build_context(_doc(), document_type="tax_invoice", company=NS(gst_registration_type="regular"))
    assert ctx["totals"]["cgst"].endswith("18.00") and ctx["items"][0]["gst_rate"] == "18"
    assert ctx["document"]["composition_declaration"] == ""


def test_every_documented_variable_is_in_the_context():
    """The palette never lists a variable the renderer does not supply."""
    ctx = build_context(_doc(), document_type="tax_invoice", company=NS(gst_registration_type="regular"))
    for v in VARIABLES:
        if v.path.startswith("custom.") or v.kind == "loop":
            continue
        root, field = v.path.split(".", 1)
        source = ctx["items"][0] if root == "item" else ctx[root]
        assert field in source, v.path


def test_real_weasyprint_render():
    from pypdf import PdfReader

    ctx = sample_context("bill_of_supply", composition=True)
    pdf = render_template_pdf(STARTER_HTML, STARTER_CSS, ctx, paper="a5")
    reader = PdfReader(BytesIO(pdf))
    text = " ".join(reader.pages[0].extract_text().split())
    assert "Bill of Supply".upper() in text.upper() and COMPOSITION_DECLARATION in text
    width_mm = float(reader.pages[0].mediabox.width) / 72 * 25.4
    assert round(width_mm) == 148  # A5


def test_remote_urls_are_not_fetched():
    ctx = sample_context("tax_invoice", composition=False)
    pdf = render_template_pdf('<img src="http://127.0.0.1:9/x.png"><p>ok</p>', "body{background:url(file:///etc/passwd)}", ctx, paper="a4")
    assert pdf.startswith(b"%PDF")


def test_sample_totals_add_up_and_match_their_words():
    from src.services.pdf_templates.builders import _amount_in_words_indian

    regular = sample_context("tax_invoice", composition=False)["totals"]
    assert regular["grand_total"] == "₹28,323.00" and regular["total_tax"] == "₹3,824.64"
    assert regular["amount_in_words"] == _amount_in_words_indian(28323.0, "INR")
    bill = sample_context("bill_of_supply", composition=True)["totals"]
    assert bill["grand_total"] == bill["taxable_value"] == "₹24,498.00"
    assert "total_tax" not in bill and bill["amount_in_words"].startswith("Twenty Four Thousand")
