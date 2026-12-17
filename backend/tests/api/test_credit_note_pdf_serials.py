"""The credit note PDF names the units that came back (#1799).

The bill prints "IMEI/SN: ..." under a serial-tracked item; the note that
reverses it has to say which unit was returned. Both the app download and the
share page render through ``build_credit_note_html``.
"""
from src.models.credit_note import CreditNote
from src.models.product_serial import ProductSerial
from src.services.share_documents import build_credit_note_html, render_credit_note_pdf
from tests.api.test_serials import (  # noqa: F401  (fixtures)
    _create_invoice,
    _create_ledger,
    _create_product,
    _return_units,
    _send_back_units,
    _stock_of,
    bought_three_phones,
    sold_two_phones,
)


def note_html(db_session, note_id, *, paper="a4"):
    db_session.expire_all()
    note = db_session.get(CreditNote, note_id)
    return build_credit_note_html(db_session, note.company_id, note_id, paper=paper)


def test_a_sales_return_prints_the_returned_unit_under_the_item(client, db_session, sold_two_phones):
    s = sold_two_phones
    note = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"])
    assert note.status_code == 201, note.text

    html = note_html(db_session, note.json()["id"])
    assert (
        'Galaxy M14 phone<br><span class="muted-text" style="overflow-wrap: anywhere;">'
        "IMEI/SN: IMEI-1</span></td>"
    ) in html
    # IMEI-2 was sold on the same bill but not returned.
    assert "IMEI-2" not in html


def test_every_returned_unit_is_listed_and_the_pdf_still_renders(client, db_session, sold_two_phones):
    s = sold_two_phones
    note = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1", "IMEI-2"])
    assert note.status_code == 201, note.text

    assert "IMEI/SN: IMEI-1, IMEI-2</span>" in note_html(db_session, note.json()["id"])
    assert "IMEI/SN: IMEI-1, IMEI-2" in "".join(note_html(db_session, note.json()["id"], paper="thermal80"))
    assert client.get(f"/api/credit-notes/{note.json()['id']}/pdf").status_code == 200


def test_the_serials_are_escaped(client, db_session, sold_two_phones):
    s = sold_two_phones
    note = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"])
    db_session.query(ProductSerial).filter(ProductSerial.serial_number == "IMEI-1").update(
        {"serial_number": "<b>1</b>"}
    )
    db_session.commit()
    html = note_html(db_session, note.json()["id"])
    assert "IMEI/SN: &lt;b&gt;1&lt;/b&gt;" in html
    assert "<b>1</b>" not in html


def test_a_supplier_return_prints_the_units_sent_back(client, db_session, bought_three_phones):
    b = bought_three_phones
    note = _send_back_units(client, b["supplier_id"], b["purchase"], ["SUP-1", "SUP-3"])
    assert note.status_code == 201, note.text

    html = note_html(db_session, note.json()["id"])
    assert "Debit Note" in html
    assert "IMEI/SN: SUP-1, SUP-3</span>" in html
    assert "SUP-2" not in html


def test_a_plain_item_and_a_discount_note_print_no_serials(client, db_session, sold_two_phones):
    s = sold_two_phones
    discount = _return_units(client, s["customer_id"], s["sale"], None, note_type="discount")
    assert discount.status_code == 201, discount.text
    assert "IMEI/SN" not in note_html(db_session, discount.json()["id"])

    customer_id = s["customer_id"]
    plain_id = _create_product(client, db_session, sku="PLAIN-1", name="Charger", track_serials=False, initial_quantity=5)
    sale = _create_invoice(client, customer_id, "sales", plain_id, 2)
    note = _return_units(client, customer_id, sale, None, quantity=1)
    assert note.status_code == 201, note.text
    html = note_html(db_session, note.json()["id"])
    assert "Charger" in html and "IMEI/SN" not in html


def test_a_note_lists_only_its_own_units_when_one_number_prefixes_another(client, db_session, sold_two_phones):
    s = sold_two_phones
    first = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"]).json()
    second = _return_units(client, s["customer_id"], s["sale"], ["IMEI-2"]).json()
    for note, number in ((first, "CN-1"), (second, "CN-10")):
        db_session.query(CreditNote).filter(CreditNote.id == note["id"]).update({"credit_note_number": number})
        db_session.query(ProductSerial).filter(
            ProductSerial.note == f"Returned on credit note {note['credit_note_number']}"
        ).update({"note": f"Returned on credit note {number}"})
    db_session.commit()

    one, ten = note_html(db_session, first["id"]), note_html(db_session, second["id"])
    assert "IMEI/SN: IMEI-1</span>" in one and "IMEI-2" not in one
    assert "IMEI/SN: IMEI-2</span>" in ten and "IMEI-1" not in ten


