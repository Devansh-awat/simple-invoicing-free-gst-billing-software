"""GST composition scheme (section 10 CGST Act).

- ``company_profiles.gst_registration_type``: 'regular' for every existing company,
  so nothing changes until an owner switches. ``composition_category`` and
  ``composition_rate`` are NULL until then; ``composition_since`` is the date the
  company joined the scheme, so earlier quarters are not shown as CMP-08 periods.
- ``invoices.bill_of_supply``: false on every existing bill. A composition
  company's new sales are bills of supply; old bills keep what they were issued as.
- ``invoice_items.catalogue_gst_rate``: NULL on every existing line. Set only on
  bill of supply lines, so CMP-08 can tell an exempt product from a taxable one.
- ``composition_return_filings``: what the owner recorded about each CMP-08
  quarter and GSTR-4 year (paid, filed, ARN, and the rate it was paid at).
  Never computed figures.

Additive and safe on existing data: new columns with constant defaults or NULL,
and one new table. Every statement is idempotent; on a fresh database the
models have already built all of it, and this does nothing.

The table is company-scoped, so it is listed in src/db/rls.py and the
policy is applied here, as 20261205000001 does for sales_persons.
"""

from sqlalchemy import text

from src.core.config import settings
from src.db.rls import ensure_row_level_security


def up(conn) -> None:
    conn.execute(text(
        "ALTER TABLE company_profiles "
        "ADD COLUMN IF NOT EXISTS gst_registration_type VARCHAR(16) NOT NULL DEFAULT 'regular'"
    ))
    conn.execute(text(
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS composition_category VARCHAR(16)"
    ))
    conn.execute(text(
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS composition_rate NUMERIC(5, 2)"
    ))
    conn.execute(text(
        "ALTER TABLE company_profiles ADD COLUMN IF NOT EXISTS composition_since DATE"
    ))
    conn.execute(text("""
        DO $$ BEGIN
            ALTER TABLE company_profiles ADD CONSTRAINT ck_company_profiles_gst_registration_type
                CHECK (gst_registration_type IN ('regular', 'composition'));
        EXCEPTION WHEN duplicate_object THEN NULL; END $$
    """))
    conn.execute(text("""
        DO $$ BEGIN
            ALTER TABLE company_profiles ADD CONSTRAINT ck_company_profiles_composition_category
                CHECK (composition_category IS NULL OR composition_category IN
                       ('trader', 'manufacturer', 'restaurant', 'services'));
        EXCEPTION WHEN duplicate_object THEN NULL; END $$
    """))

    conn.execute(text(
        "ALTER TABLE invoices ADD COLUMN IF NOT EXISTS bill_of_supply BOOLEAN NOT NULL DEFAULT FALSE"
    ))
    conn.execute(text(
        "ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS catalogue_gst_rate NUMERIC(5, 2)"
    ))

    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS composition_return_filings (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
            return_type VARCHAR(8) NOT NULL,
            financial_year_start INTEGER NOT NULL,
            quarter SMALLINT NOT NULL DEFAULT 0,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            tax_paid NUMERIC(12, 2),
            interest_paid NUMERIC(12, 2),
            paid_on DATE,
            filed_on DATE,
            arn VARCHAR(32),
            notes TEXT,
            rate NUMERIC(5, 2),
            updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_composition_return_filings_period
                UNIQUE (company_id, return_type, financial_year_start, quarter),
            CONSTRAINT ck_composition_return_filings_type CHECK (return_type IN ('cmp08', 'gstr4')),
            CONSTRAINT ck_composition_return_filings_status CHECK (status IN ('pending', 'paid', 'filed')),
            CONSTRAINT ck_composition_return_filings_quarter CHECK (quarter BETWEEN 0 AND 4)
        )
    """))
    conn.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_composition_return_filings_company_id "
        "ON composition_return_filings (company_id)"
    ))

    if settings.is_shared_hosting:
        ensure_row_level_security(conn)


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS composition_return_filings"))
    conn.execute(text("ALTER TABLE invoice_items DROP COLUMN IF EXISTS catalogue_gst_rate"))
    conn.execute(text("ALTER TABLE invoices DROP COLUMN IF EXISTS bill_of_supply"))
    conn.execute(text(
        "ALTER TABLE company_profiles DROP CONSTRAINT IF EXISTS ck_company_profiles_composition_category"
    ))
    conn.execute(text(
        "ALTER TABLE company_profiles DROP CONSTRAINT IF EXISTS ck_company_profiles_gst_registration_type"
    ))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS composition_since"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS composition_rate"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS composition_category"))
    conn.execute(text("ALTER TABLE company_profiles DROP COLUMN IF EXISTS gst_registration_type"))
