"""Validation of quantities in production and BOM requests (issue #553).

Zero, negative and non-finite quantities must be rejected with 422
before any stock movement happens; positive and fractional values
must keep working.
"""

from decimal import Decimal

import pytest

from src.models.bom import BillOfMaterial
from src.models.company import CompanyProfile
from src.models.inventory import Inventory
from src.models.product import Product
from src.models.production_transaction import ProductionTransaction


def _make_setup(db_session, *, component_allows_decimal=True):
    """Create a company, a producable product, a component and stock."""
    company = CompanyProfile(name="BOM Validation Co", address="123 Test St")
    db_session.add(company)
    db_session.flush()

    finished = Product(
        company_id=company.id,
        sku="BOMVALFIN01",
        name="Finished Goods",
        price=Decimal("10"),
        is_producable=True,
        allow_decimal=True,
    )
    component = Product(
        company_id=company.id,
        sku="BOMVALRAW01",
        name="Raw Material",
        price=Decimal("2"),
        allow_decimal=component_allows_decimal,
    )
    db_session.add_all([finished, component])
    db_session.flush()

    bom_entry = BillOfMaterial(
        company_id=company.id,
        product_id=finished.id,
        component_product_id=component.id,
        quantity_required=Decimal("1"),
    )
    db_session.add(bom_entry)
    db_session.add(
        Inventory(company_id=company.id, product_id=component.id, quantity=Decimal("5"))
    )
    db_session.commit()
    return finished, component, bom_entry


@pytest.mark.parametrize("quantity", [0, -1])
def test_produce_rejects_non_positive_quantity(client, db_session, quantity):
    finished, _, _ = _make_setup(db_session)

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": quantity},
    )
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("quantity", [0.5, 1])
def test_produce_accepts_positive_quantity(client, db_session, quantity):
    finished, _, _ = _make_setup(db_session)

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": quantity},
    )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("quantity", [0, -1])
def test_bom_create_rejects_non_positive_quantity(client, db_session, quantity):
    finished, component, _ = _make_setup(db_session)

    response = client.post(
        "/api/bom/",
        json={
            "product_id": finished.id,
            "component_product_id": component.id,
            "quantity_required": quantity,
        },
    )
    # The entry already exists for this pair, but request validation (422)
    # runs before the handler, so it must win over the 400 duplicate check.
    assert response.status_code == 422, response.text


def test_bom_create_accepts_fractional_quantity(client, db_session):
    finished, component, _ = _make_setup(db_session)
    other = Product(
        company_id=finished.company_id,
        sku="BOMVALRAW02",
        name="Second Material",
        allow_decimal=True,
        price=Decimal("3"),
    )
    db_session.add(other)
    db_session.commit()

    response = client.post(
        "/api/bom/",
        json={
            "product_id": finished.id,
            "component_product_id": other.id,
            "quantity_required": 0.5,
        },
    )
    assert response.status_code == 201, response.text


@pytest.mark.parametrize("quantity", [0, -1])
def test_bom_update_rejects_non_positive_quantity(client, db_session, quantity):
    _, _, bom_entry = _make_setup(db_session)

    response = client.put(
        f"/api/bom/{bom_entry.id}",
        json={"quantity_required": quantity},
    )
    assert response.status_code == 422, response.text