def test_a_unit_sold_again_stays_on_its_note_but_a_cancelled_note_prints_none(client, db_session, sold_two_phones):
    s = sold_two_phones
    note = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"]).json()
    resale = _create_invoice(client, s["customer_id"], "sales", s["product_id"], 1, ["IMEI-1"])
    assert "IMEI/SN: IMEI-1</span>" in note_html(db_session, note["id"])
    assert resale["id"] != s["sale"]["id"]

    cancelled_sale = client.delete(f"/api/invoices/{resale['id']}")
    assert cancelled_sale.status_code == 200, cancelled_sale.text
    cancelled = client.post(f"/api/credit-notes/{note['id']}/cancel")
    assert cancelled.status_code == 200, cancelled.text
    assert "IMEI/SN" not in note_html(db_session, note["id"])


def test_a_unit_returned_again_prints_only_on_its_latest_note(client, db_session, sold_two_phones):
    s = sold_two_phones
    first = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"]).json()
    resale = _create_invoice(client, s["customer_id"], "sales", s["product_id"], 1, ["IMEI-1"])
    second = _return_units(client, s["customer_id"], resale, ["IMEI-1"]).json()

    # The row keeps one mark, so the first note can no longer say which unit it took.
    assert "IMEI/SN" not in note_html(db_session, first["id"])
    assert "IMEI/SN: IMEI-1</span>" in note_html(db_session, second["id"])


def test_another_companys_units_never_appear(client, db_session, sold_two_phones):
    s = sold_two_phones
    note = _return_units(client, s["customer_id"], s["sale"], ["IMEI-1"]).json()
    mark = f"Returned on credit note {note['credit_note_number']}"
    mine = db_session.query(ProductSerial).filter(ProductSerial.serial_number == "IMEI-1").one()
    db_session.add(ProductSerial(
        company_id=mine.company_id + 1000,
        product_id=mine.product_id,
        serial_number="OTHER-CO-1",
        status="in_stock",
        note=mark,
    ))
    db_session.commit()

    html = note_html(db_session, note["id"])
    assert "OTHER-CO-1" not in html
    assert "IMEI/SN: IMEI-1</span>" in html


def test_two_lines_of_one_product_split_by_bill_or_print_none(client, db_session):
    supplier_id = _create_ledger(client, name="Two Line Supplier")
    customer_id = _create_ledger(client, name="Two Line Customer", gst="27ABCDE9999F1ZW")
    product_id = _create_product(client, db_session, sku="SER-2LINE", name="Pixel phone")
    _stock_of(client, supplier_id, product_id, ["P-1", "P-2", "P-3"])
    bill_a = _create_invoice(client, customer_id, "sales", product_id, 2, ["P-1", "P-2"])
    bill_b = _create_invoice(client, customer_id, "sales", product_id, 1, ["P-3"])

    def line(bill, codes):
        return {
            "invoice_id": bill["id"],
            "invoice_item_id": bill["items"][0]["id"],
            "quantity": len(codes),
            "serial_numbers": codes,
        }

    response = client.post("/api/credit-notes/", json={
        "ledger_id": customer_id,
        "invoice_ids": [bill_a["id"], bill_b["id"]],
        "credit_note_type": "return",
        "direction": "outward",
        "items": [line(bill_a, ["P-1", "P-2"]), line(bill_b, ["P-3"])],
    })
    assert response.status_code == 201, response.text
    note_id = response.json()["id"]

    html = note_html(db_session, note_id)
    assert html.index("IMEI/SN: P-1, P-2") < html.index("IMEI/SN: P-3")

    # Sell P-3 again: its link to bill B is gone, so which line it was on is unknown.
    _create_invoice(client, customer_id, "sales", product_id, 1, ["P-3"])
    html = note_html(db_session, note_id)
    assert "IMEI/SN: P-1, P-2" in html
    assert "P-3" not in html
