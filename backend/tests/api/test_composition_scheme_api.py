"""GST composition scheme, end to end through the real APIs.

A composition company issues bills of supply with no GST whatever the product's
rate, cannot run GSTR-1 / GSTR-3B, gets no input tax credit, and files CMP-08 /
GSTR-4 worked out from the same books. A regular company is unchanged.
"""

from datetime import date, datetime, timezone
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import Depends
from sqlalchemy.orm import Session

from app_main import app
from src.api.deps import get_current_user
from src.core.validation import GSTIN_ALPHABET, is_valid_gstin_checksum
from src.db.session import get_db
from src.models.credit_note import CreditNote
from src.models.user import User, UserRole
from src.services.composition import COMPOSITION_DECLARATION

CMP08 = "/api/ledgers/tax-ledger/composition/cmp08"
GSTR4 = "/api/ledgers/tax-ledger/composition/gstr4"
Q1 = {"financial_year_start": 2026, "quarter": 1}  # Apr-Jun 2026


def _gstin(body: str) -> str:
    return next(body + c for c in GSTIN_ALPHABET if is_valid_gstin_checksum(body + c))


COMPANY_GSTIN = _gstin("29AAPFU0939F1Z")
BUYER_GSTIN = _gstin("29AABCA1234D1Z")
OTHER_STATE_GSTIN = _gstin("27AABNV5432F1Z")
SUPPLIER_GSTIN = _gstin("29AACCW7777K1Z")


@pytest.fixture
def act_as():
    holder = {"email": None}

    def _current_user(db: Session = Depends(get_db)) -> User:
        return db.query(User).filter(User.email == holder["email"]).one()

    previous = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _current_user
    try:
        yield lambda user: holder.__setitem__("email", user.email)
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_current_user, None)
        else:
            app.dependency_overrides[get_current_user] = previous


def _ok(response, status: int = 200):
    assert response.status_code == status, response.text
    return response.json()


def _pdf_text(content: bytes) -> str:
    from pypdf import PdfReader

    return "\n".join(page.extract_text() for page in PdfReader(BytesIO(content)).pages)


@pytest.fixture
def books(client, db_session, act_as):
    user = User(
        email="owner@example.com", full_name="Owner", hashed_password="x", role=UserRole.admin,
        email_verified_at=datetime.now(timezone.utc),
    )
    db_session.add(user)
    db_session.commit()
    act_as(user)
    company = _ok(client.post("/api/company/companies", json={
        "name": "Asha Stores", "address": "1 Market Road", "gst": COMPANY_GSTIN, "phone_number": "",
        "currency_code": "INR", "email": "", "website": "", "bank_name": "", "branch_name": "",
        "account_name": "", "account_number": "", "ifsc_code": "",
    }))["id"]

    def ledger(name, gst=""):
        return _ok(client.post("/api/ledgers/", json={
            "name": name, "address": "2 Station Road", "gst": gst, "opening_balance": None,
            "phone_number": "9876543210", "email": "", "website": "", "bank_name": "",
            "branch_name": "", "account_name": "", "account_number": "", "ifsc_code": "",
        }))["id"]

    def product(sku, rate, price=100):
        return _ok(client.post("/api/products/", json={
            "sku": sku, "name": f"Item {sku}", "price": price, "gst_rate": rate,
            "hsn_sac": "1006", "maintain_inventory": True, "initial_quantity": 1000,
        }))["id"]

    return SimpleNamespace(
        company=company,
        buyer=ledger("Local Buyer", BUYER_GSTIN),
        walk_in=ledger("Walk-in"),
        far_buyer=ledger("Pune Buyer", OTHER_STATE_GSTIN),
        supplier=ledger("Wholesaler", SUPPLIER_GSTIN),
        at18=product("AT18", 18),
        at5=product("AT5", 5),
        at0=product("AT0", 0),
    )