def test_bom_update_accepts_fractional_quantity(client, db_session):
    _, _, bom_entry = _make_setup(db_session)

    response = client.put(
        f"/api/bom/{bom_entry.id}",
        json={"quantity_required": 0.5},
    )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize(
    "raw_value",
    ["NaN", "Infinity"],
)
def test_produce_rejects_non_finite_quantity(client, db_session, raw_value):
    finished, _, _ = _make_setup(db_session)

    response = client.post(
        "/api/inventory/produce",
        content=(
            '{"product_id": %d, "quantity": %s}' % (finished.id, raw_value)
        ),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("quantity", [1e10, 999_999_999.9996])
def test_bom_create_rejects_overflowing_quantity(client, db_session, quantity):
    finished, component, _ = _make_setup(db_session)

    response = client.post(
        "/api/bom/",
        json={
            "product_id": finished.id,
            "component_product_id": component.id,
            "quantity_required": quantity,
        },
    )
    # Validation (422) runs before the duplicate-pair check.
    assert response.status_code == 422, response.text


def test_bom_create_accepts_quantity_just_below_storage_cutoff(client, db_session):
    finished, _, _ = _make_setup(db_session)
    other = Product(
        company_id=finished.company_id,
        sku="BOMVALRAW04",
        name="Near Limit Material",
        allow_decimal=True,
        price=Decimal("3"),
    )
    db_session.add(other)
    db_session.commit()

    response = client.post(
        "/api/bom/",
        json={
            "product_id": finished.id,
            "component_product_id": other.id,
            "quantity_required": 999_999_999.999,
        },
    )
    assert response.status_code == 201, response.text


@pytest.mark.parametrize("quantity", [1e10, 999_999_999.9996])
def test_bom_update_rejects_overflowing_quantity(client, db_session, quantity):
    _, _, bom_entry = _make_setup(db_session)

    response = client.put(
        f"/api/bom/{bom_entry.id}",
        json={"quantity_required": quantity},
    )
    assert response.status_code == 422, response.text


def test_produce_skips_components_that_do_not_keep_stock(client, db_session):
    """A BOM component with maintain_inventory off (labour, packing, a service)
    is neither checked nor deducted, the same way invoices skip it (issue #788)."""
    company = CompanyProfile(name="BOM Non-stock Co", address="123 Test St")
    db_session.add(company)
    db_session.flush()

    finished = Product(
        company_id=company.id,
        sku="BOMNSFIN01",
        name="Finished",
        price=Decimal("10"),
        is_producable=True,
    )
    widget = Product(
        company_id=company.id,
        sku="BOMNSWID01",
        name="Widget",
        price=Decimal("2"),
    )
    labour = Product(
        company_id=company.id,
        sku="BOMNSLAB01",
        name="Labour",
        price=Decimal("5"),
        maintain_inventory=False,
    )
    db_session.add_all([finished, widget, labour])
    db_session.flush()
    db_session.add_all([
        BillOfMaterial(
            company_id=company.id,
            product_id=finished.id,
            component_product_id=widget.id,
            quantity_required=Decimal("2"),
        ),
        BillOfMaterial(
            company_id=company.id,
            product_id=finished.id,
            component_product_id=labour.id,
            quantity_required=Decimal("1"),
        ),
        Inventory(company_id=company.id, product_id=widget.id, quantity=Decimal("100")),
    ])
    db_session.commit()

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": 1},
    )
    assert response.status_code == 200, response.text

    db_session.expire_all()

    def stock(product_id):
        return db_session.query(Inventory).filter(
            Inventory.company_id == company.id,
            Inventory.product_id == product_id,
        ).first()

    assert stock(widget.id).quantity == Decimal("98")
    assert stock(finished.id).quantity == Decimal("1")
    assert stock(labour.id) is None


@pytest.mark.parametrize("method", ["post", "put"])
def test_bom_rejects_fractional_quantity_for_whole_number_component(client, db_session, method):
    finished, component, entry = _make_setup(db_session, component_allows_decimal=False)
    if method == "post":
        db_session.delete(entry)
        db_session.commit()
        response = client.post("/api/bom/", json={
            "product_id": finished.id,
            "component_product_id": component.id,
            "quantity_required": 0.5,
        })
        expected_count = 0
    else:
        response = client.put(f"/api/bom/{entry.id}", json={"quantity_required": 0.5})
        expected_count = 1
    assert response.status_code == 400, response.text
    assert "Raw Material needs 0.5" in response.json()["detail"]
    db_session.expire_all()
    entries = db_session.query(BillOfMaterial).all()
    assert len(entries) == expected_count
    if entries:
        assert entries[0].quantity_required == Decimal("1")


def test_production_with_fractional_legacy_requirement_leaves_stock_unchanged(client, db_session):
    finished, component, entry = _make_setup(db_session, component_allows_decimal=False)
    entry.quantity_required = Decimal("0.5")
    db_session.commit()

    response = client.post(
        "/api/inventory/produce", json={"product_id": finished.id, "quantity": 1}
    )

    assert response.status_code == 400, response.text
    assert "Raw Material needs 0.500" in response.json()["detail"]
    db_session.expire_all()
    stock = {row.product_id: row.quantity for row in db_session.query(Inventory)}
    assert stock == {component.id: Decimal("5")}
    assert db_session.query(ProductionTransaction).count() == 0

    response = client.post(
        "/api/inventory/produce", json={"product_id": finished.id, "quantity": 2}
    )
    assert response.status_code == 200, response.text
    db_session.expire_all()
    stock = {row.product_id: row.quantity for row in db_session.query(Inventory)}
    assert stock == {component.id: Decimal("4"), finished.id: Decimal("2")}


