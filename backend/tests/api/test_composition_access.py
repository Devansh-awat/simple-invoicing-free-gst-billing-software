"""Who can reach the composition returns and the GST registration setting.

Reuses the two real tenants from test_tenant_isolation: B must never see A's
CMP-08 filing records, and inside A a staff member cannot switch the scheme.
"""

from src.models.company import CompanyProfile
from src.models.user import UserRole
from src.services.company_access import add_membership
from tests.api.test_tenant_isolation import (  # noqa: F401  (fixtures)
    _ok,
    _user,
    act_as,
    shared_hosting,
    tenants,
)

CMP08 = "/api/ledgers/tax-ledger/composition/cmp08"
REGISTRATION = {"gst_registration_type": "composition", "composition_category": "trader", "composition_since": "2026-04-01"}
QUARTER = {"financial_year_start": 2026, "quarter": 1}


def test_another_company_sees_none_of_the_cmp08_filings(client, tenants, act_as):
    act_as(tenants.user_a)
    _ok(client.put("/api/company/gst-registration", json=REGISTRATION))
    _ok(client.put(f"{CMP08}/filing", params=QUARTER, json={"status": "paid", "tax_paid": 123, "paid_on": "2026-07-10"}))
    act_as(tenants.user_b)
    # B is a regular dealer: the composition returns are not theirs to see at all.
    assert client.get(CMP08, params=QUARTER).status_code == 409
    _ok(client.put("/api/company/gst-registration", json=REGISTRATION))
    statement = _ok(client.get(CMP08, params=QUARTER))
    assert statement["filing"]["status"] == "pending" and statement["filing"]["tax_paid"] is None
    act_as(tenants.user_a)
    mine = _ok(client.get(CMP08, params=QUARTER))
    assert mine["filing"]["status"] == "paid" and mine["filing"]["tax_paid"] == 123


def test_staff_can_read_the_returns_but_not_switch_the_scheme_or_record_a_filing(client, db_session, tenants, act_as):
    act_as(tenants.user_a)
    _ok(client.put("/api/company/gst-registration", json=REGISTRATION))
    staff = _user(db_session, "sam@alpha.example")
    add_membership(db_session, staff, db_session.get(CompanyProfile, tenants.company_a), UserRole.staff)
    db_session.commit()
    act_as(staff)
    assert client.get(CMP08, params=QUARTER).status_code == 200
    assert client.put("/api/company/gst-registration", json={"gst_registration_type": "regular"}).status_code == 403
    assert client.put(f"{CMP08}/filing", params=QUARTER, json={"status": "filed"}).status_code == 403