def _set_scheme(client, kind="composition", category="trader", rate=None, since="2026-04-01"):
    body = {"gst_registration_type": kind}
    if kind == "composition":
        body["composition_category"] = category
        body["composition_since"] = since
        if rate is not None:
            body["composition_rate"] = rate
    return client.put("/api/company/gst-registration", json=body)


def _invoice(client, ledger, lines, *, when="2026-05-10", voucher="sales", **fields):
    return _ok(client.post("/api/invoices/", json={
        "ledger_id": ledger,
        "voucher_type": voucher,
        "invoice_date": when,
        "supplier_invoice_number": f"SUP-{when}-{len(lines)}" if voucher == "purchase" else None,
        "items": [{"product_id": p, "quantity": q, "unit_price": price} for p, q, price in lines],
        **fields,
    }))


def _note(client, db, ledger, invoice, quantity, when=datetime(2026, 6, 20, 10)):
    note = _ok(client.post("/api/credit-notes/", json={
        "ledger_id": ledger,
        "invoice_ids": [invoice["id"]],
        "credit_note_type": "return",
        "direction": "outward",
        "items": [{"invoice_id": invoice["id"], "invoice_item_id": invoice["items"][0]["id"], "quantity": quantity}],
    }), 201)
    db.query(CreditNote).filter(CreditNote.id == note["id"]).update({"created_at": when, "credit_note_date": when})
    db.commit()
    return note


# --- settings ---------------------------------------------------------------

def test_new_company_is_regular_and_categories_are_listed(client, books):
    profile = _ok(client.get("/api/company/"))
    assert profile["gst_registration_type"] == "regular"
    assert profile["composition_category"] is None
    categories = {c["key"]: c for c in _ok(client.get("/api/company/gst-registration/categories"))}
    assert categories["trader"]["default_rate"] == 1.0
    assert categories["restaurant"]["default_rate"] == 5.0
    assert categories["services"]["default_rate"] == 6.0


def test_switching_to_composition_needs_a_category_and_keeps_an_edited_rate(client, books):
    assert client.put("/api/company/gst-registration", json={"gst_registration_type": "composition"}).status_code == 422
    # The joining date is required, and cannot be before GST began.
    no_date = {"gst_registration_type": "composition", "composition_category": "trader"}
    assert "joined the composition scheme" in client.put("/api/company/gst-registration", json=no_date).text
    assert _set_scheme(client, since="2017-06-30").status_code == 422
    profile = _ok(_set_scheme(client, category="manufacturer", rate=0.5))
    assert profile["gst_registration_type"] == "composition"
    assert profile["composition_category"] == "manufacturer"
    assert profile["composition_rate"] == 0.5 and profile["composition_rate_custom"] is True
    assert profile["composition_since"] == "2026-04-01"
    # The category's own rate is stored as "default", so the form can leave it blank.
    profile = _ok(_set_scheme(client, category="manufacturer", rate=1))
    assert profile["composition_rate"] == 1.0 and profile["composition_rate_custom"] is False
    # Back to regular clears the composition details.
    profile = _ok(_set_scheme(client, "regular"))
    assert profile["composition_category"] is None and profile["composition_rate"] is None
    assert profile["composition_since"] is None


def test_the_joining_date_cannot_be_after_today_in_india(client, books, monkeypatch):
    # 00:30 on 21 December in India is still 20 December in UTC.
    monkeypatch.setattr("src.services.gst_tax_service.india_today", lambda: date(2026, 12, 21))
    refused = _set_scheme(client, since="2026-12-22")
    assert refused.status_code == 422 and "cannot be in the future" in refused.text
    assert _ok(client.get("/api/company/"))["gst_registration_type"] == "regular"
    assert _ok(_set_scheme(client, since="2026-12-21"))["composition_since"] == "2026-12-21"


# --- bills of supply ----------------------------------------------------------

