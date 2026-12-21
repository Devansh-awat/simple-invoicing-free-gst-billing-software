"""The Templates page API: CRUD, one default per type, duplicate, preview, import/export."""

import pytest

from src.models.company import CompanyProfile

BASE = "/api/document-templates"
LINES = "<h1>{{ document.title }}</h1>{% for item in items %}<p>{{ item.name }}</p>{% endfor %}"
HTML = LINES + "<p>GST {{ totals.total_tax }}</p>"


@pytest.fixture
def company(db_session):
    row = CompanyProfile(name="Asha Stores", address="1 Market Road", gst="29AAPFU0939F1ZV", phone_number="9")
    db_session.add(row)
    db_session.commit()
    return row


def _create(client, name="Letterhead", types=("tax_invoice",), default=(), **extra):
    response = client.post(f"{BASE}/", json={
        "name": name, "document_types": list(types), "default_for": list(default), "html": HTML, **extra,
    })
    assert response.status_code == 201, response.text
    return response.json()


def test_variables_list_every_group_with_examples_and_css_notes(client, company):
    data = client.get(f"{BASE}/variables").json()
    groups = {v["group"] for v in data["variables"]}
    assert groups == {"company", "customer", "document", "items", "totals", "custom"}
    assert all(v["description"] and v["example"] for v in data["variables"])
    assert any("color-mix" in note for note in data["css_notes"])
    assert "bill_of_supply" in data["document_types"] and data["composition"] is False


def test_crud_and_one_default_per_type(client, company):
    first = _create(client, "A", ("tax_invoice", "quotation"), ("tax_invoice",))
    second = _create(client, "B", ("tax_invoice",), ("tax_invoice",))
    listed = {t["name"]: t for t in client.get(f"{BASE}/").json()}
    assert listed["A"]["default_for"] == [] and listed["B"]["default_for"] == ["tax_invoice"]

    updated = client.put(f"{BASE}/{first['id']}", json={
        "name": "A2", "document_types": ["quotation"], "default_for": ["quotation"], "html": HTML, "css": "h1{}",
    })
    assert updated.status_code == 200 and updated.json()["name"] == "A2"

    copy = client.post(f"{BASE}/{second['id']}/duplicate").json()
    assert copy["name"] == "B (copy)" and copy["default_for"] == []

    assert client.delete(f"{BASE}/{copy['id']}").status_code == 204
    assert client.get(f"{BASE}/{copy['id']}").status_code == 404


def test_default_must_be_one_of_its_types(client, company):
    response = client.post(f"{BASE}/", json={
        "name": "x", "document_types": ["quotation"], "default_for": ["tax_invoice"], "html": HTML,
    })
    assert response.status_code == 400


def test_save_rejects_unknown_variable_and_names_it(client, company):
    response = client.post(f"{BASE}/", json={"name": "x", "document_types": ["tax_invoice"], "html": "{{ company.nmae }}"})
    assert response.status_code == 422
    assert response.json()["detail"]["variable"] == "company.nmae"
    check = client.post(f"{BASE}/validate", json={"html": "{{ totals.grand }}", "document_type": "tax_invoice"}).json()
    assert check["ok"] is False and check["variable"] == "totals.grand"


def test_bad_custom_field_names_are_refused(client, company):
    response = client.post(f"{BASE}/", json={
        "name": "x", "document_types": ["tax_invoice"], "html": HTML, "custom_fields": {"Bad Key": "1"},
    })
    assert response.status_code == 422


def test_preview_html_and_pdf(client, company):
    body = {
        "html": "<h1>{{ document.title }}</h1><p>{{ document.composition_declaration }}</p><p>{{ company.name }} {{ customer.name }}</p>",
        "css": "p{color:#123456}", "document_type": "bill_of_supply", "paper": "a5",
    }
    html = client.post(f"{BASE}/preview-html", json=body)
    assert html.status_code == 200 and "Asha Stores" in html.text and "size: A5" in html.text
    pdf = client.post(f"{BASE}/preview-pdf", json=body)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    bad = client.post(f"{BASE}/preview-html", json={**body, "html": "{{ nope }}"})
    assert bad.status_code == 422


