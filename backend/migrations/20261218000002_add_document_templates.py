"""Per-company document templates: each company's own HTML + CSS designs for PDFs.

- ``document_templates``: a name, the document types it is for, which of them it
  is the default for, the paper size, the HTML and CSS, and the company's own
  custom fields. Rendered through the existing WeasyPrint path in a sandbox
  (see src/services/document_templates.py and template_sandbox.py).

Additive: one new table, nothing else changes, and a company with no template
keeps the built-in designs. Idempotent; on a fresh database the model has
already built it and this does nothing.

The table is company-scoped, so it is listed in src/db/rls.py and the policy is
applied here, as 20261205000001 does for sales_persons.
"""

from sqlalchemy import text

from src.core.config import settings
from src.db.rls import ensure_row_level_security


def up(conn) -> None:
    conn.execute(text("""
        CREATE TABLE IF NOT EXISTS document_templates (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES company_profiles(id) ON DELETE CASCADE,
            name VARCHAR(100) NOT NULL,
            description VARCHAR(500),
            document_types JSON NOT NULL,
            default_for JSON NOT NULL,
            paper VARCHAR(16) NOT NULL DEFAULT 'a4',
            html TEXT NOT NULL,
            css TEXT NOT NULL DEFAULT '',
            custom_fields JSON NOT NULL DEFAULT '{}',
            created_at TIMESTAMP NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
            CONSTRAINT ck_document_templates_paper CHECK (paper IN ('a4', 'a5', 'thermal80', 'thermal58'))
        )
    """))
    conn.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_document_templates_company_id ON document_templates (company_id)"
    ))

    if settings.is_shared_hosting:
        ensure_row_level_security(conn)


def down(conn) -> None:
    conn.execute(text("DROP TABLE IF EXISTS document_templates"))