def test_composition_company_bills_carry_no_tax_whatever_the_product_rate(client, books):
    _ok(_set_scheme(client))
    bill = _invoice(client, books.buyer, [(books.at18, 2, 100), (books.at5, 1, 50)], tax_inclusive=True)
    assert bill["bill_of_supply"] is True
    assert bill["total_tax_amount"] == 0
    assert bill["cgst_amount"] == bill["sgst_amount"] == bill["igst_amount"] == 0
    assert bill["taxable_amount"] == 250
    assert bill["total_amount"] == 250
    assert [i["gst_rate"] for i in bill["items"]] == [0, 0]
    assert [i["catalogue_gst_rate"] for i in bill["items"]] == [18, 5]


def test_regular_company_is_unchanged(client, books):
    bill = _invoice(client, books.buyer, [(books.at18, 2, 100)])
    assert bill["bill_of_supply"] is False
    assert bill["total_tax_amount"] == 36
    assert bill["cgst_amount"] == 18 and bill["sgst_amount"] == 18
    assert bill["total_amount"] == 236


def test_a_tax_invoice_stays_a_tax_invoice_when_edited_after_opting_in(client, books):
    bill = _invoice(client, books.buyer, [(books.at18, 1, 100)])
    _ok(_set_scheme(client))
    edited = _ok(client.put(f"/api/invoices/{bill['id']}", json={
        "ledger_id": books.buyer, "voucher_type": "sales", "invoice_date": "2026-05-10",
        "items": [{"product_id": books.at18, "quantity": 2, "unit_price": 100}],
    }))
    assert edited["bill_of_supply"] is False
    assert edited["total_tax_amount"] == 36


def test_bill_of_supply_pdf_has_title_declaration_and_no_gst(client, books):
    _ok(_set_scheme(client))
    bill = _invoice(client, books.buyer, [(books.at18, 2, 100)])
    response = client.get(f"/api/invoices/{bill['id']}/pdf")
    assert response.status_code == 200, response.text
    text = _pdf_text(response.content)
    assert "Bill of Supply" in text or "BILL OF SUPPLY" in text
    assert COMPOSITION_DECLARATION in " ".join(text.split())
    for word in ("CGST", "SGST", "IGST", "Tax breakup", "Total tax"):
        assert word not in text


def test_composition_quotation_quotes_no_gst(client, books):
    _ok(_set_scheme(client))
    quote = _ok(client.post("/api/quotations/", json={
        "ledger_id": books.buyer, "quotation_date": "2026-05-10", "valid_until": "2026-06-10",
        "items": [{"product_id": books.at18, "quantity": 1, "unit_price": 100}],
    }))
    assert quote["total_tax_amount"] == 0 and quote["total_amount"] == 100
    pdf = client.get(f"/api/quotations/{quote['id']}/pdf")
    assert pdf.status_code == 200, pdf.text
    text = " ".join(_pdf_text(pdf.content).split())
    assert "This is not a tax invoice" in text
    assert "bill of supply will be issued" in text
    assert "CGST" not in text and "Total estimated GST" not in text


def test_credit_note_against_a_bill_of_supply_has_no_tax(client, db_session, books):
    _ok(_set_scheme(client))
    bill = _invoice(client, books.buyer, [(books.at18, 3, 100)])
    note = _note(client, db_session, books.buyer, bill, 1)
    assert note["cgst_amount"] == note["sgst_amount"] == note["igst_amount"] == 0
    assert note["total_amount"] == 100


# --- returns gating, ITC ----------------------------------------------------

@pytest.mark.parametrize("path", [
    "/api/ledgers/tax-ledger/gstr1/summary",
    "/api/ledgers/tax-ledger/gstr1/validate",
    "/api/ledgers/tax-ledger/gstr1/export-json",
    "/api/ledgers/tax-ledger/gstr1/export-csv",
    "/api/ledgers/tax-ledger/gstr1/export-pdf",
    "/api/ledgers/tax-ledger/gstr3b/worksheet",
    "/api/ledgers/tax-ledger/gstr3b/export-csv",
    "/api/ledgers/tax-ledger/gstr3b/export-pdf",
])
def test_gstr1_and_gstr3b_are_blocked_for_a_composition_company(client, books, path):
    params = {"from_date": "2026-06-01", "to_date": "2026-06-30"}
    assert client.get(path, params=params).status_code != 409  # regular: allowed
    _ok(_set_scheme(client))
    response = client.get(path, params=params)
    assert response.status_code == 409
    assert "CMP-08" in response.json()["detail"]


