"""Sales persons: the setting, the list and a sales person on each sales bill (#1456)."""

from datetime import date

import pytest

from src.models.company import CompanyProfile
from src.models.invoice import Invoice
from src.models.sales_person import SalesPerson
from src.models.user import UserRole
from src.services.company_access import add_membership
from tests.api import test_tenant_isolation as iso
from tests.api.test_tenant_isolation import act_as, shared_hosting  # noqa: F401 -- fixtures


def _ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def _refused(response, status=400) -> str:
    assert response.status_code == status, response.text
    return response.json()["detail"]


@pytest.fixture
def company(client, db_session):
    assert client.get("/api/company/").status_code == 200
    return db_session.query(CompanyProfile).first()


@pytest.fixture
def bill_parts(client, company):
    ledger = _ok(client.post("/api/ledgers/", json={
        "name": "Counter Customer", "address": "Pune", "gst": "", "phone_number": "9876543210",
    }))["id"]
    product = _ok(client.post("/api/products/", json={
        "sku": "SP-1", "name": "Widget", "price": 100, "gst_rate": 18, "maintain_inventory": False,
    }))["id"]
    return ledger, product


def _person(client, name: str) -> dict:
    return _ok(client.post("/api/sales-persons/", json={"name": name}))


def _body(bill_parts, **extra) -> dict:
    ledger, product = bill_parts
    return {
        "ledger_id": ledger,
        "voucher_type": "sales",
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
        **extra,
    }


def _bill(client, bill_parts, **extra):
    return client.post("/api/invoices/", json=_body(bill_parts, **extra))


def _edit(client, bill_parts, invoice_id: int, **extra):
    return client.put(f"/api/invoices/{invoice_id}", json=_body(bill_parts, **extra))


# ── The setting ──────────────────────────────────────────────────────────────


def test_setting_is_off_by_default_and_a_partial_update_keeps_it(client, company):
    profile = _ok(client.get("/api/company/"))
    assert profile["enable_sales_persons"] is False
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}

    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": True}))["enable_sales_persons"] is True
    # A client that doesn't know the setting (or sends null) keeps it.
    assert _ok(client.put("/api/company/", json=payload))["enable_sales_persons"] is True
    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": None}))["enable_sales_persons"] is True
    assert _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": False}))["enable_sales_persons"] is False
    assert _ok(client.get("/api/company/"))["enable_sales_persons"] is False


def test_a_new_company_starts_with_the_setting_off(client, db_session, shared_hosting, act_as):
    act_as(iso._user(db_session, "new@shop.example"))
    created = _ok(client.post("/api/company/companies", json=iso._company_payload("Second Shop")))
    assert created["enable_sales_persons"] is False
    assert _ok(client.get("/api/company/", headers=iso._headers(created["id"])))["enable_sales_persons"] is False


def test_turning_the_setting_off_deletes_nothing(client, company, bill_parts):
    profile = _ok(client.get("/api/company/"))
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}
    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": True}))
    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": False}))

    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Ravi"]
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_name"] == "Ravi"
    # An old bill with a name still saves while the setting is off.
    assert _ok(_edit(client, bill_parts, bill["id"]))["sales_person_id"] == ravi["id"]


# ── The list ─────────────────────────────────────────────────────────────────


def test_add_trims_the_name_and_starts_active(client, company):
    ravi = _ok(client.post("/api/sales-persons/", json={"name": "  Ravi Kumar  "}))
    assert ravi["name"] == "Ravi Kumar"
    assert ravi["is_active"] is True
    assert [p["id"] for p in _ok(client.get("/api/sales-persons/"))] == [ravi["id"]]


@pytest.mark.parametrize("name", ["", "   ", "x" * 101])
def test_a_blank_or_too_long_name_is_refused(client, company, name):
    assert client.post("/api/sales-persons/", json={"name": name}).status_code == 422


def test_a_100_character_name_is_kept(client, company):
    assert _person(client, "x" * 100)["name"] == "x" * 100


def test_the_same_name_twice_is_refused_ignoring_case(client, company):
    _person(client, "Ravi")
    assert _refused(client.post("/api/sales-persons/", json={"name": " RAVI "}), 409) == "Ravi is already in your list."
    assert len(_ok(client.get("/api/sales-persons/?include_inactive=true"))) == 1


def test_a_deactivated_name_is_still_taken(client, company):
    imran = _person(client, "Imran")
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))
    detail = _refused(client.post("/api/sales-persons/", json={"name": "imran"}), 409)
    assert "Imran is already in your list" in detail and "active again" in detail


def test_the_same_name_in_another_company_is_fine(client, db_session, company):
    other = CompanyProfile(name="Other Shop", address="", gst="", phone_number="")
    db_session.add(other)
    db_session.commit()
    db_session.add(SalesPerson(company_id=other.id, name="Ravi"))
    db_session.commit()

    assert _person(client, "Ravi")["name"] == "Ravi"


def test_rename(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    suresh = _person(client, "Suresh")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    renamed = _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "Ravi Kumar"}))
    assert (renamed["name"], renamed["is_active"]) == ("Ravi Kumar", True)
    # The bill stores the person, not the text, so it shows the new name.
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_name"] == "Ravi Kumar"

    # Only the case changes: not a duplicate of itself.
    assert _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "RAVI KUMAR"}))["name"] == "RAVI KUMAR"
    # Someone else's name is.
    assert _refused(client.put(f"/api/sales-persons/{suresh['id']}", json={"name": "ravi kumar"}), 409) == (
        "RAVI KUMAR is already in your list."
    )
    assert client.put(f"/api/sales-persons/{suresh['id']}", json={"name": " "}).status_code == 422


def test_deactivate_and_reactivate(client, company):
    imran = _person(client, "Imran")
    _person(client, "ravi")
    _person(client, "Anil")

    off = _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))
    assert (off["name"], off["is_active"]) == ("Imran", False)
    # Active only by default, A-Z ignoring case; inactive ones on request.
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Anil", "ravi"]
    everyone = _ok(client.get("/api/sales-persons/", params={"include_inactive": "true"}))
    assert [(p["name"], p["is_active"]) for p in everyone] == [("Anil", True), ("Imran", False), ("ravi", True)]

    back = _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": True}))
    assert back["is_active"] is True
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/"))] == ["Anil", "Imran", "ravi"]


def test_there_is_no_delete(client, company):
    ravi = _person(client, "Ravi")
    assert client.delete(f"/api/sales-persons/{ravi['id']}").status_code == 405
    assert len(_ok(client.get("/api/sales-persons/"))) == 1


def test_an_unknown_sales_person_is_404_on_change(client, company):
    assert client.put("/api/sales-persons/999", json={"name": "Nobody"}).status_code == 404


# ── Phone and email (#1551) ──────────────────────────────────────────────────


def test_a_person_without_contacts_has_both_empty(client, company):
    ravi = _person(client, "Ravi")
    assert (ravi["phone"], ravi["email"]) == (None, None)
    assert [(p["phone"], p["email"]) for p in _ok(client.get("/api/sales-persons/"))] == [(None, None)]


def test_add_with_phone_and_email_trims_both_and_lists_them(client, company):
    anita = _ok(client.post("/api/sales-persons/", json={
        "name": "Anita Desai", "phone": "  98765 43210 ", "email": " anita.desai@Example.COM ",
    }))
    assert (anita["phone"], anita["email"]) == ("98765 43210", "anita.desai@example.com")
    listed = _ok(client.get("/api/sales-persons/?include_inactive=true"))
    assert [(p["name"], p["phone"], p["email"]) for p in listed] == [
        ("Anita Desai", "98765 43210", "anita.desai@example.com"),
    ]


@pytest.mark.parametrize("blank", ["", "   ", None])
def test_a_blank_phone_or_email_is_none_not_an_error(client, company, blank):
    imran = _ok(client.post("/api/sales-persons/", json={"name": "Imran", "phone": blank, "email": blank}))
    assert (imran["phone"], imran["email"]) == (None, None)


@pytest.mark.parametrize("phone", [
    "9876543210", "98765 43210", "+91 98765 43210", "+91-98765-43210", "(022) 2345 6789", "022 2345 6789",
])
def test_indian_mobile_and_landline_numbers_are_kept_as_typed(client, company, phone):
    assert _ok(client.post("/api/sales-persons/", json={"name": "Ravi", "phone": phone}))["phone"] == phone


@pytest.mark.parametrize("phone", [
    "98765 4321",          # 9 digits
    "+91 98765",           # too few digits
    "98765 43210 ext 2",   # letters
    "98765.43210",         # not a phone character
    "9" * 21,              # longer than the column
])
def test_a_badly_formed_phone_is_refused(client, company, phone):
    response = client.post("/api/sales-persons/", json={"name": "Ravi", "phone": phone})
    assert response.status_code == 422, response.text
    (error,) = response.json()["detail"]
    assert error["loc"][-1] == "phone"
    assert "Enter a phone number like 98765 43210." in error["msg"]
    assert _ok(client.get("/api/sales-persons/?include_inactive=true")) == []


