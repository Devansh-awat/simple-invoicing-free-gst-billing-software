"""The bill number in a credit note's Invoice column prints whole.

With a long item name and its serials, the A4 and A5 tables squeezed the
Invoice column until the number broke inside itself ("INV-2026-00" / "3").
"""
from io import BytesIO

import pypdf
import pytest

from tests.api.test_serials import (  # noqa: F401  (fixtures)
    _create_invoice,
    _create_ledger,
    _create_product,
    _return_units,
    _stock_of,
)

LONG_NAME = (
    "Samsung Galaxy M14 5G smartphone with 6 GB RAM, 128 GB storage, "
    "dual SIM, charger and back cover, icy silver colour"
)


@pytest.mark.parametrize("paper", ["a4", "a5"])
def test_a_long_item_never_breaks_the_bill_number(client, db_session, paper):
    supplier_id = _create_ledger(client, name="Long Supplier")
    customer_id = _create_ledger(client, name="Long Customer", gst="27ABCDE9999F1ZW")
    product_id = _create_product(client, db_session, sku="CN-LONG-NAME", name=LONG_NAME)
    serials = [f"35678910123456{n}" for n in range(1, 5)]
    _stock_of(client, supplier_id, product_id, serials)
    sale = _create_invoice(client, customer_id, "sales", product_id, len(serials), serials)
    note = _return_units(client, customer_id, sale, serials)
    assert note.status_code == 201, note.text

    pdf = client.get(f"/api/credit-notes/{note.json()['id']}/pdf", params={"paper": paper})
    assert pdf.status_code == 200, pdf.text
    text = "\n".join(page.extract_text() for page in pypdf.PdfReader(BytesIO(pdf.content)).pages)

    number = sale["invoice_number"]
    # The header's "Against invoice:" line holds the number too; the table row
    # must as well, so it has to appear at least twice, each time unbroken.
    assert text.count(number) >= 2, text
