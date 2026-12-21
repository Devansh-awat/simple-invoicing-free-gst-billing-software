"""Custom document templates: validation, escaping, sandbox and the WeasyPrint render."""

from io import BytesIO
from types import SimpleNamespace as NS

import pytest

from src.services.composition import COMPOSITION_DECLARATION
from src.services.document_templates import (
    STARTER_CSS,
    STARTER_HTML,
    STARTER_TAX_HTML,
    VARIABLES,
    TemplateValidationError,
    build_context,
    compose_html,
    ensure_bill_of_supply_wording,
    render_template_html,
    render_template_pdf,
    sample_context,
    scrub_html,
    validate_css,
    validate_template,
    variables_for,
)


# A quotation may use every variable and has no wording of its own to insist on.
def check(html, types=("quotation",), composition=False, custom=None):
    return validate_template(html, document_types=list(types), composition=composition, custom_keys=custom)


def error(html, **kw) -> TemplateValidationError:
    with pytest.raises(TemplateValidationError) as exc:
        check(html, **kw)
    return exc.value


def test_starter_template_is_valid_for_every_type_and_composition():
    for types in (["bill_of_supply"], ["delivery_challan"], ["quotation", "proforma"]):
        assert check(STARTER_HTML, types=types).uses_tax is False
    for types in (["bill_of_supply"], ["quotation"], ["credit_note"]):
        assert check(STARTER_HTML, types=types, composition=True)
    for types in (["tax_invoice"], ["credit_note"], ["tax_invoice", "quotation", "proforma", "credit_note"]):
        assert check(STARTER_TAX_HTML, types=types).uses_tax is True


@pytest.mark.parametrize("html", [
    "<p>{{ totals.grand_total }}</p>",
    "{% if totals.total_tax %}<p>GST included</p>{% endif %}",  # tested, not printed
    "<p>{{ totals.cgst }} {{ totals.sgst }}</p>",  # nothing on an inter-state bill
    "{% for item in items %}{{ item.gst_rate }}%{% endfor %}",  # a rate is not an amount
])
def test_a_tax_document_must_print_the_gst_amounts(html):
    for types, words in ((["tax_invoice"], "A tax invoice"), (["credit_note"], "A credit or debit note")):
        problem = error(html, types=types)
        assert str(problem).startswith(f"{words} must show the GST amounts. Add {{{{ totals.total_tax }}}}")
        assert problem.variable == "totals.total_tax"
    assert check(html, types=["quotation"])
    assert check("<p>{{ totals.grand_total }}</p>", types=["credit_note"], composition=True)


def test_the_gst_amounts_can_be_the_total_or_all_three_heads():
    assert check("{{ totals.total_tax }}", types=["tax_invoice"])
    assert check("{{ totals.cgst }}{{ totals.sgst }}{{ totals.igst }}", types=["tax_invoice"])
    assert check("{% for i in items %}{{ i.cgst }}{{ i.sgst }}{{ i.igst }}{% endfor %}", types=["credit_note"])


def test_one_template_cannot_be_for_a_tax_invoice_and_a_document_without_tax():
    problem = error("<p>{{ totals.grand_total }}</p>", types=["tax_invoice", "delivery_challan"])
    assert "Make a separate template for the Delivery Challan" in str(problem)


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


def _lines_and_sums(html):
    """The numbers of the tax starter: the line cells, and the rows under the table."""
    import re

    def number(text):
        return round(float(re.sub(r"[^0-9.-]", "", text) or 0), 2)

    body, sums = html.split('<table class="sums">')
    lines = [[number(c) for c in re.findall(r'<td class="r">(.*?)</td>', row)][1:] for row in body.split("<tr><td>")[1:]]
    rows = {a: number(b) for a, b in re.findall(r"<td>([A-Za-z ]+)</td><td class=\"r\">(.*?)</td>", sums)}
    return [line for line in lines if len(line) == 4], rows


@pytest.mark.parametrize(("over", "heads"), [
    ({}, {"CGST": 18, "SGST": 18}),
    ({"place_of_supply": "27", "cgst_amount": 0, "sgst_amount": 0, "igst_amount": 36}, {"IGST": 36}),
    ({"round_off_amount": -0.4, "tcs_amount": 2, "total_amount": 237.6}, {"CGST": 18, "SGST": 18, "TCS": 2, "Round off": -0.4}),
    ({"discount_type": "net", "discount_value": 36, "discount_mode": "after_tax", "total_amount": 200}, {"CGST": 18, "SGST": 18, "Discount": -36}),
])
def test_the_tax_starter_adds_up(over, heads):
    doc = _doc(**over)
    doc.items[0].tax_amount = 36
    if "igst_amount" in over:
        doc.items[0].cgst_amount = doc.items[0].sgst_amount = 0
        doc.items[0].igst_amount = 36
    ctx = build_context(doc, document_type="tax_invoice", company=NS(gst_registration_type="regular"))
    html = render_template_html(STARTER_TAX_HTML, STARTER_CSS, ctx, paper="a4")
    lines, sums = _lines_and_sums(html)
    assert lines == [[100.0, 200.0, 18.0, 236.0]]
    assert sums.pop("Taxable value") == 200 and sums.pop("Total GST") == 36
    assert sums.pop("Total") == doc.total_amount == pytest.approx(200 + sum(heads.values()))
    assert sums == heads
    assert "Place of supply" in html and "Authorised Signatory" in html