@pytest.mark.parametrize("email", [
    "ravi@gmail", "ravi", "ravi@", "@example.com", "ravi kumar@example.com", "ravi@@example.com",
    "Ravi <ravi@example.com>", "ravi@example.com, anita@example.com", "x" * 250 + "@example.com",
])
def test_a_badly_formed_email_is_refused(client, company, email):
    response = client.post("/api/sales-persons/", json={"name": "Ravi", "email": email})
    assert response.status_code == 422, response.text
    (error,) = response.json()["detail"]
    assert error["loc"][-1] == "email"
    assert "Enter an email like ravi@example.com." in error["msg"]
    assert _ok(client.get("/api/sales-persons/?include_inactive=true")) == []


def test_edit_changes_clears_or_keeps_each_contact(client, company, bill_parts):
    anita = _ok(client.post("/api/sales-persons/", json={
        "name": "Anita", "phone": "98765 43210", "email": "anita@example.com",
    }))
    url = f"/api/sales-persons/{anita['id']}"
    bill = _ok(_bill(client, bill_parts, sales_person_id=anita["id"]))

    # Left out: kept. A rename or a deactivation does not touch the contacts.
    renamed = _ok(client.put(url, json={"name": "Anita Desai"}))
    assert (renamed["name"], renamed["phone"], renamed["email"]) == ("Anita Desai", "98765 43210", "anita@example.com")
    off = _ok(client.put(url, json={"is_active": False}))
    assert (off["is_active"], off["phone"], off["email"]) == (False, "98765 43210", "anita@example.com")
    _ok(client.put(url, json={"is_active": True}))

    changed = _ok(client.put(url, json={"phone": "+91 91234 56789"}))
    assert (changed["phone"], changed["email"]) == ("+91 91234 56789", "anita@example.com")
    assert _ok(client.put(url, json={"email": ""}))["email"] is None
    cleared = _ok(client.put(url, json={"phone": None}))
    assert (cleared["name"], cleared["phone"], cleared["email"]) == ("Anita Desai", None, None)

    # A bad value is refused and nothing in the request is saved.
    assert client.put(url, json={"name": "Anita D", "email": "anita@gmail"}).status_code == 422
    assert client.put(url, json={"phone": "call me"}).status_code == 422
    kept = next(p for p in _ok(client.get("/api/sales-persons/")) if p["id"] == anita["id"])
    assert (kept["name"], kept["phone"], kept["email"]) == ("Anita Desai", None, None)
    # The bill still shows only the name.
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_name"] == "Anita Desai"


# ── On the bill ──────────────────────────────────────────────────────────────


def test_a_new_bill_has_no_sales_person_unless_one_is_picked(client, company, bill_parts):
    plain = _ok(_bill(client, bill_parts))
    assert (plain["sales_person_id"], plain["sales_person_name"]) == (None, None)

    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    assert (bill["sales_person_id"], bill["sales_person_name"]) == (ravi["id"], "Ravi")

    fetched = _ok(client.get(f"/api/invoices/{bill['id']}"))
    assert (fetched["sales_person_id"], fetched["sales_person_name"]) == (ravi["id"], "Ravi")
    listed = {row["id"]: row["sales_person_name"] for row in _ok(client.get("/api/invoices/"))["items"]}
    assert listed == {plain["id"]: None, bill["id"]: "Ravi"}


def test_edit_keeps_the_sales_person_when_left_out_and_clears_it_on_null(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    suresh = _person(client, "Suresh")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    kept = _ok(_edit(client, bill_parts, bill["id"], reference_notes="edited"))
    assert (kept["sales_person_id"], kept["sales_person_name"]) == (ravi["id"], "Ravi")

    changed = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=suresh["id"]))
    assert (changed["sales_person_id"], changed["sales_person_name"]) == (suresh["id"], "Suresh")

    cleared = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=None))
    assert (cleared["sales_person_id"], cleared["sales_person_name"]) == (None, None)
    assert _ok(_edit(client, bill_parts, bill["id"]))["sales_person_id"] is None

    added = _ok(_edit(client, bill_parts, bill["id"], sales_person_id=ravi["id"]))
    assert added["sales_person_id"] == ravi["id"]


def test_an_unknown_sales_person_is_refused(client, db_session, company, bill_parts):
    detail = _refused(_bill(client, bill_parts, sales_person_id=999))
    assert "isn't in this company's list" in detail
    assert db_session.query(Invoice).count() == 0

    bill = _ok(_bill(client, bill_parts))
    assert "isn't in this company's list" in _refused(_edit(client, bill_parts, bill["id"], sales_person_id=999))


def test_another_companys_sales_person_is_refused(client, db_session, company, bill_parts):
    other = CompanyProfile(name="Other Shop", address="", gst="", phone_number="")
    db_session.add(other)
    db_session.commit()
    theirs = SalesPerson(company_id=other.id, name="Theirs")
    db_session.add(theirs)
    db_session.commit()

    assert "isn't in this company's list" in _refused(_bill(client, bill_parts, sales_person_id=theirs.id))
    bill = _ok(_bill(client, bill_parts))
    assert "isn't in this company's list" in _refused(_edit(client, bill_parts, bill["id"], sales_person_id=theirs.id))
    assert _ok(client.get(f"/api/invoices/{bill['id']}"))["sales_person_id"] is None
    # Not listed, not changeable.
    assert _ok(client.get("/api/sales-persons/?include_inactive=true")) == []
    assert client.put(f"/api/sales-persons/{theirs.id}", json={"name": "Mine now"}).status_code == 404
    db_session.refresh(theirs)
    assert theirs.name == "Theirs"


def test_a_purchase_bill_cannot_have_a_sales_person(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    detail = _refused(_bill(client, bill_parts, voucher_type="purchase", sales_person_id=ravi["id"]))
    assert detail == "A sales person can only be put on a sales bill, not on a purchase bill."

    purchase = _ok(_bill(client, bill_parts, voucher_type="purchase"))
    assert purchase["sales_person_id"] is None
    assert "sales bill" in _refused(
        _edit(client, bill_parts, purchase["id"], voucher_type="purchase", sales_person_id=ravi["id"])
    )
    # null on a purchase bill is just "none".
    assert _ok(_edit(client, bill_parts, purchase["id"], voucher_type="purchase", sales_person_id=None))["sales_person_id"] is None


def test_a_deactivated_person_cannot_go_on_a_bill_but_an_old_bill_still_edits(client, company, bill_parts):
    imran = _person(client, "Imran")
    old = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    other = _ok(_bill(client, bill_parts))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    detail = _refused(_bill(client, bill_parts, sales_person_id=imran["id"]))
    assert detail.startswith("Imran is no longer an active sales person.")
    assert "no longer an active" in _refused(_edit(client, bill_parts, other["id"], sales_person_id=imran["id"]))

    # The old bill keeps Imran whether the edit leaves the field out or sends it back.
    assert _ok(_edit(client, bill_parts, old["id"], reference_notes="x"))["sales_person_name"] == "Imran"
    resent = _ok(_edit(client, bill_parts, old["id"], sales_person_id=imran["id"]))
    assert (resent["sales_person_id"], resent["sales_person_name"]) == (imran["id"], "Imran")
    # Once cleared, Imran can't be put back while inactive.
    _ok(_edit(client, bill_parts, old["id"], sales_person_id=None))
    assert "no longer an active" in _refused(_edit(client, bill_parts, old["id"], sales_person_id=imran["id"]))


def test_cancel_and_restore_keep_the_sales_person(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    bill = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    cancelled = _ok(client.delete(f"/api/invoices/{bill['id']}"))
    assert (cancelled["status"], cancelled["sales_person_id"], cancelled["sales_person_name"]) == ("cancelled", ravi["id"], "Ravi")

    # Restoring works even after the person has been deactivated.
    _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"is_active": False}))
    restored = _ok(client.post(f"/api/invoices/{bill['id']}/restore"))
    assert (restored["status"], restored["sales_person_id"], restored["sales_person_name"]) == ("active", ravi["id"], "Ravi")


def test_duplicate_copies_the_sales_person_only_while_active(client, db_session, company, bill_parts):
    ravi = _person(client, "Ravi")
    imran = _person(client, "Imran")
    with_ravi = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    with_imran = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    copy = _ok(client.post(f"/api/invoices/{with_ravi['id']}/duplicate"))
    assert _ok(client.get(f"/api/invoices/{copy['id']}"))["sales_person_id"] == ravi["id"]

    copy = _ok(client.post(f"/api/invoices/{with_imran['id']}/duplicate"))
    assert _ok(client.get(f"/api/invoices/{copy['id']}"))["sales_person_id"] is None


def test_existing_bills_are_not_back_filled(client, db_session, company, bill_parts):
    bill = _ok(_bill(client, bill_parts))
    _person(client, "Ravi")
    assert db_session.get(Invoice, bill["id"]).sales_person_id is None


# ── Roles and company scoping (shared hosting, real memberships) ─────────────