def test_export_then_import_round_trip(client, company):
    original = _create(client, "Share me", ("tax_invoice", "credit_note"), ("tax_invoice",), custom_fields={"fssai": "123"})
    exported = client.get(f"{BASE}/{original['id']}/export")
    assert exported.status_code == 200 and "attachment" in exported.headers["content-disposition"]
    data = exported.json()
    assert data["format"] == "simple-invoicing-template" and data["html"] == HTML
    imported = client.post(f"{BASE}/import", json=data)
    assert imported.status_code == 201
    assert imported.json()["default_for"] == []  # never takes over a default
    assert client.post(f"{BASE}/import", json={"hello": "world"}).status_code == 400
    # A template file with a bad field is refused too, not a server error.
    assert client.post(f"{BASE}/import", json={**data, "custom_fields": {"Bad Key": "1"}}).status_code == 400


def test_composition_import_turns_a_tax_invoice_design_into_a_bill_of_supply(client, company, db_session):
    company.gst_registration_type = "composition"
    company.composition_category = "trader"
    db_session.commit()
    data = {
        "format": "simple-invoicing-template", "version": 1, "name": "Shared", "document_types": ["tax_invoice"],
        "html": "<h1>{{ document.title }}</h1>{{ document.composition_declaration }}" + LINES,
    }
    imported = client.post(f"{BASE}/import", json=data)
    assert imported.status_code == 201 and imported.json()["document_types"] == ["bill_of_supply"]
    taxed = {**data, "html": "{% for i in items %}{{ i.igst }}{% endfor %}"}
    assert client.post(f"{BASE}/import", json=taxed).status_code == 422


def test_a_bill_of_supply_template_must_print_the_title_and_the_declaration(client, company):
    body = {"name": "Plain", "document_types": ["bill_of_supply"], "html": "<p>{{ company.name }}</p>"}
    response = client.post(f"{BASE}/", json=body)
    assert response.status_code == 422 and response.json()["detail"]["variable"] == "document.title"
    body["html"] = "<h1>Bill of Supply</h1><p>{{ company.name }}</p>"
    response = client.post(f"{BASE}/", json=body)
    assert response.status_code == 422
    assert response.json()["detail"]["variable"] == "document.composition_declaration"
    body["html"] = "<h1>{{ document.title }}</h1><p>{{ document.composition_declaration }}</p>"
    assert client.post(f"{BASE}/", json=body).status_code == 201


def test_a_tax_invoice_template_without_gst_is_refused_with_what_to_add(client, company):
    response = client.post(f"{BASE}/", json={"name": "Plain", "document_types": ["tax_invoice"], "html": LINES})
    assert response.status_code == 422
    assert "A tax invoice must show the GST amounts. Add {{ totals.total_tax }}" in response.json()["detail"]["message"]


def test_both_starters_save_as_they_open(client, company):
    data = client.get(f"{BASE}/variables").json()
    for html, types in ((data["starter_tax_html"], ["tax_invoice", "credit_note"]), (data["starter_html"], ["bill_of_supply", "delivery_challan"])):
        body = {"name": "Starter", "document_types": types, "html": html, "css": data["starter_css"]}
        assert client.post(f"{BASE}/", json=body).status_code == 201


def test_preview_checks_custom_fields_like_saving(client, company):
    body = {"html": HTML, "document_type": "tax_invoice", "custom_fields": {"note": "x" * 501}}
    assert client.post(f"{BASE}/preview-html", json=body).status_code == 422


def test_a_preview_too_big_to_lay_out_is_refused_with_a_reason(client, company):
    body = {"html": HTML + '<table><tr><td colspan="50000000">x</td></tr></table>', "document_type": "tax_invoice"}
    response = client.post(f"{BASE}/preview-pdf", json=body)
    assert response.status_code == 422 and "too much" in response.json()["detail"]["message"]
