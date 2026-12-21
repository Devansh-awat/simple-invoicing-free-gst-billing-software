"""Who can reach the document templates, and what a template may not do.

Reuses the two real tenants from test_tenant_isolation: B must never read or
change A's templates by id, and inside A a staff member can read but not edit
or preview them. The public share page prints the company's default template.
"""

import pytest

from src.models.company import CompanyProfile
from src.models.user import UserRole
from src.services import template_sandbox
from src.services.company_access import add_membership
from src.services.document_templates import TemplateValidationError
from tests.api.test_tenant_isolation import (  # noqa: F401  (fixtures)
    _ok,
    _user,
    act_as,
    shared_hosting,
    tenants,
)

TEMPLATES = "/api/document-templates"
BOS_HTML = "<h1>{{ document.title }}</h1><p>{{ document.composition_declaration }}</p>"
TAX_HTML = "<h1>CUSTOM-LETTERHEAD {{ document.title }}</h1>{% for item in items %}<p>{{ item.name }}</p>{% endfor %}<p>{{ totals.total_tax }}</p>"


def _template(client, html=TAX_HTML, types=("tax_invoice",), default=("tax_invoice",)):
    return _ok(client.post(f"{TEMPLATES}/", json={
        "name": "Alpha letterhead", "document_types": list(types), "default_for": list(default), "html": html,
    }), 201)


def test_another_company_cannot_reach_a_template_by_id(client, tenants, act_as):
    act_as(tenants.user_a)
    template = _template(client)
    act_as(tenants.user_b)
    tid = template["id"]
    assert client.get(f"{TEMPLATES}/").json() == []
    assert client.get(f"{TEMPLATES}/{tid}").status_code == 404
    assert client.get(f"{TEMPLATES}/{tid}/export").status_code == 404
    assert client.post(f"{TEMPLATES}/{tid}/duplicate").status_code == 404
    assert client.put(f"{TEMPLATES}/{tid}", json={"name": "Taken", "document_types": ["tax_invoice"], "html": TAX_HTML}).status_code == 404
    assert client.delete(f"{TEMPLATES}/{tid}").status_code == 404
    act_as(tenants.user_a)
    assert client.get(f"{TEMPLATES}/{tid}").json()["name"] == "Alpha letterhead"


def test_staff_can_read_templates_but_not_edit_or_preview_them(client, db_session, tenants, act_as):
    act_as(tenants.user_a)
    template = _template(client)
    staff = _user(db_session, "sam@alpha.example")
    add_membership(db_session, staff, db_session.get(CompanyProfile, tenants.company_a), UserRole.staff)
    db_session.commit()
    act_as(staff)
    assert client.get(f"{TEMPLATES}/").status_code == 200
    assert client.get(f"{TEMPLATES}/variables").status_code == 200
    tid = template["id"]
    body = {"name": "x", "document_types": ["tax_invoice"], "html": TAX_HTML}
    preview = {"html": TAX_HTML, "css": "", "document_type": "tax_invoice", "paper": "a4"}
    for response in (
        client.post(f"{TEMPLATES}/", json=body),
        client.put(f"{TEMPLATES}/{tid}", json=body),
        client.delete(f"{TEMPLATES}/{tid}"),
        client.post(f"{TEMPLATES}/{tid}/duplicate"),
        client.post(f"{TEMPLATES}/import", json={"format": "simple-invoicing-template", "version": 1, **body}),
        client.post(f"{TEMPLATES}/validate", json=preview),
        client.post(f"{TEMPLATES}/preview-html", json=preview),
        client.post(f"{TEMPLATES}/preview-pdf", json=preview),
    ):
        assert response.status_code == 403, response.text


def test_the_public_share_page_prints_the_default_custom_template(client, tenants, act_as):
    act_as(tenants.user_a)
    _template(client)
    response = client.get(f"/s/{tenants.share['token']}/document.html")
    assert response.status_code == 200, response.text
    assert "CUSTOM-LETTERHEAD" in response.text and "Widget ALPHA-1" in response.text
    # The share page forbids frames and plugins on top of the template's own scrub.
    csp = response.headers["content-security-policy"]
    assert "frame-src 'none'" in csp and "object-src 'none'" in csp


@pytest.mark.parametrize(("html", "fragment"), [
    ("{% for i in range(1000000000) %}x{% endfor %}", "functions"),
    ("{{ 'x' * 100000000 }}", "*"),
    ("{{ 9 ** 99999999 }}", "**"),
    ("{% set a = 'x' %}{{ a }}", "set"),
    ("{{ company.name.ljust(100000000) }}", "functions"),
    ("{{ ''.__class__ }}", "__class__"),
    ("{% for a in items %}{% for b in items %}{% for c in items %}{% for d in items %}{% endfor %}{% endfor %}{% endfor %}{% endfor %}", "at most 3 deep"),
    ("<script>alert(1)</script>", "script"),
    ("<iframe src='file:///etc/passwd'></iframe>", "iframe"),
    ('<meta http-equiv="refresh" content="0;url=https://evil.example">', "meta"),
    ("{{ company.name | format('x') }}", "format"),
])
def test_abusive_templates_are_refused_with_a_reason(client, tenants, act_as, html, fragment):
    act_as(tenants.user_a)
    response = client.post(f"{TEMPLATES}/", json={"name": "Bad", "document_types": ["tax_invoice"], "html": html})
    assert response.status_code == 422, (html, response.text)
    assert fragment in response.text


def test_an_empty_replace_is_stopped_while_rendering(client, tenants, act_as):
    act_as(tenants.user_a)
    preview = {"html": "{{ company.name | replace('', 'x' ) }}", "css": "", "document_type": "quotation", "paper": "a4"}
    response = client.post(f"{TEMPLATES}/preview-html", json=preview)
    assert response.status_code == 422 and "replace" in response.text


def test_a_render_that_runs_too_long_is_stopped(monkeypatch):
    monkeypatch.setattr(template_sandbox, "WALL_SECONDS", 0)
    with pytest.raises(TemplateValidationError, match="took too long"):
        template_sandbox.run_limited("template_pdf", "<p>slow</p>", "", {}, "a4")


def test_a_template_that_cannot_be_drawn_falls_back_to_the_built_in_design(client, tenants, act_as):
    """On the public link too: WeasyPrint runs in the limited worker, never in the API process."""
    act_as(tenants.user_a)
    url = f"/s/{tenants.share['token']}/pdf"
    _template(client)
    assert "CUSTOM-LETTERHEAD" in _pdf_text(client.get(url))
    _template(client, html=TAX_HTML + '<table><tr><td colspan="50000000">x</td></tr></table>')
    text = _pdf_text(client.get(url))
    assert "CUSTOM-LETTERHEAD" not in text and "Widget ALPHA-1" in text


def _pdf_text(response):
    from io import BytesIO

    from pypdf import PdfReader

    assert response.status_code == 200, response.text
    return " ".join(PdfReader(BytesIO(response.content)).pages[0].extract_text().split())