@pytest.fixture
def two_shops(client, db_session, shared_hosting, act_as):
    """Alice runs Alpha with a sales person; Bob runs Beta with one of his own."""
    alice = iso._user(db_session, "alice@alpha.example")
    bob = iso._user(db_session, "bob@beta.example")

    act_as(bob)
    beta = iso._create_company(client, "Beta Stores")
    bobs_person = _person(client, "Bobs Seller")

    act_as(alice)
    alpha = iso._create_company(client, "Alpha Traders")
    ledger = iso._create_ledger(client, "Alpha Customer")
    product = iso._create_product(client, "ALPHA-1")
    alices_person = _person(client, "Alices Seller")
    return alice, bob, alpha, beta, (ledger, product), alices_person, bobs_person


def test_another_companys_sales_persons_are_never_visible_or_usable(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    in_alpha = iso._headers(alpha)

    listed = _ok(client.get("/api/sales-persons/?include_inactive=true", headers=in_alpha))
    assert [p["id"] for p in listed] == [alices_person["id"]]
    assert client.put(f"/api/sales-persons/{bobs_person['id']}", headers=in_alpha, json={"is_active": False}).status_code == 404

    ledger, product = parts
    body = {
        "ledger_id": ledger, "voucher_type": "sales",
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }
    refused = client.post("/api/invoices/", headers=in_alpha, json={**body, "sales_person_id": bobs_person["id"]})
    assert "isn't in this company's list" in _refused(refused)
    bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={**body, "sales_person_id": alices_person["id"]}))
    assert bill["sales_person_name"] == "Alices Seller"

    # Bob can't reach Alpha's list at all, and his own list is his alone.
    act_as(bob)
    assert client.get("/api/sales-persons/", headers=in_alpha).status_code in (403, 404)
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/", headers=iso._headers(beta)))] == ["Bobs Seller"]
    assert client.put(
        f"/api/sales-persons/{alices_person['id']}", headers=iso._headers(beta), json={"name": "Taken"},
    ).status_code == 404


def test_the_same_name_is_allowed_in_two_companies(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    act_as(bob)
    assert _ok(client.post("/api/sales-persons/", headers=iso._headers(beta), json={"name": "alices seller"}))


@pytest.mark.parametrize("role, can_change", [
    (UserRole.admin, True),
    (UserRole.manager, True),
    (UserRole.staff, False),
])
def test_any_member_lists_only_admin_and_manager_change(client, db_session, two_shops, act_as, role, can_change):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    add_membership(db_session, bob, db_session.get(CompanyProfile, alpha), role)
    db_session.commit()

    act_as(bob)
    in_alpha = iso._headers(alpha)
    assert [p["name"] for p in _ok(client.get("/api/sales-persons/", headers=in_alpha))] == ["Alices Seller"]
    assert _ok(client.get("/api/sales-persons/?include_inactive=true", headers=in_alpha))

    added = client.post("/api/sales-persons/", headers=in_alpha, json={"name": f"New {role.value}"})
    changed = client.put(f"/api/sales-persons/{alices_person['id']}", headers=in_alpha, json={"is_active": False})
    expected = 200 if can_change else 403
    assert (added.status_code, changed.status_code) == (expected, expected), (added.text, changed.text)

    # Changing the contacts is editor-only, like everything else here. Who may
    # see them in the list is test_only_admin_and_manager_see_contacts_in_the_list.
    contact = client.put(
        f"/api/sales-persons/{alices_person['id']}", headers=in_alpha,
        json={"phone": "98765 43210", "email": "alice.seller@example.com"},
    )
    assert contact.status_code == expected, contact.text
    listed = _ok(client.get("/api/sales-persons/?include_inactive=true", headers=in_alpha))
    saved = next(p for p in listed if p["id"] == alices_person["id"])
    assert (saved["phone"], saved["email"]) == (
        ("98765 43210", "alice.seller@example.com") if can_change else (None, None)
    )

    # Staff can still put a sales person on a bill they make.
    if not can_change:
        ledger, product = parts
        bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={
            "ledger_id": ledger, "voucher_type": "sales", "sales_person_id": alices_person["id"],
            "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
        }))
        assert bill["sales_person_name"] == "Alices Seller"


@pytest.mark.parametrize("role, sees_contacts", [
    (UserRole.admin, True),
    (UserRole.manager, True),
    (UserRole.staff, False),
])
def test_only_admin_and_manager_see_contacts_in_the_list(
    client, db_session, two_shops, act_as, role, sees_contacts
):
    # The contacts exist before Bob lists anything: Alice saves them as the
    # admin of her company, so a staff listing that shows nulls is hiding
    # real values, not values that were never saved (#1628). The name itself
    # stays visible to every role, since the bill composer needs it.
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    act_as(alice)
    _ok(client.put(
        f"/api/sales-persons/{alices_person['id']}", headers=iso._headers(alpha),
        json={"phone": "98765 43210", "email": "alice.seller@example.com"},
    ))
    add_membership(db_session, bob, db_session.get(CompanyProfile, alpha), role)
    db_session.commit()

    act_as(bob)
    listed = _ok(client.get("/api/sales-persons/", headers=iso._headers(alpha)))
    saved = next(p for p in listed if p["id"] == alices_person["id"])
    assert saved["name"] == "Alices Seller"
    assert (saved["phone"], saved["email"]) == (
        ("98765 43210", "alice.seller@example.com") if sees_contacts else (None, None)
    )


# ── Invoice Feed CSV (#1483) ─────────────────────────────────────────────────


def _set_sales_persons(client, on: bool) -> None:
    profile = _ok(client.get("/api/company/"))
    payload = {key: profile[key] for key in ("name", "address", "gst", "phone_number")}
    _ok(client.put("/api/company/", json={**payload, "enable_sales_persons": on}))


def _csv_rows(client) -> list[list[str]]:
    import csv
    import io

    response = client.get("/api/invoices/export")
    assert response.status_code == 200, response.text
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_csv_has_no_sales_person_column_while_the_setting_is_off(client, company, bill_parts):
    ravi = _person(client, "Ravi")
    _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))

    header, *rows = _csv_rows(client)
    assert "Sales person" not in header
    assert header[-1] == "Payment Status"
    assert all(len(row) == len(header) for row in rows)
    assert "Ravi" not in {cell for row in rows for cell in row}


def test_csv_ends_with_the_sales_person_while_the_setting_is_on(client, company, bill_parts):
    _set_sales_persons(client, True)
    ravi = _person(client, "Ravi")
    imran = _person(client, "Imran")
    with_ravi = _ok(_bill(client, bill_parts, sales_person_id=ravi["id"]))
    with_imran = _ok(_bill(client, bill_parts, sales_person_id=imran["id"]))
    without = _ok(_bill(client, bill_parts))
    # A rename shows on the bill, and a removed person's bills keep the name.
    _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "Ravi Kumar"}))
    _ok(client.put(f"/api/sales-persons/{imran['id']}", json={"is_active": False}))

    header, *rows = _csv_rows(client)
    assert header[-2:] == ["Payment Status", "Sales person"]
    by_number = {row[0]: row[-1] for row in rows}
    assert by_number[with_ravi["invoice_number"]] == "Ravi Kumar"
    assert by_number[with_imran["invoice_number"]] == "Imran"
    assert by_number[without["invoice_number"]] == ""
    assert all(len(row) == len(header) for row in rows)

    # A name starting with = (or + - @) must not run as a spreadsheet formula.
    _ok(client.put(f"/api/sales-persons/{ravi['id']}", json={"name": "=HYPERLINK(\"http://x.test\")"}))
    _, *rows = _csv_rows(client)
    by_number = {row[0]: row[-1] for row in rows}
    assert by_number[with_ravi["invoice_number"]] == "'=HYPERLINK(\"http://x.test\")"

    # Turned off again: the file is as before, and nothing was deleted.
    _set_sales_persons(client, False)
    header, *_ = _csv_rows(client)
    assert header[-1] == "Payment Status"


# ── Sales and payment status per sales person (#1457) ───────────────────────


from tests.api.tds_helpers import add_sections, create_ledger as create_tds_ledger, post_voucher, set_company_pan  # noqa: E402


@pytest.fixture
def plain_parts(client, company):
    """A ledger and a no-GST product, so a bill's total is exactly its unit price."""
    ledger = _ok(client.post("/api/ledgers/", json={
        "name": "Counter Customer", "address": "Pune", "gst": "", "phone_number": "9876543210",
    }))["id"]
    product = _ok(client.post("/api/products/", json={
        "sku": "RPT-1", "name": "Plain Widget", "price": 100, "gst_rate": 0, "maintain_inventory": False,
    }))["id"]
    return ledger, product


def _sale(client, parts, price, day, person=None, ledger=None):
    ledger_id, product = parts
    body = {
        "ledger_id": ledger or ledger_id,
        "voucher_type": "sales",
        "invoice_date": day,
        "tax_inclusive": False,
        "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": price}],
    }
    if person is not None:
        body["sales_person_id"] = person
    return _ok(client.post("/api/invoices/", json=body))


def _receipt(client, ledger_id, allocations, amount=None, day="2026-03-20"):
    amount = amount if amount is not None else sum(a["allocated_amount"] for a in allocations)
    return _ok(client.post("/api/payments/", json={
        "ledger_id": ledger_id, "voucher_type": "receipt", "amount": amount,
        "date": f"{day}T12:00:00", "mode": "bank", "invoice_allocations": allocations,
    }))