def test_a_credit_note_line_gets_its_gst_split_from_its_tax():
    """A credit note line stores only its tax; the place of supply is the invoice's."""
    line = NS(product_id=1, quantity=1, unit_price=100, taxable_amount=100, tax_amount=18, line_total=118, gst_rate=18)
    note = NS(credit_note_number="CN-1", direction="outward", taxable_amount=100, cgst_amount=0, sgst_amount=0,
              igst_amount=18, total_amount=118, items=[line])
    ctx = build_context(note, document_type="credit_note", company=NS(gst_registration_type="regular", gst="29AAPFU0939F1ZV"),
                        ledger=NS(gst="29AAPFU0939F1ZV", name="Ravi"), place_of_supply="27")
    assert ctx["document"]["is_interstate"] is True and ctx["document"]["place_of_supply"] == "Maharashtra (27)"
    assert ctx["items"][0]["igst"].endswith("18.00") and ctx["totals"]["total_tax"].endswith("18.00")


def test_a_gst_inclusive_line_discount_does_not_count_the_gst():
    doc = _doc(tax_inclusive=True)
    item = doc.items[0]
    item.unit_price, item.quantity, item.discount_type, item.discount_value = 118, 1, "percentage", 10
    item.taxable_amount, item.tax_amount, item.line_total = 90, 16.2, 106.2
    ctx = build_context(doc, document_type="tax_invoice", company=NS(gst_registration_type="regular"))
    assert ctx["items"][0]["discount"] == "₹11.80"  # 10% of 118, not 118 - 90
    assert ctx["document"]["prices_include_tax"] is True


@pytest.mark.parametrize("html", [
    '<{{ "script" }}>alert(1)</{{ "script" }}>',
    '<scr<{{ "embed" }}>ipt>alert(1)</scr<{{ "embed" }}>ipt>',
    '<{{ "meta" }} {{ "http-" ~ "equiv" }}="refresh" content="0;url=https://evil.example/?a>">',
])
def test_a_tag_put_together_while_rendering_is_disarmed(html):
    out = render_template_html(html, "", sample_context("quotation", composition=False), paper="a4").lower()
    assert "<script" not in out and "<embed" not in out and " http-equiv" not in out


def test_a_redirect_with_a_bracket_in_its_url_is_refused():
    assert "http-equiv" in str(error('<meta content="0;url=https://evil.example/?a>" http-equiv="refresh">'))


@pytest.mark.parametrize("css", [
    '</title><meta http-equiv=refresh content="0;url=https://evil.example">',  # after an unclosed <title>
    "--><script>alert(1)</script>",  # after an unclosed comment
])
def test_css_cannot_carry_markup_out_of_the_style_block(css):
    with pytest.raises(TemplateValidationError):
        validate_css(css)
    out = scrub_html(compose_html("<html><head><title></head><body></body></html>", css, "a4"))
    assert "<script" not in out and " http-equiv" not in out


@pytest.mark.parametrize("html", ["<" + " " * 190_000, "<script" * 28_000, "<meta " * 33_000, "{{ " + "(" * 90_000])
def test_checking_a_hostile_template_is_quick(html):
    """The check runs in the API process, so a slow one would hold up every request."""
    from time import perf_counter

    start = perf_counter()
    try:
        check(html)
    except TemplateValidationError:
        pass
    ensure_bill_of_supply_wording("<" * 1_000_000)
    assert perf_counter() - start < 5


@pytest.mark.parametrize("html", ['<table><tr><td colspan="50000000">x</td></tr></table>', "<div>" * 6000])
def test_a_page_too_big_to_lay_out_is_stopped(html):
    with pytest.raises(TemplateValidationError):
        render_template_pdf(html, "", sample_context("quotation", composition=False), paper="a4")


def test_the_sample_names_an_invoice_only_on_a_credit_note():
    assert sample_context("credit_note", composition=False)["document"]["against"] == "INV-0040"
    assert sample_context("tax_invoice", composition=False)["document"]["against"] == ""