def test_cmp08_is_only_for_composition_companies(client, books):
    assert client.get(CMP08, params=Q1).status_code == 409
    assert client.get(GSTR4, params={"financial_year_start": 2026}).status_code == 409


def test_tax_ledger_shows_no_input_credit_for_a_composition_company(client, books):
    _invoice(client, books.supplier, [(books.at18, 1, 1000)], voucher="purchase")
    regular = _ok(client.get("/api/ledgers/tax-ledger/", params={"from_date": "2026-04-01", "to_date": "2026-06-30"}))
    assert regular["itc_eligible"] is True and regular["liability"]["input_credit"] == 180
    _ok(_set_scheme(client))
    composition = _ok(client.get("/api/ledgers/tax-ledger/", params={"from_date": "2026-04-01", "to_date": "2026-06-30"}))
    assert composition["itc_eligible"] is False
    assert "section 10(4)" in composition["itc_note"]
    assert composition["liability"]["input_credit"] == 0


# --- CMP-08 / GSTR-4 ----------------------------------------------------------

def test_cmp08_across_a_quarter_with_credit_notes_exempt_supplies_and_earlier_tax_invoices(client, db_session, books):
    before = _invoice(client, books.buyer, [(books.at18, 1, 500)], when="2026-04-05")  # regular, before the switch
    _ok(_set_scheme(client))  # trader: 1% on taxable turnover
    a = _invoice(client, books.buyer, [(books.at18, 10, 100)], when="2026-04-20")  # 1000
    _invoice(client, books.walk_in, [(books.at0, 20, 50)], when="2026-05-02")  # 1000 exempt
    _invoice(client, books.walk_in, [(books.at5, 3, 100)], when="2026-06-30")  # 300
    _invoice(client, books.walk_in, [(books.at5, 7, 100)], when="2026-07-01")  # next quarter
    _note(client, db_session, books.buyer, a, 2)  # -200
    _note(client, db_session, books.buyer, before, 1)  # against a tax invoice: GSTR-1/3B
    _invoice(client, books.supplier, [(books.at18, 1, 400)], voucher="purchase", when="2026-05-15")

    s = _ok(client.get(CMP08, params=Q1))
    assert s["quarter_label"].startswith("Apr-Jun")
    assert s["due_date"] == "2026-07-18"
    assert s["bills_count"] == 3
    assert s["gross_bill_value"] == 2300
    assert s["credit_note_value"] == 200
    assert s["outward_value"] == 2100
    assert s["exempt_value"] == 1000
    assert s["exempt_counted_in_tax_base"] is False
    assert s["tax_base_value"] == 1100
    # 1% of ₹1,100 = ₹11.00: ₹5.50 a head, each rounded to the rupee (s.170).
    assert s["tax_exact"] == 11 and s["tax"] == 12 and s["central_tax"] == 6 and s["state_tax"] == 6
    row1 = s["rows"][0]
    assert row1["value"] == 2100 and row1["integrated_tax"] == 0 and row1["central_tax"] == 6
    row2 = s["rows"][1]
    assert row2["tracked"] is False and row2["value"] is None  # reverse charge: check manually, never 0
    codes = {f["code"]: f for f in s["findings"]}
    assert codes["regular_tax_invoices"]["documents"] == [before["invoice_number"]]
    assert "notes_against_tax_invoices" in codes
    assert "reverse_charge_not_tracked" in codes
    assert s["purchases"]["count"] == 1 and s["purchases"]["tax_paid_to_suppliers"] == 72

    # Taxing exempt supplies too, if the user says so.
    all_in = _ok(client.get(CMP08, params={**Q1, "exempt_in_tax_base": True}))
    assert all_in["tax_base_value"] == 2100 and all_in["tax_exact"] == 21 and all_in["tax"] == 22