def _discount_note(client, bill, amount):
    return _ok(client.post("/api/credit-notes/", json={
        "ledger_id": bill["ledger_id"], "invoice_ids": [bill["id"]], "credit_note_type": "discount",
        "items": [{"invoice_id": bill["id"], "invoice_item_id": bill["items"][0]["id"], "discount_amount_inclusive": amount}],
    }), 201)


def _summary(client, **params):
    return _ok(client.get("/api/sales-persons/summary", params=params))


def _row(summary, person_id):
    return next(row for row in summary["rows"] if row["sales_person_id"] == person_id)


def _figures(row):
    return {key: row[key] for key in ("bills", "billed", "credit_notes", "received", "tds", "balance")}


def test_summary_matches_hand_sums_for_part_full_credit_and_cancelled(client, plain_parts):
    ledger, _ = plain_parts
    ravi, sita = _person(client, "Ravi"), _person(client, "Sita")

    # Ravi: 1000 part paid 400, 500 paid in full, 300 with a 100 credit note, 700 cancelled.
    part = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    full = _sale(client, plain_parts, 500, "2026-03-11", ravi["id"])
    credited = _sale(client, plain_parts, 300, "2026-03-12", ravi["id"])
    cancelled = _sale(client, plain_parts, 700, "2026-03-13", ravi["id"])
    _receipt(client, ledger, [{"invoice_id": part["id"], "allocated_amount": 400}, {"invoice_id": full["id"], "allocated_amount": 500}])
    _discount_note(client, credited, 100)
    _ok(client.delete(f"/api/invoices/{cancelled['id']}"))
    # Sita: one unpaid bill.
    _sale(client, plain_parts, 250, "2026-03-14", sita["id"])

    summary = _summary(client)

    assert _figures(_row(summary, ravi["id"])) == {
        "bills": 3, "billed": 1800.0, "credit_notes": 100.0, "received": 900.0, "tds": 0.0, "balance": 800.0,
    }
    assert _figures(_row(summary, sita["id"])) == {
        "bills": 1, "billed": 250.0, "credit_notes": 0.0, "received": 0.0, "tds": 0.0, "balance": 250.0,
    }
    assert _figures(summary["totals"]) == {
        "bills": 4, "billed": 2050.0, "credit_notes": 100.0, "received": 900.0, "tds": 0.0, "balance": 1050.0,
    }

    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))
    by_id = {row["invoice_id"]: row for row in listed["items"]}
    assert set(by_id) == {part["id"], full["id"], credited["id"]}  # the cancelled bill is out
    assert (by_id[part["id"]]["received"], by_id[part["id"]]["balance"], by_id[part["id"]]["payment_status"]) == (400.0, 600.0, "partial")
    assert (by_id[full["id"]]["balance"], by_id[full["id"]]["payment_status"]) == (0.0, "paid")
    assert (by_id[credited["id"]]["credit_notes"], by_id[credited["id"]]["balance"], by_id[credited["id"]]["payment_status"]) == (100.0, 200.0, "unpaid")
    assert by_id[part["id"]]["invoice_number"] == part["invoice_number"]
    assert (by_id[part["id"]]["ledger_id"], by_id[part["id"]]["ledger_name"]) == (ledger, "Counter Customer")
    assert _figures(listed["totals"]) == _figures(_row(summary, ravi["id"]))


def test_tds_is_counted_and_settles_like_cash(client, db_session, plain_parts):
    sections = add_sections(db_session)
    set_company_pan(client, db_session, "AAACM1234M")
    customer = create_tds_ledger(client, "Acme Clients Pvt Ltd", pan="AAACA1234A", party_type="company")
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-05-10", ravi["id"], ledger=customer)
    section = sections["prof"].id
    response = post_voucher(client, customer, 900, [
        {"invoice_id": bill["id"], "allocated_amount": 900, "tds_amount": 100, "tds_section_id": section},
    ], "2026-05-20T10:00:00")
    assert response.status_code == 200, response.text

    row = _row(_summary(client), ravi["id"])
    assert _figures(row) == {"bills": 1, "billed": 1000.0, "credit_notes": 0.0, "received": 900.0, "tds": 100.0, "balance": 0.0}
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))
    assert listed["items"][0]["payment_status"] == "paid"


def test_dates_include_both_ends_and_either_may_be_left_out(client, plain_parts):
    ravi = _person(client, "Ravi")
    for price, day in ((1, "2026-03-09"), (10, "2026-03-10"), (100, "2026-03-15"), (1000, "2026-03-20"), (10000, "2026-03-21")):
        _sale(client, plain_parts, price, day, ravi["id"])

    def billed(**params):
        return _row(_summary(client, **params), ravi["id"])["billed"]

    assert billed(date_from="2026-03-10", date_to="2026-03-20") == 1110.0  # both end days are in
    assert billed(date_from="2026-03-10") == 11110.0
    assert billed(date_to="2026-03-10") == 11.0
    assert billed(date_from="2026-03-15", date_to="2026-03-15") == 100.0
    assert billed() == 11111.0
    assert billed(date_from="2027-01-01") == 0.0

    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"date_from": "2026-03-10", "date_to": "2026-03-20"}))
    assert [row["total_amount"] for row in listed["items"]] == [10.0, 100.0, 1000.0]  # oldest first (#1551)
    assert client.get("/api/sales-persons/summary", params={"date_from": "2026-03-21", "date_to": "2026-03-10"}).status_code == 400


def test_bills_with_no_sales_person_get_their_own_row_and_rows_add_up(client, plain_parts):
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    loose = _sale(client, plain_parts, 40, "2026-03-11")
    _sale(client, plain_parts, 60, "2026-03-12")
    _receipt(client, plain_parts[0], [{"invoice_id": loose["id"], "allocated_amount": 15}])

    summary = _summary(client)
    nobody = _row(summary, None)
    assert nobody["name"] is None
    assert _figures(nobody) == {"bills": 2, "billed": 100.0, "credit_notes": 0.0, "received": 15.0, "tds": 0.0, "balance": 85.0}
    assert sum(row["billed"] for row in summary["rows"]) == summary["totals"]["billed"] == 200.0
    assert sum(row["bills"] for row in summary["rows"]) == summary["totals"]["bills"] == 3

    # No bills at all: the row is still there, at zero.
    assert _figures(_row(_summary(client, date_from="2030-01-01"), None))["bills"] == 0


def test_purchases_are_left_out(client, plain_parts):
    ledger, product = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    _ok(client.post("/api/invoices/", json={
        "ledger_id": ledger, "voucher_type": "purchase", "supplier_invoice_number": "S-1",
        "invoice_date": "2026-03-10", "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 900}],
    }))
    assert _summary(client)["totals"]["billed"] == 100.0


def test_a_deactivated_person_with_bills_still_appears_and_an_idle_one_does_not(client, plain_parts):
    gone, idle, active_idle = _person(client, "Gone"), _person(client, "Idle"), _person(client, "Active Idle")
    _sale(client, plain_parts, 100, "2026-03-10", gone["id"])
    for person in (gone, idle):
        _ok(client.put(f"/api/sales-persons/{person['id']}", json={"is_active": False}))

    summary = _summary(client)
    names = [row["name"] for row in summary["rows"]]
    assert names == ["Active Idle", "Gone", None]
    assert _row(summary, gone["id"])["is_active"] is False
    assert _row(summary, gone["id"])["billed"] == 100.0
    assert _row(summary, active_idle["id"])["bills"] == 0
    # Outside the bill's date the deactivated person has nothing to show.
    assert "Gone" not in [row["name"] for row in _summary(client, date_from="2027-01-01")["rows"]]
    listed = _ok(client.get(f"/api/sales-persons/{gone['id']}/invoices"))
    assert (listed["is_active"], listed["total"]) == (False, 1)


def test_totals_cover_the_whole_set_and_pages_split_it(client, plain_parts):
    ravi = _person(client, "Ravi")
    for index in range(5):
        _sale(client, plain_parts, 10 * (index + 1), f"2026-03-1{index}", ravi["id"])

    first = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"page": 1, "page_size": 2}))
    last = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices", params={"page": 3, "page_size": 2}))
    assert (first["total"], first["total_pages"], len(first["items"]), len(last["items"])) == (5, 3, 2, 1)
    assert [row["total_amount"] for row in first["items"]] == [10.0, 20.0]
    assert [row["total_amount"] for row in last["items"]] == [50.0]
    assert first["totals"] == last["totals"]
    assert first["totals"]["billed"] == 150.0 and first["totals"]["bills"] == 5


def test_an_unknown_person_is_a_404(client, company):
    assert client.get("/api/sales-persons/99999/invoices").status_code == 404


