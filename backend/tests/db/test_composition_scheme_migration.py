"""The composition-scheme migration: new columns default to today's behaviour."""

import importlib.util
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from src.core.config import settings

MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "20261218000001_add_gst_composition_scheme.py"

pytestmark = pytest.mark.skipif(not settings.DATABASE_URL.startswith("postgres"), reason="migrations are Postgres DDL")


def _load():
    spec = importlib.util.spec_from_file_location(MIGRATION.stem, MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def conn():
    schema = f"comp_{uuid.uuid4().hex[:10]}"
    engine = create_engine(settings.DATABASE_URL, connect_args={"options": f"-csearch_path={schema}"})
    with engine.connect() as connection:
        transaction = connection.begin()
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        yield connection
        transaction.rollback()
    engine.dispose()


def _tables(conn) -> set[str]:
    return set(conn.execute(text(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()"
    )).scalars())


def test_existing_rows_stay_regular_and_tax_invoices(conn):
    conn.execute(text("CREATE TABLE company_profiles (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL)"))
    conn.execute(text("CREATE TABLE invoices (id INTEGER PRIMARY KEY)"))
    conn.execute(text("CREATE TABLE invoice_items (id INTEGER PRIMARY KEY, invoice_id INTEGER)"))
    conn.execute(text("INSERT INTO company_profiles VALUES (1, 'Sharma Store')"))
    conn.execute(text("INSERT INTO invoices VALUES (10)"))
    conn.execute(text("INSERT INTO invoice_items VALUES (100, 10)"))

    _load().up(conn)
    _load().up(conn)  # idempotent

    assert conn.execute(text(
        "SELECT gst_registration_type, composition_category, composition_rate FROM company_profiles"
    )).one() == ("regular", None, None)
    assert conn.execute(text("SELECT bill_of_supply FROM invoices")).scalar_one() is False
    assert conn.execute(text("SELECT catalogue_gst_rate FROM invoice_items")).scalar_one() is None
    assert "composition_return_filings" in _tables(conn)
    assert conn.execute(text("SELECT composition_since FROM company_profiles")).scalar_one() is None

    for bad in (
        "UPDATE company_profiles SET gst_registration_type = 'casual'",
        "UPDATE company_profiles SET composition_category = 'shop'",
        "INSERT INTO composition_return_filings (company_id, return_type, financial_year_start, quarter, status) VALUES (1, 'cmp08', 2026, 5, 'pending')",
    ):
        nested = conn.begin_nested()
        with pytest.raises(IntegrityError):
            conn.execute(text(bad))
        nested.rollback()

    conn.execute(text(
        "INSERT INTO composition_return_filings (company_id, return_type, financial_year_start, quarter, rate) VALUES (1, 'cmp08', 2026, 1, 1.00)"
    ))
    nested = conn.begin_nested()
    with pytest.raises(IntegrityError):  # one record per quarter
        conn.execute(text(
            "INSERT INTO composition_return_filings (company_id, return_type, financial_year_start, quarter) VALUES (1, 'cmp08', 2026, 1)"
        ))
    nested.rollback()

    _load().down(conn)
    assert "composition_return_filings" not in _tables(conn)
    columns = set(conn.execute(text(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'company_profiles'"
    )).scalars())
    assert "gst_registration_type" not in columns and "composition_since" not in columns