def test_a_back_dated_switch_lists_the_tax_invoices_it_leaves_out(client, books):
    earlier = _invoice(client, books.buyer, [(books.at18, 1, 500)], when="2026-04-20")
    inside = _invoice(client, books.buyer, [(books.at18, 1, 700)], when="2026-05-03")
    _ok(_set_scheme(client, since="2026-05-01"))
    _invoice(client, books.buyer, [(books.at18, 1, 1000)], when="2026-05-20")
    s = _ok(client.get(CMP08, params=Q1))
    assert s["outward_value"] == 1000
    finding = next(f for f in s["findings"] if f["code"] == "regular_tax_invoices")
    assert finding["documents"] == [inside["invoice_number"]]
    assert "dated on or after 01-05-2026" in finding["message"]
    exported = client.get(f"{CMP08}/export-csv", params=Q1).content.decode("utf-8-sig")
    assert "dated on or after 01-05-2026" in exported and inside["invoice_number"] in exported
    assert earlier["invoice_number"] not in finding["documents"]


def test_cmp08_flags_an_inter_state_bill(client, books):
    _ok(_set_scheme(client))
    bill = _invoice(client, books.far_buyer, [(books.at5, 1, 100)])
    s = _ok(client.get(CMP08, params=Q1))
    flagged = {f["code"]: f["documents"] for f in s["findings"]}
    assert flagged["interstate_bills"] == [bill["invoice_number"]]


def test_filing_status_is_recorded_and_feeds_gstr4(client, books):
    _ok(_set_scheme(client, category="restaurant"))  # 5% on turnover
    _invoice(client, books.walk_in, [(books.at0, 10, 100)], when="2026-05-02")
    _invoice(client, books.walk_in, [(books.at5, 10, 100)], when="2026-08-02")
    saved = _ok(client.put(f"{CMP08}/filing", params=Q1, json={
        "status": "filed", "tax_paid": 50, "interest_paid": 0, "paid_on": "2026-07-10",
        "filed_on": "2026-07-12", "arn": "AA2907260012345",
    }))
    assert saved["status"] == "filed"
    s = _ok(client.get(CMP08, params=Q1))
    assert s["tax"] == 50  # restaurant: exempt items are still turnover
    assert s["filing"]["arn"] == "AA2907260012345" and s["overdue"] is False

    summary = _ok(client.get(GSTR4, params={"financial_year_start": 2026}))
    assert summary["due_date"] == "2027-06-30"
    assert [q["filing"]["status"] for q in summary["quarters"]] == ["filed", "pending", "pending", "pending"]
    assert summary["outward_value"] == 2000 and summary["tax"] == 100
    assert summary["tax_paid"] == 50
    assert "not a file the portal accepts" in " ".join(summary["notes"])


@pytest.mark.parametrize("suffix,kind", [("export-csv", "text/csv"), ("export-json", "application/json"), ("export-pdf", "application/pdf")])
def test_cmp08_and_gstr4_exports(client, books, suffix, kind):
    _ok(_set_scheme(client))
    _invoice(client, books.walk_in, [(books.at5, 1, 100)])
    for base, params in ((CMP08, Q1), (GSTR4, {"financial_year_start": 2026})):
        response = client.get(f"{base}/{suffix}", params=params)
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith(kind)
    pdf = client.get(f"{CMP08}/export-pdf", params=Q1)
    text = _pdf_text(pdf.content)
    assert "CMP-08" in text and "Not tracked" in text


def test_filing_dates_cannot_be_in_the_future(client, books):
    _ok(_set_scheme(client))
    response = client.put(f"{CMP08}/filing", params=Q1, json={"status": "filed", "filed_on": "2999-01-01"})
    assert response.status_code == 400


# --- custom templates on real documents -----------------------------------

