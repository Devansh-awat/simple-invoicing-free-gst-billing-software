"""The document-templates migration: one new company-scoped table, idempotent, reversible."""

import importlib.util
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from src.core.config import settings

MIGRATION = Path(__file__).resolve().parents[2] / "migrations" / "20261218000002_add_document_templates.py"

pytestmark = pytest.mark.skipif(not settings.DATABASE_URL.startswith("postgres"), reason="migrations are Postgres DDL")


def _load():
    spec = importlib.util.spec_from_file_location(MIGRATION.stem, MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def conn():
    schema = f"tpl_{uuid.uuid4().hex[:10]}"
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


def test_creates_the_table_once_and_drops_it(conn):
    conn.execute(text("CREATE TABLE company_profiles (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL)"))
    conn.execute(text("INSERT INTO company_profiles VALUES (1, 'Sharma Store')"))

    _load().up(conn)
    _load().up(conn)  # idempotent
    assert "document_templates" in _tables(conn)

    conn.execute(text(
        "INSERT INTO document_templates (company_id, name, document_types, default_for, html) "
        "VALUES (1, 'Letterhead', '[\"tax_invoice\"]', '[]', '<p></p>')"
    ))
    row = conn.execute(text("SELECT paper, css, custom_fields::text FROM document_templates")).one()
    assert row == ("a4", "", "{}")

    nested = conn.begin_nested()
    with pytest.raises(IntegrityError):  # only the paper sizes the PDF path knows
        conn.execute(text(
            "INSERT INTO document_templates (company_id, name, document_types, default_for, paper, html) "
            "VALUES (1, 'x', '[]', '[]', 'letter', 'x')"
        ))
    nested.rollback()

    conn.execute(text("DELETE FROM company_profiles"))  # a company's templates go with it
    assert conn.execute(text("SELECT count(*) FROM document_templates")).scalar_one() == 0

    _load().down(conn)
    assert "document_templates" not in _tables(conn)