def test_a_payment_made_with_post_payments_shows_here_and_on_the_ledger_statement(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    assert _row(_summary(client), ravi["id"])["received"] == 0.0

    receipt = _receipt(client, ledger, [{"invoice_id": bill["id"], "allocated_amount": 250}])

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (250.0, 750.0)
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]
    assert (listed["received"], listed["balance"], listed["payment_status"]) == (250.0, 750.0, "partial")

    entries = _ok(client.get(f"/api/ledgers/{ledger}/statement", params={"from_date": "2026-01-01", "to_date": "2026-12-31"}))["entries"]
    payment = next(entry for entry in entries if entry["entry_type"] == "payment" and entry["entry_id"] == receipt["id"])
    assert payment["invoice_allocations"][0]["invoice_id"] == bill["id"]
    assert payment["invoice_allocations"][0]["allocated_amount"] == 250


def test_a_receipt_on_account_does_not_mark_a_bill_paid(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _receipt(client, ledger, [], amount=1000)

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (0.0, 1000.0)
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]["payment_status"] == "unpaid"


def test_another_companys_sales_data_never_appears(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    ledger, product = parts
    in_alpha, in_beta = iso._headers(alpha), iso._headers(beta)

    act_as(alice)
    bill = _ok(client.post("/api/invoices/", headers=in_alpha, json={
        "ledger_id": ledger, "voucher_type": "sales", "sales_person_id": alices_person["id"],
        "invoice_date": date.today().isoformat(), "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }))

    mine = _ok(client.get("/api/sales-persons/summary", headers=in_alpha))
    assert [row["name"] for row in mine["rows"]] == ["Alices Seller", None]
    assert mine["totals"]["bills"] == 1

    act_as(bob)
    theirs = _ok(client.get("/api/sales-persons/summary", headers=in_beta))
    assert [row["name"] for row in theirs["rows"]] == ["Bobs Seller", None]
    assert theirs["totals"] == {"bills": 0, "billed": 0.0, "credit_notes": 0.0, "received": 0.0, "tds": 0.0, "balance": 0.0}
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices", headers=in_beta).status_code == 404
    assert _ok(client.get(f"/api/sales-persons/{bobs_person['id']}/invoices", headers=in_beta))["items"] == []
    assert bill["id"] not in [row["invoice_id"] for row in _ok(client.get(f"/api/sales-persons/{bobs_person['id']}/invoices", headers=in_beta))["items"]]


def test_a_cancelled_bill_counts_again_once_restored(client, plain_parts):
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _ok(client.delete(f"/api/invoices/{bill['id']}"))
    assert _row(_summary(client), ravi["id"])["bills"] == 0
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["total"] == 0

    _ok(client.post(f"/api/invoices/{bill['id']}/restore"))

    row = _row(_summary(client), ravi["id"])
    assert (row["bills"], row["billed"], row["balance"]) == (1, 1000.0, 1000.0)
    assert _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["total"] == 1


def test_a_deleted_receipt_no_longer_counts_as_received(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    receipt = _receipt(client, ledger, [{"invoice_id": bill["id"], "allocated_amount": 400}])
    assert _row(_summary(client), ravi["id"])["received"] == 400.0

    _ok(client.delete(f"/api/payments/{receipt['id']}"))

    row = _row(_summary(client), ravi["id"])
    assert (row["received"], row["balance"]) == (0.0, 1000.0)
    listed = _ok(client.get(f"/api/sales-persons/{ravi['id']}/invoices"))["items"][0]
    assert (listed["received"], listed["payment_status"]) == (0.0, "unpaid")


def test_the_report_queries_do_not_load_the_logo_copy_saved_on_each_bill(client, db_session, company, plain_parts):
    from sqlalchemy import event, inspect

    from src.services.sales_persons import person_invoices, summary_rows

    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    row = db_session.get(Invoice, bill["id"])
    row.company_logo_data = "x" * 1000
    db_session.commit()
    person = db_session.get(SalesPerson, ravi["id"])
    company_id = person.company_id

    loaded: list[Invoice] = []

    def remember(target, context):
        loaded.append(target)

    event.listen(Invoice, "load", remember)
    try:
        for run in (
            lambda: summary_rows(db_session, company_id, None, None),
            lambda: person_invoices(db_session, company_id, person, None, None, 1, 10),
        ):
            db_session.expunge_all()
            person = db_session.get(SalesPerson, ravi["id"])
            loaded.clear()
            run()
            assert loaded
            assert all("company_logo_data" in inspect(o).unloaded for o in loaded)
    finally:
        event.remove(Invoice, "load", remember)


# ── The bills with no sales person (#1484) ───────────────────────────────────


def test_none_lists_exactly_the_bills_the_no_sales_person_row_counts(client, plain_parts):
    ledger, _ = plain_parts
    ravi = _person(client, "Ravi")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    older = _sale(client, plain_parts, 40, "2026-03-11")
    newer = _sale(client, plain_parts, 60, "2026-03-12")
    cancelled = _sale(client, plain_parts, 70, "2026-03-12")
    _ok(client.delete(f"/api/invoices/{cancelled['id']}"))
    _receipt(client, ledger, [{"invoice_id": older["id"], "allocated_amount": 15}])

    listed = _ok(client.get("/api/sales-persons/none/invoices"))
    assert (listed["sales_person_id"], listed["name"], listed["is_active"]) == (None, None, None)
    assert [row["invoice_id"] for row in listed["items"]] == [older["id"], newer["id"]]
    assert [row["payment_status"] for row in listed["items"]] == ["partial", "unpaid"]
    assert _figures(listed["totals"]) == _figures(_row(_summary(client), None))
    assert _figures(listed["totals"]) == {"bills": 2, "billed": 100.0, "credit_notes": 0.0, "received": 15.0, "tds": 0.0, "balance": 85.0}


def test_none_takes_the_same_dates_and_pages_as_a_person(client, plain_parts):
    for index in range(3):
        _sale(client, plain_parts, 10 * (index + 1), f"2026-03-1{index}")

    in_range = _ok(client.get("/api/sales-persons/none/invoices", params={"date_from": "2026-03-11", "date_to": "2026-03-12"}))
    assert [row["total_amount"] for row in in_range["items"]] == [20.0, 30.0]
    second = _ok(client.get("/api/sales-persons/none/invoices", params={"page": 2, "page_size": 2}))
    assert (second["total"], second["total_pages"], len(second["items"]), second["totals"]["bills"]) == (3, 2, 1, 3)
    reversed_range = client.get("/api/sales-persons/none/invoices", params={"date_from": "2026-03-12", "date_to": "2026-03-11"})
    assert reversed_range.status_code == 400


def test_none_never_shows_another_companys_bills(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    ledger, product = parts

    act_as(alice)
    bill = _ok(client.post("/api/invoices/", headers=iso._headers(alpha), json={
        "ledger_id": ledger, "voucher_type": "sales",
        "invoice_date": date.today().isoformat(), "tax_inclusive": False, "apply_round_off": False,
        "items": [{"product_id": product, "quantity": 1, "unit_price": 100}],
    }))
    assert [row["invoice_id"] for row in _ok(client.get("/api/sales-persons/none/invoices", headers=iso._headers(alpha)))["items"]] == [bill["id"]]

    act_as(bob)
    theirs = _ok(client.get("/api/sales-persons/none/invoices", headers=iso._headers(beta)))
    assert (theirs["items"], theirs["total"]) == ([], 0)


# ── All / Paid / Unpaid and oldest first (#1551) ─────────────────────────────


@pytest.fixture
def mixed_bills(client, plain_parts):
    """Ravi: unpaid, part paid, paid in cash, paid by a credit note. Sita: one paid bill.
    Farah: active, no bills. One part-paid bill with no sales person."""
    ledger, _ = plain_parts
    ravi, sita, farah = _person(client, "Ravi"), _person(client, "Sita"), _person(client, "Farah")
    unpaid = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    part = _sale(client, plain_parts, 500, "2026-03-11", ravi["id"])
    cash = _sale(client, plain_parts, 300, "2026-03-12", ravi["id"])
    credited = _sale(client, plain_parts, 200, "2026-03-13", ravi["id"])
    sitas = _sale(client, plain_parts, 80, "2026-03-14", sita["id"])
    loose = _sale(client, plain_parts, 60, "2026-03-15")
    _receipt(client, ledger, [
        {"invoice_id": part["id"], "allocated_amount": 100},
        {"invoice_id": cash["id"], "allocated_amount": 300},
        {"invoice_id": sitas["id"], "allocated_amount": 80},
        {"invoice_id": loose["id"], "allocated_amount": 10},
    ])
    _discount_note(client, credited, 200)
    return {
        "ravi": ravi, "sita": sita, "farah": farah,
        "unpaid": unpaid, "part": part, "cash": cash, "credited": credited, "sitas": sitas, "loose": loose,
    }


def _listed(client, person, **params):
    return _ok(client.get(f"/api/sales-persons/{person}/invoices", params=params))


def test_paid_and_unpaid_use_the_bill_lists_status_and_add_up_to_all(client, mixed_bills):
    ravi = mixed_bills["ravi"]["id"]
    every = _summary(client)
    paid = _summary(client, status="paid")
    unpaid = _summary(client, status="unpaid")

    # A bill settled by a credit note is paid, as on the bill list and Dues.
    assert _figures(_row(paid, ravi)) == {
        "bills": 2, "billed": 500.0, "credit_notes": 200.0, "received": 300.0, "tds": 0.0, "balance": 0.0,
    }
    # Unpaid is everything still due, part paid included.
    assert _figures(_row(unpaid, ravi)) == {
        "bills": 2, "billed": 1500.0, "credit_notes": 0.0, "received": 100.0, "tds": 0.0, "balance": 1400.0,
    }
    assert _figures(_row(unpaid, None))["bills"] == 1
    assert _figures(_row(paid, None))["bills"] == 0

    for key in ("bills", "billed", "credit_notes", "received", "tds", "balance"):
        assert paid["totals"][key] + unpaid["totals"][key] == pytest.approx(every["totals"][key])
        for row in every["rows"]:
            person = row["sales_person_id"]
            assert _row(paid, person)[key] + _row(unpaid, person)[key] == pytest.approx(row[key])


def test_every_listed_person_stays_listed_at_zero_under_a_filter(client, mixed_bills):
    names = [row["name"] for row in _summary(client)["rows"]]
    assert names == ["Farah", "Ravi", "Sita", None]
    unpaid = _summary(client, status="unpaid")
    assert [row["name"] for row in unpaid["rows"]] == names
    assert _figures(_row(unpaid, mixed_bills["sita"]["id"])) == {
        "bills": 0, "billed": 0.0, "credit_notes": 0.0, "received": 0.0, "tds": 0.0, "balance": 0.0,
    }
    assert _row(unpaid, mixed_bills["farah"]["id"])["bills"] == 0


def test_a_removed_person_with_bills_in_the_range_keeps_their_row_under_a_filter(client, mixed_bills):
    sita = mixed_bills["sita"]["id"]
    _ok(client.put(f"/api/sales-persons/{sita}", json={"is_active": False}))
    assert _row(_summary(client, status="unpaid"), sita)["bills"] == 0
    assert _row(_summary(client, status="paid"), sita)["bills"] == 1


def test_one_persons_bills_rows_totals_and_pages_follow_the_filter(client, mixed_bills):
    ravi = mixed_bills["ravi"]["id"]
    unpaid = _listed(client, ravi, status="unpaid")
    assert [row["invoice_id"] for row in unpaid["items"]] == [mixed_bills["unpaid"]["id"], mixed_bills["part"]["id"]]
    assert [row["payment_status"] for row in unpaid["items"]] == ["unpaid", "partial"]
    assert (unpaid["total"], unpaid["total_pages"]) == (2, 1)
    assert _figures(unpaid["totals"]) == _figures(_row(_summary(client, status="unpaid"), ravi))

    paid = _listed(client, ravi, status="paid", page=2, page_size=1)
    assert [row["invoice_id"] for row in paid["items"]] == [mixed_bills["credited"]["id"]]
    assert (paid["total"], paid["total_pages"], paid["totals"]["bills"]) == (2, 2, 2)

    every = _listed(client, ravi)
    assert every["total"] == unpaid["total"] + paid["total"] == 4
    assert every["totals"]["balance"] == unpaid["totals"]["balance"] + paid["totals"]["balance"]


def test_the_no_sales_person_bills_follow_the_filter(client, mixed_bills):
    assert [row["invoice_id"] for row in _listed(client, "none", status="unpaid")["items"]] == [mixed_bills["loose"]["id"]]
    nothing = _listed(client, "none", status="paid")
    assert (nothing["items"], nothing["total"], nothing["total_pages"], nothing["totals"]["bills"]) == ([], 0, 1, 0)


def test_an_unknown_status_is_refused(client, company):
    assert client.get("/api/sales-persons/summary", params={"status": "part"}).status_code == 422
    assert client.get("/api/sales-persons/none/invoices", params={"status": "PAID"}).status_code == 422


def test_bills_are_oldest_first_and_the_same_day_by_bill_number(client, db_session, plain_parts):
    ravi = _person(client, "Ravi")
    late = _sale(client, plain_parts, 1, "2026-03-12", ravi["id"])
    tenth = _sale(client, plain_parts, 2, "2026-03-11", ravi["id"])
    ninth = _sale(client, plain_parts, 3, "2026-03-11", ravi["id"])
    early = _sale(client, plain_parts, 4, "2026-03-10", ravi["id"])
    # Made in a different order from their numbers, and INV-10 sorts before INV-9 as text.
    for bill, number in ((tenth, "INV-10"), (ninth, "INV-9")):
        db_session.get(Invoice, bill["id"]).invoice_number = number
    db_session.commit()

    order = [row["invoice_id"] for row in _listed(client, ravi["id"])["items"]]
    assert order == [early["id"], ninth["id"], tenth["id"], late["id"]]


def test_bill_number_key_reads_numbers_as_numbers():
    from src.services.sales_persons import bill_number_key

    numbers = ["INV-2026-10", "inv-2026-009", "INV-2026-9A", None, "INV-2026-1", "B/2026/2"]
    assert sorted(numbers, key=bill_number_key) == [None, "B/2026/2", "INV-2026-1", "inv-2026-009", "INV-2026-9A", "INV-2026-10"]


# ── Export CSV (#1551) ───────────────────────────────────────────────────────


import csv as _csv  # noqa: E402
import io as _io  # noqa: E402


def _download(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/csv")
    assert response.content.startswith(b"\xef\xbb\xbf")  # the BOM Excel needs for ₹ and Indian names
    return list(_csv.reader(_io.StringIO(response.content.decode("utf-8-sig"))))


def _filename(response) -> str:
    return response.headers["content-disposition"].split('filename="')[1].rstrip('"')


def test_summary_csv_has_the_screens_rows_and_totals(client, mixed_bills):
    ravi = mixed_bills["ravi"]["id"]
    _ok(client.put(f"/api/sales-persons/{mixed_bills['sita']['id']}", json={"is_active": False}))
    params = {"date_from": "2026-03-01", "date_to": "2026-03-31", "status": "unpaid"}
    response = client.get("/api/sales-persons/summary/export", params=params)
    header, *rows = _download(response)

    assert header == ["Sales person", "Bills", "Billed", "Credit notes", "Received", "TDS", "Still due"]
    # Active, removed, then no sales person, then Total: the page's order.
    assert [row[0] for row in rows] == ["Farah", "Ravi", "Sita (removed)", "No sales person", "Total"]
    assert rows[1] == ["Ravi", "2", "1500.00", "0.00", "100.00", "0.00", "1400.00"]
    assert rows[2] == ["Sita (removed)", "0", "0.00", "0.00", "0.00", "0.00", "0.00"]
    screen = _summary(client, **params)
    assert rows[-1] == ["Total", str(screen["totals"]["bills"]), *(f"{screen['totals'][k]:.2f}" for k in ("billed", "credit_notes", "received", "tds", "balance"))]
    assert _row(screen, ravi)["balance"] == 1400.0
    assert _filename(response) == "sales_by_person_2026-03-01_2026-03-31_unpaid.csv"


def test_bills_csv_is_every_page_oldest_first_with_the_screens_totals(client, mixed_bills):
    ravi = mixed_bills["ravi"]
    response = client.get(f"/api/sales-persons/{ravi['id']}/invoices/export", params={"date_from": "2026-03-01", "date_to": "2026-03-31"})
    header, *rows = _download(response)

    assert header == ["Bill number", "Date", "Customer", "Amount", "Credit notes", "Received", "TDS", "Still due", "Status"]
    bills, total = rows[:-1], rows[-1]
    assert [row[0] for row in bills] == [mixed_bills[key]["invoice_number"] for key in ("unpaid", "part", "cash", "credited")]
    assert bills[0] == [mixed_bills["unpaid"]["invoice_number"], "2026-03-10", "Counter Customer", "1000.00", "0.00", "0.00", "0.00", "1000.00", "Unpaid"]
    assert [row[8] for row in bills] == ["Unpaid", "Part paid", "Paid", "Paid"]
    assert bills[3][4] == "200.00"  # the credit note
    screen = _listed(client, ravi["id"], date_from="2026-03-01", date_to="2026-03-31", page_size=1)["totals"]
    assert total == ["Total · 4 bills", "", "", *(f"{screen[k]:.2f}" for k in ("billed", "credit_notes", "received", "tds", "balance")), ""]
    assert _filename(response) == "sales_report_ravi_2026-03-01_2026-03-31.csv"


def test_bills_csv_follows_the_filter_and_lists_more_than_one_page(client, plain_parts):
    ravi = _person(client, "Ravi")
    for index in range(55):
        _sale(client, plain_parts, 10, f"2026-03-{1 + index % 28:02d}", ravi["id"])
    rows = _download(client.get(f"/api/sales-persons/{ravi['id']}/invoices/export"))
    assert len(rows) == 1 + 55 + 1
    assert [row[1] for row in rows[1:-1]] == sorted(row[1] for row in rows[1:-1])
    paid = _download(client.get(f"/api/sales-persons/{ravi['id']}/invoices/export", params={"status": "paid"}))
    assert paid[1:] == [["Total · 0 bills", "", "", "0.00", "0.00", "0.00", "0.00", "0.00", ""]]


def test_no_sales_person_csv(client, mixed_bills):
    response = client.get("/api/sales-persons/none/invoices/export", params={"status": "unpaid", "date_from": "2026-03-01", "date_to": "2026-03-31"})
    _, bill, total = _download(response)
    assert bill[0] == mixed_bills["loose"]["invoice_number"] and bill[8] == "Part paid"
    assert total[0] == "Total · 1 bill"
    assert _filename(response) == "sales_report_no_sales_person_2026-03-01_2026-03-31_unpaid.csv"


def test_a_name_starting_with_a_formula_character_is_not_run(client, db_session, plain_parts):
    ledger, _ = plain_parts
    sneaky = _person(client, "=HYPERLINK(\"x\")")
    bill = _sale(client, plain_parts, 100, "2026-03-10", sneaky["id"])
    row = db_session.get(Invoice, bill["id"])
    row.ledger_name = "@SUM(A1)"
    row.invoice_number = "-1"
    db_session.commit()

    summary = _download(client.get("/api/sales-persons/summary/export"))
    assert summary[1][0] == "'=HYPERLINK(\"x\")"
    _, line, _ = _download(client.get(f"/api/sales-persons/{sneaky['id']}/invoices/export"))
    assert (line[0], line[2]) == ("'-1", "'@SUM(A1)")


def test_indian_language_names_survive_and_the_file_name_stays_ascii(client, plain_parts):
    ravi = _person(client, "रवि कुमार")
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    summary = _download(client.get("/api/sales-persons/summary/export"))
    assert summary[1][0] == "रवि कुमार"
    response = client.get(f"/api/sales-persons/{ravi['id']}/invoices/export", params={"date_from": "2026-03-01", "date_to": "2026-03-31"})
    assert _filename(response) == "sales_report_sales_person_2026-03-01_2026-03-31.csv"


def test_csv_refuses_what_the_report_refuses(client, company):
    assert client.get("/api/sales-persons/99999/invoices/export").status_code == 404
    assert client.get("/api/sales-persons/summary/export", params={"status": "part"}).status_code == 422
    assert client.get("/api/sales-persons/none/invoices/export", params={"date_from": "2026-03-12", "date_to": "2026-03-11"}).status_code == 400


@pytest.mark.parametrize("role", [UserRole.admin, UserRole.manager, UserRole.staff])
def test_anyone_who_can_see_the_report_can_download_it(client, db_session, two_shops, act_as, role):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    add_membership(db_session, bob, db_session.get(CompanyProfile, alpha), role)
    db_session.commit()
    act_as(bob)
    headers = iso._headers(alpha)
    assert client.get("/api/sales-persons/summary", headers=headers).status_code == 200
    assert client.get("/api/sales-persons/summary/export", headers=headers).status_code == 200
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices/export", headers=headers).status_code == 200
    assert client.get("/api/sales-persons/none/invoices/export", headers=headers).status_code == 200


def test_another_companys_report_cannot_be_downloaded(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    act_as(bob)
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices/export", headers=iso._headers(beta)).status_code == 404
    assert client.get("/api/sales-persons/summary/export", headers=iso._headers(alpha)).status_code in (403, 404)
    names = [row[0] for row in _download(client.get("/api/sales-persons/summary/export", headers=iso._headers(beta)))]
    assert names == ["Sales person", "Bobs Seller", "No sales person", "Total"]


def test_bills_settled_by_tds_or_over_paid_are_paid_not_unpaid(client, db_session, plain_parts):
    sections = add_sections(db_session)
    set_company_pan(client, db_session, "AAACM1234M")
    customer = create_tds_ledger(client, "Acme Clients Pvt Ltd", pan="AAACA1234A", party_type="company")
    ravi = _person(client, "Ravi")
    by_tds = _sale(client, plain_parts, 1000, "2026-05-10", ravi["id"], ledger=customer)
    over_paid = _sale(client, plain_parts, 300, "2026-05-11", ravi["id"])
    still_due = _sale(client, plain_parts, 500, "2026-05-12", ravi["id"])
    response = post_voucher(client, customer, 900, [
        {"invoice_id": by_tds["id"], "allocated_amount": 900, "tds_amount": 100, "tds_section_id": sections["prof"].id},
    ], "2026-05-20T10:00:00")
    assert response.status_code == 200, response.text
    # Paid in full, then a credit note on top: more settled than billed.
    _receipt(client, plain_parts[0], [{"invoice_id": over_paid["id"], "allocated_amount": 300}])
    _discount_note(client, over_paid, 50)

    paid = _listed(client, ravi["id"], status="paid")
    assert [row["invoice_id"] for row in paid["items"]] == [by_tds["id"], over_paid["id"]]
    assert [row["balance"] for row in paid["items"]] == [0.0, 0.0]
    assert (paid["items"][0]["tds"], paid["items"][1]["credit_notes"]) == (100.0, 50.0)
    unpaid = _listed(client, ravi["id"], status="unpaid")
    assert [row["invoice_id"] for row in unpaid["items"]] == [still_due["id"]]
    assert (_row(_summary(client, status="paid"), ravi["id"])["bills"], _row(_summary(client, status="unpaid"), ravi["id"])["bills"]) == (2, 1)


# ── Export PDF (#1551) ───────────────────────────────────────────────────────


def _pdf(response):
    from io import BytesIO

    from pypdf import PdfReader

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF")
    reader = PdfReader(BytesIO(response.content))
    return reader, [" ".join(page.extract_text().split()) for page in reader.pages]


def _rupees(value: float) -> str:
    from src.core.currency import format_inr

    return format_inr(value)


def test_bills_pdf_has_the_header_filter_box_figures_and_total(client, mixed_bills):
    ravi = mixed_bills["ravi"]
    params = {"date_from": "2026-03-01", "date_to": "2026-03-31"}
    response = client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf", params=params)
    reader, pages = _pdf(response)
    text = " ".join(pages)

    assert len(pages) == 1
    assert _filename(response) == "sales-report-ravi-2026-03-01-to-2026-03-31.pdf"
    assert reader.metadata.title == "Sales report: Ravi"
    for expected in ("Issued by", "Sales report", "Ravi", "01 Mar 2026 – 31 Mar 2026", "SHOWING", "All bills",
                     "Every bill, paid or not.", "MADE ON", "Billed", "Received", "Still due"):
        assert expected.lower() in text.lower(), expected
    # Oldest first, with the statuses in words.
    numbers = [mixed_bills[key]["invoice_number"] for key in ("unpaid", "part", "cash", "credited")]
    positions = [text.index(number) for number in numbers]
    assert positions == sorted(positions)
    assert "Part paid" in text and "Unpaid" in text and "Paid" in text
    assert "Total · 4 bills" in text
    assert "Page 1 of 1" in text
    # A credit note exists, so its column shows; nobody paid TDS, so that column is left off.
    assert "CREDIT NOTES" in text and "TDS" not in text.replace("No TDS on these bills.", "")
    assert "No TDS on these bills." in text
    assert "Counter Customer" in text
    # The sales person does not get the customer's phone or address.
    assert "9876543210" not in text and "Pune" not in text


def test_pdf_totals_are_the_screens_and_the_csvs(client, mixed_bills):
    ravi = mixed_bills["ravi"]
    params = {"date_from": "2026-03-01", "date_to": "2026-03-31"}
    _, pages = _pdf(client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf", params=params))
    text = " ".join(pages)
    screen = _listed(client, ravi["id"], **params)["totals"]
    csv_total = _download(client.get(f"/api/sales-persons/{ravi['id']}/invoices/export", params=params))[-1]

    assert csv_total[3:8] == [f"{screen[k]:.2f}" for k in ("billed", "credit_notes", "received", "tds", "balance")]
    total_line = text[text.index("Total · 4 bills"):]
    for key in ("billed", "credit_notes", "received", "balance"):
        assert _rupees(screen[key]) in total_line
    # The three figures at the top equal the Total row.
    for key in ("billed", "received", "balance"):
        assert text.count(_rupees(screen[key])) >= 2


def test_bills_pdf_follows_the_chip(client, mixed_bills):
    ravi = mixed_bills["ravi"]["id"]
    params = {"date_from": "2026-03-01", "date_to": "2026-03-31"}
    response = client.get(f"/api/sales-persons/{ravi}/invoices/pdf", params={**params, "status": "unpaid"})
    text = " ".join(_pdf(response)[1])
    assert _filename(response) == "sales-report-ravi-2026-03-01-to-2026-03-31-unpaid.pdf"
    assert "Unpaid bills only" in text and "including part-paid ones" in text
    assert "Total · 2 bills" in text
    assert mixed_bills["unpaid"]["invoice_number"] in text and mixed_bills["part"]["invoice_number"] in text
    assert mixed_bills["cash"]["invoice_number"] not in text and mixed_bills["credited"]["invoice_number"] not in text
    # Nothing in these two bills is a credit note, so that column goes too.
    assert "No credit notes or TDS on these bills." in text

    paid = " ".join(_pdf(client.get(f"/api/sales-persons/{ravi}/invoices/pdf", params={**params, "status": "paid"}))[1])
    assert "Paid bills only" in paid and "Total · 2 bills" in paid
    assert mixed_bills["cash"]["invoice_number"] in paid


def test_bills_pdf_with_no_bills_keeps_the_header_and_zero_figures(client, mixed_bills):
    farah = mixed_bills["farah"]["id"]
    _, pages = _pdf(client.get(f"/api/sales-persons/{farah}/invoices/pdf", params={"date_from": "2026-03-01", "date_to": "2026-03-31"}))
    text = " ".join(pages)
    assert "Farah" in text and "No bills in this period" in text
    assert text.count("₹0.00") == 3
    assert "Total" not in text.replace("Totals", "")


def test_pdf_shows_the_credit_notes_column_when_there_is_one(client, plain_parts):
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _discount_note(client, bill, 100)
    text = " ".join(_pdf(client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf"))[1])
    assert "CREDIT NOTES" in text and "TDS" not in text.replace("No TDS on these bills.", "")


def test_a_long_list_flows_to_more_pages_with_the_headings_repeated(client, plain_parts):
    ravi = _person(client, "Ravi")
    for index in range(70):
        _sale(client, plain_parts, 10 + index, f"2026-03-{1 + index % 28:02d}", ravi["id"])
    reader, pages = _pdf(client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf"))

    assert len(pages) >= 2
    for number, text in enumerate(pages, start=1):
        assert f"Page {number} of {len(pages)}" in text
        assert "BILL NUMBER" in text and "STILL DUE" in text  # the headings, on every page
    assert "Total · 70 bills" in pages[-1] and "Total · 70 bills" not in " ".join(pages[:-1])
    assert " ".join(pages).count("Counter Customer") == 70
    for page in reader.pages:  # A4, portrait
        assert (round(float(page.mediabox.width)), round(float(page.mediabox.height))) == (595, 842)


def test_summary_pdf_is_one_row_per_person_in_the_pages_order(client, mixed_bills):
    _ok(client.put(f"/api/sales-persons/{mixed_bills['sita']['id']}", json={"is_active": False}))
    params = {"date_from": "2026-03-01", "date_to": "2026-03-31", "status": "unpaid"}
    response = client.get("/api/sales-persons/summary/pdf", params=params)
    _, pages = _pdf(response)
    text = " ".join(pages)

    assert _filename(response) == "sales-report-all-sales-persons-2026-03-01-to-2026-03-31-unpaid.pdf"
    assert "All sales persons" in text and "Unpaid bills only" in text
    assert "One row for each active sales person, and the bills with no sales person." in text
    order = [text.index(name) for name in ("Farah", "Ravi", "Sita (removed)", "No sales person")]
    assert order == sorted(order)
    assert "Farah 0 ₹0.00" in text  # an active person with nothing stays listed with zeros
    screen = _summary(client, **params)["totals"]
    total_line = text[text.index("Total "):]
    for key in ("billed", "received", "balance"):
        assert _rupees(screen[key]) in total_line
    assert f"Total {screen['bills']} " in total_line


def test_no_sales_person_pdf(client, mixed_bills):
    response = client.get("/api/sales-persons/none/invoices/pdf", params={"status": "unpaid", "date_from": "2026-03-01", "date_to": "2026-03-31"})
    _, pages = _pdf(response)
    text = " ".join(pages)
    assert _filename(response) == "sales-report-no-sales-person-2026-03-01-to-2026-03-31-unpaid.pdf"
    assert "No sales person" in text and mixed_bills["loose"]["invoice_number"] in text and "Total · 1 bill" in text


def test_pdf_handles_indian_names_and_markup_in_names(client, db_session, plain_parts):
    ravi = _person(client, "रवि कुमार")
    bill = _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    db_session.get(Invoice, bill["id"]).ledger_name = "<b>Shop</b> \"Co\" & Sons"
    db_session.commit()
    response = client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf", params={"date_from": "2026-03-01", "date_to": "2026-03-31"})
    _, pages = _pdf(response)
    assert "<b>Shop</b>" in " ".join(pages) and "& Sons" in " ".join(pages)
    assert _filename(response) == "sales-report-sales-person-2026-03-01-to-2026-03-31.pdf"
    assert 'Page 1 of 1' in " ".join(pages)


def test_a_name_with_style_markup_cannot_break_out_of_the_pdfs_style_block(client, plain_parts):
    """The person's name is in the page footer, a CSS string inside <style>: `<` must not end it (#1587)."""
    evil = "Ravi</style><h1>INJECTED BODY</h1><style>"
    ravi = _person(client, evil)
    _sale(client, plain_parts, 100, "2026-03-10", ravi["id"])
    _, pages = _pdf(client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf", params={"date_from": "2026-03-01", "date_to": "2026-03-31"}))
    text = " ".join(pages)
    # The name shows once as the heading and once in the footer, as plain text, and nothing was injected.
    assert text.count(evil) == 2
    assert "INJECTED BODY" not in text.replace(evil, "")


def test_the_pdf_html_escapes_markup_in_every_css_string():
    from src.services.sales_report_pdf import build_sales_report_html

    totals = {"bills": 0, "billed": 0, "credit_notes": 0, "received": 0, "tds": 0, "balance": 0}
    html = build_sales_report_html(None, who="A</style><h1>X</h1>", date_from=None, date_to=None, status="all", totals=totals, items=[])
    style = html.split("<style>")[1].split("</style>")[0]
    assert html.count("</style>") == 1 and "<" not in style and ">" not in style
    assert "\\3c /style\\3e " in style
    assert "<h1>X</h1>" not in html  # only the escaped copies, in the heading and <title>


def test_the_pdfs_made_on_date_is_the_indian_date(monkeypatch):
    from datetime import datetime, timezone

    from src.services import sales_report_pdf

    totals = {"bills": 0, "billed": 0, "credit_notes": 0, "received": 0, "tds": 0, "balance": 0}
    # 20:00 UTC on 7 December is 01:30 on 8 December in India.
    monkeypatch.setattr(sales_report_pdf, "_now_utc", lambda: datetime(2026, 12, 7, 20, 0, tzinfo=timezone.utc))
    html = sales_report_pdf.build_sales_report_html(None, who="Ravi", date_from=None, date_to=None, status="all", totals=totals, items=[])
    assert "<h4>08 Dec 2026</h4>" in html
    assert "Generated on 08 Dec 2026 01:30 IST" in html


def test_a_company_that_prints_on_thermal_paper_still_gets_an_a4_report(client, db_session, mixed_bills):
    db_session.query(CompanyProfile).update({"default_pdf_paper": "thermal80"})
    db_session.commit()
    reader, _ = _pdf(client.get(f"/api/sales-persons/{mixed_bills['ravi']['id']}/invoices/pdf"))
    page = reader.pages[0]
    assert (round(float(page.mediabox.width)), round(float(page.mediabox.height))) == (595, 842)
    assert client.get("/api/sales-persons/summary/pdf", params={"paper": "thermal80"}).status_code == 422


def test_pdf_refuses_what_the_report_refuses(client, company):
    assert client.get("/api/sales-persons/99999/invoices/pdf").status_code == 404
    assert client.get("/api/sales-persons/summary/pdf", params={"status": "part"}).status_code == 422
    assert client.get("/api/sales-persons/none/invoices/pdf", params={"date_from": "2026-03-12", "date_to": "2026-03-11"}).status_code == 400


@pytest.mark.parametrize("role", [UserRole.admin, UserRole.manager, UserRole.staff])
def test_anyone_who_can_see_the_report_can_download_the_pdf(client, db_session, two_shops, act_as, role):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    add_membership(db_session, bob, db_session.get(CompanyProfile, alpha), role)
    db_session.commit()
    act_as(bob)
    headers = iso._headers(alpha)
    assert client.get("/api/sales-persons/summary/pdf", headers=headers).status_code == 200
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices/pdf", headers=headers).status_code == 200
    assert client.get("/api/sales-persons/none/invoices/pdf", headers=headers).status_code == 200


def test_another_companys_report_cannot_be_downloaded_as_pdf(client, two_shops, act_as):
    alice, bob, alpha, beta, parts, alices_person, bobs_person = two_shops
    act_as(bob)
    assert client.get(f"/api/sales-persons/{alices_person['id']}/invoices/pdf", headers=iso._headers(beta)).status_code == 404
    text = " ".join(_pdf(client.get("/api/sales-persons/summary/pdf", headers=iso._headers(beta)))[1])
    assert "Bobs Seller" in text and "Alices Seller" not in text



def test_an_a5_report_fits_nine_columns_and_is_a5(client, plain_parts):
    ravi = _person(client, "Ravi")
    bill = _sale(client, plain_parts, 1000, "2026-03-10", ravi["id"])
    _discount_note(client, bill, 100)
    reader, pages = _pdf(client.get(f"/api/sales-persons/{ravi['id']}/invoices/pdf", params={"paper": "a5"}))
    assert (round(float(reader.pages[0].mediabox.width)), round(float(reader.pages[0].mediabox.height))) == (420, 595)
    assert "Total · 1 bill" in pages[0]