def test_default_bill_of_supply_template_prints_the_bill(client, books):
    _ok(_set_scheme(client))
    html = (
        "<h1>{{ document.title }}</h1><p>{{ document.composition_declaration }}</p>"
        "<p>Mark: {{ custom.mark }}</p><p>{{ customer.name }}</p>"
        "{% for item in items %}<p>{{ item.name }} {{ item.total }}</p>{% endfor %}<p>Total {{ totals.grand_total }}</p>"
    )
    _ok(client.post("/api/document-templates/", json={
        "name": "Shop letterhead", "document_types": ["bill_of_supply"], "default_for": ["bill_of_supply"],
        "paper": "a4", "html": html, "css": "h1 { color: #0f766e; }", "custom_fields": {"mark": "Since 1982"},
    }), 201)
    bill = _invoice(client, books.buyer, [(books.at18, 2, 100)])
    text = " ".join(_pdf_text(client.get(f"/api/invoices/{bill['id']}/pdf").content).split())
    assert "Bill of Supply" in text and COMPOSITION_DECLARATION in text
    assert "Since 1982" in text and "Local Buyer" in text and "200.00" in text


def test_composition_company_cannot_save_tax_variables_or_a_tax_invoice_template(client, books):
    _ok(_set_scheme(client))
    response = client.post("/api/document-templates/", json={
        "name": "x", "document_types": ["bill_of_supply"], "html": "{% for i in items %}{{ i.cgst }}{% endfor %}",
    })
    assert response.status_code == 422
    assert response.json()["detail"]["variable"] == "item.cgst"
    response = client.post("/api/document-templates/", json={
        "name": "x", "document_types": ["tax_invoice"], "html": "{{ company.name }}",
    })
    assert response.status_code == 400


def test_cmp08_starts_on_the_joining_date_and_skips_earlier_quarters(client, books):
    _ok(_set_scheme(client, since="2026-05-01"))
    _invoice(client, books.buyer, [(books.at5, 1, 500)], when="2026-04-20")
    _invoice(client, books.buyer, [(books.at5, 1, 1000)], when="2026-05-02")
    s = _ok(client.get(CMP08, params=Q1))
    assert s["period_from"] == "2026-05-01" and s["outward_value"] == 1000
    summary = _ok(client.get(GSTR4, params={"financial_year_start": 2026}))
    assert [q["before_scheme"] for q in summary["quarters"]] == [False, False, False, False]
    _ok(_set_scheme(client, since="2026-10-01"))
    summary = _ok(client.get(GSTR4, params={"financial_year_start": 2026}))
    assert [q["before_scheme"] for q in summary["quarters"]] == [True, True, False, False]
    assert summary["outward_value"] == 0
    csv_text = client.get(f"{CMP08}/export-csv", params=Q1).content.decode("utf-8-sig")
    assert "before the company joined the composition scheme" in csv_text and "Sl," not in csv_text
    pdf_text = " ".join(_pdf_text(client.get(f"{CMP08}/export-pdf", params=Q1).content).split())
    assert "Nothing to file for this quarter" in pdf_text


def test_a_paid_quarter_keeps_its_rate_after_the_rate_changes(client, books):
    _ok(_set_scheme(client))
    _invoice(client, books.buyer, [(books.at5, 1, 1000)], when="2026-05-02")
    _ok(client.put(f"{CMP08}/filing", params=Q1, json={"status": "paid", "tax_paid": 10, "paid_on": "2026-07-10"}))
    _ok(_set_scheme(client, rate=2))
    s = _ok(client.get(CMP08, params=Q1))
    assert s["rate"] == 1 and s["rate_recorded"] is True and s["tax"] == 10
    assert s["filing"]["rate"] == 1
    # Back to pending: today's rate applies again.
    _ok(client.put(f"{CMP08}/filing", params=Q1, json={"status": "pending"}))
    s = _ok(client.get(CMP08, params=Q1))
    assert s["rate"] == 2 and s["rate_recorded"] is False and s["tax"] == 20