@pytest.mark.parametrize("quantity", [0.0004, 0.0001, 0.00049, 0.0005, 0.0015])
def test_bom_create_rejects_a_quantity_that_would_be_stored_as_zero(client, db_session, quantity):
    finished, _, _ = _make_setup(db_session)
    other = Product(
        company_id=finished.company_id,
        sku="BOMVALRAW03",
        name="Glue",
        allow_decimal=True,
        price=Decimal("3"),
    )
    db_session.add(other)
    db_session.commit()

    response = client.post(
        "/api/bom/",
        json={"product_id": finished.id, "component_product_id": other.id, "quantity_required": quantity},
    )
    assert response.status_code == 422, response.text
    assert "at most 3 decimal places" in response.text
    assert db_session.query(BillOfMaterial).filter(BillOfMaterial.component_product_id == other.id).count() == 0


@pytest.mark.parametrize("quantity", [0.0004, 0.0001, 0.0005, 0.0015])
def test_bom_update_rejects_a_quantity_that_would_be_stored_as_zero(client, db_session, quantity):
    _, _, bom_entry = _make_setup(db_session)

    response = client.put(f"/api/bom/{bom_entry.id}", json={"quantity_required": quantity})
    assert response.status_code == 422, response.text
    assert "at most 3 decimal places" in response.text
    db_session.expire_all()
    assert db_session.get(BillOfMaterial, bom_entry.id).quantity_required == Decimal("1")


@pytest.mark.parametrize("quantity", [0.001, 0.002])
def test_bom_update_accepts_the_smallest_storable_quantity(client, db_session, quantity):
    _, _, bom_entry = _make_setup(db_session)

    response = client.put(f"/api/bom/{bom_entry.id}", json={"quantity_required": quantity})
    assert response.status_code == 200, response.text
    db_session.expire_all()
    assert db_session.get(BillOfMaterial, bom_entry.id).quantity_required >= Decimal("0.001")


def test_produce_refuses_a_product_that_does_not_keep_stock(client, db_session):
    """A producable product with maintain_inventory off must not get stock from a run (issue #1305)."""
    finished, component, _ = _make_setup(db_session)
    finished.maintain_inventory = False
    db_session.commit()

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": 5},
    )
    assert response.status_code == 400, response.text
    assert "does not keep stock" in response.json()["detail"]

    db_session.expire_all()
    assert (
        db_session.query(Inventory)
        .filter(Inventory.company_id == finished.company_id, Inventory.product_id == finished.id)
        .first()
    ) is None
    # The component was not used up either.
    assert (
        db_session.query(Inventory)
        .filter(Inventory.company_id == finished.company_id, Inventory.product_id == component.id)
        .one()
        .quantity
    ) == Decimal("5")
    assert db_session.query(ProductionTransaction).filter(ProductionTransaction.product_id == finished.id).count() == 0


def _chair_setup(db_session, *, seat_stock="3", wheel_stock="20"):
    company = CompanyProfile(name="Chair Co", address="123 Test St")
    db_session.add(company)
    db_session.flush()
    chair = Product(
        company_id=company.id, sku="CHAIR", name="Office Chair",
        price=Decimal("100"), is_producable=True,
    )
    seat = Product(company_id=company.id, sku="SEAT", name="Seat", price=Decimal("5"))
    wheels = Product(company_id=company.id, sku="WHEEL", name="Wheels", price=Decimal("1"))
    db_session.add_all([chair, seat, wheels])
    db_session.flush()
    db_session.add_all([
        BillOfMaterial(company_id=company.id, product_id=chair.id,
                       component_product_id=seat.id, quantity_required=Decimal("1")),
        BillOfMaterial(company_id=company.id, product_id=chair.id,
                       component_product_id=wheels.id, quantity_required=Decimal("5")),
    ])
    if seat_stock is not None:
        db_session.add(Inventory(company_id=company.id, product_id=seat.id,
                                 quantity=Decimal(seat_stock)))
    db_session.add(Inventory(company_id=company.id, product_id=wheels.id,
                             quantity=Decimal(wheel_stock)))
    db_session.commit()
    return chair


def test_bom_response_carries_each_components_stock(client, db_session):
    """The Produce page shows stock beside need from this one response (#1342)."""
    chair = _chair_setup(db_session, seat_stock=None)

    response = client.get(f"/api/bom/product/{chair.id}")

    assert response.status_code == 200, response.text
    parts = {row["component_name"]: row for row in response.json()}
    assert parts["Seat"]["component_stock"] == 0  # no stock record
    assert parts["Wheels"]["component_stock"] == 20
    assert parts["Wheels"]["component_maintain_inventory"] is True


def test_produce_refusal_names_every_short_part(client, db_session):
    chair = _chair_setup(db_session)

    response = client.post(
        "/api/inventory/produce", json={"product_id": chair.id, "quantity": 100}
    )

    assert response.status_code == 400
    assert response.json()["detail"] == (
        "Not enough Seat: 3 in stock, 100 needed. "
        "Not enough Wheels: 20 in stock, 500 needed."
    )


def test_produce_refusal_for_part_with_no_stock_record(client, db_session):
    chair = _chair_setup(db_session, seat_stock=None)

    response = client.post(
        "/api/inventory/produce", json={"product_id": chair.id, "quantity": 1}
    )

    assert response.status_code == 400
    assert response.json()["detail"] == "Seat has no stock yet. Add stock first."


def _serial_ingredient_setup(db_session, *, add_bom_row=False):
    company = CompanyProfile(name="Assembly Co", address="123 Test St")
    db_session.add(company)
    db_session.flush()
    finished = Product(
        company_id=company.id,
        sku="FIN-1",
        name="Finished",
        price=Decimal("500"),
        is_producable=True,
    )
    raw = Product(company_id=company.id, sku="RAW-A", name="Raw A", price=Decimal("10"))
    phone = Product(
        company_id=company.id,
        sku="PHONE-1",
        name="Phone",
        price=Decimal("200"),
        track_serials=True,
    )
    db_session.add_all([finished, raw, phone])
    db_session.flush()
    db_session.add_all([
        Inventory(company_id=company.id, product_id=raw.id, quantity=Decimal("10")),
        Inventory(company_id=company.id, product_id=phone.id, quantity=Decimal("2")),
        BillOfMaterial(
            company_id=company.id,
            product_id=finished.id,
            component_product_id=raw.id,
            quantity_required=Decimal("2"),
        ),
    ])
    phone_bom = None
    if add_bom_row:
        phone_bom = BillOfMaterial(
            company_id=company.id,
            product_id=finished.id,
            component_product_id=phone.id,
            quantity_required=Decimal("1"),
        )
        db_session.add(phone_bom)
    db_session.commit()
    return finished, raw, phone, phone_bom


def test_bom_create_refuses_serial_tracked_ingredient(client, db_session):
    finished, _, phone, _ = _serial_ingredient_setup(db_session, add_bom_row=False)

    response = client.post(
        "/api/bom/",
        json={
            "product_id": finished.id,
            "component_product_id": phone.id,
            "quantity_required": 1,
        },
    )

    assert response.status_code == 400, response.text
    assert response.json()["detail"] == (
        "Phone has serial numbers, so it can't be used up in production yet."
    )
    assert (
        db_session.query(BillOfMaterial)
        .filter(
            BillOfMaterial.product_id == finished.id,
            BillOfMaterial.component_product_id == phone.id,
        )
        .count()
        == 0
    )


def test_bom_update_refuses_serial_tracked_ingredient(client, db_session):
    _, _, _, phone_bom = _serial_ingredient_setup(db_session, add_bom_row=True)

    response = client.put(
        f"/api/bom/{phone_bom.id}",
        json={"quantity_required": 2},
    )

    assert response.status_code == 400, response.text
    assert response.json()["detail"] == (
        "Phone has serial numbers, so it can't be used up in production yet. "
        "Remove it from the recipe of Finished."
    )


def test_produce_refusal_names_serial_tracked_ingredient_and_product(client, db_session):
    finished, _, _, _ = _serial_ingredient_setup(db_session, add_bom_row=True)

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": 1},
    )

    assert response.status_code == 400, response.text
    assert response.json()["detail"] == (
        "Phone has serial numbers, so it can't be used up in production yet. "
        "Remove it from the recipe of Finished."
    )


def test_produce_still_succeeds_for_normal_recipe(client, db_session):
    finished, raw, _, _ = _serial_ingredient_setup(db_session, add_bom_row=False)

    response = client.post(
        "/api/inventory/produce",
        json={"product_id": finished.id, "quantity": 3},
    )

    assert response.status_code == 200, response.text
    db_session.expire_all()
    assert (
        db_session.query(Inventory)
        .filter(Inventory.product_id == raw.id)
        .one()
        .quantity
        == Decimal("4")
    )

