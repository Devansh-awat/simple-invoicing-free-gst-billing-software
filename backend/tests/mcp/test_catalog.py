"""Catalog invariants — every one of these is also a build-time assert.

The measurements here were re-derived from ``app.openapi()``, not copied from the
design doc. If a route is added or removed these numbers move, and that is the
point: the change should be seen and acknowledged.
"""

from __future__ import annotations

import pytest

from app_main import app
from src.mcp_server.naming import MAX_TOOL_NAME_LENGTH, generate_tool_name
from src.mcp_server.overrides import (
    CORE_TOOLS,
    EXCLUDED_OPERATIONS,
    EXCLUDED_PATH_PREFIXES,
    NAME_OVERRIDES,
)
from src.mcp_server.registry import RegistryError, build_specs, get_registry
from src.mcp_server.schema import (
    RecursiveSchemaError,
    SchemaCollisionError,
    build_input_schema,
    inline_refs,
    iter_refs,
    prune,
)

# Measured against the real spec on 2026-09-08.
EXPECTED_OPERATIONS = 234  # Includes the 12 composition-scheme routes, the 12 document-template routes, GET /api/tax-withholding-sections, the four /api/tds routes, the two TCS report routes, the three /api/products/bulk-update routes, the two /api/company/invoice-design routes and the twelve /api/sales-persons routes
EXPECTED_TOOLS = 136  # generated only; `search` and `fetch` are added on top
# The /api/quotations routes added ten operations and ten tools, and the GSTR-3B
# worksheet three of each.
# GET /api/invoices/dues/ageing added one operation and one tool.
# The three GSTR-3B worksheet routes added three of each.
# GET /api/analytics/product-performance added one operation and one tool, and
# GET /api/analytics/product-performance/{product_id} one more of each.
# GET /api/ledgers/{ledger_id}/statement/csv added one more of each.
# GET /api/backups/schedule joined the excluded set when nightly automatic backups
# landed; the whole /api/backups prefix is excluded, so tools stayed at 131.
# The seven e-way bill operations are excluded, so tools stayed at 136.
# GET /api/tax-withholding-sections adds one generated tool.
# The four /api/tds routes (#768, #770) add four operations but one tool, the
# receivable/payable report; its CSV copy, the suggestion helper and the
# certificate tick are excluded to stay inside the token budget.
# The two /api/reports/tcs-collected routes (#769) add two operations and no
# tool: with TDS merged the list passed its size budget, so the JSON report is
# excluded along with its export-csv twin.
# The ten /api/delivery-challans routes (#840: eight of the challan itself, two for
# its e-way bill) add ten operations and no tool: the whole prefix is excluded in v1,
# the list being at its byte budget.
# The three bulk product update routes are browser-only and add no tools.
# The three monthly-repeat routes (#1225: due-to-repeat, skip, stop) are UI-only and
# add three operations and no tool.
# The two invoice design routes (#1307: save, sample-bill preview) are a Settings
# choice with a PDF preview, UI-only in v1, and add two operations and no tool.
# The three sales person routes (#1456: list, add, change) are a Settings list,
# UI-only in v1, and add three operations and no tool.
# The two sales person report routes (#1457: summary, a person's bills) are read by a
# Reports screen, UI-only in v1, and add two operations and no tool.
# GET /api/sales-persons/none/invoices (#1484: the bills with no sales person) is
# read by the same screen and adds one operation and no tool.
# The three sales person report CSV exports (#1551: summary, a person's bills, the
# bills with no sales person) are the same screen's Export CSV and add three
# operations and no tool.
# The three sales person report PDF exports (#1551) are the same screen's Export PDF
# and add three operations and no tool.
# The seven SMTP routes, POST /api/users/ and POST /api/company/companies are
# excluded: they act beyond the one company a connection is approved for, and
# took the generated tools from 151 to 142.
# GET /api/users/, the four /api/shortcuts routes and POST /api/marketplace/sync-all
# are excluded too: the deployment's accounts, one person's own settings and a sync
# of every company are not the connection's company. 142 to 136.
# GET /api/invoices/export-items (#1579: full invoice details as an .xlsx) is the
# Invoices screen's Excel download and adds one operation and no tool.
# POST /api/email/sales-report/{sales_person_id} (#1551: Email PDF on the same
# Reports screen) is UI-only like the rest of sales persons, and adds one operation
# and no tool.
# The GST composition scheme adds 12 operations and no tool: the two
# /api/company/gst-registration routes (a Settings choice, like invoice design) and the
# ten /api/ledgers/tax-ledger/composition routes (CMP-08 and GSTR-4 statements, their
# CSV/JSON/PDF exports and filing records). Document templates add 12 more, the
# /api/document-templates routes (the template editor). All are UI-only in v1, for
# the byte budget.
EXPECTED_EXCLUDED = 97
EXPECTED_MULTIPART_SKIPPED = 1


@pytest.fixture(scope="module")
def registry():
    return get_registry(app)


def test_operation_count_matches_measurement(registry):
    assert registry.measurements["operations"] == EXPECTED_OPERATIONS


def test_tool_count_matches_measurement(registry):
    assert registry.measurements["tools"] == EXPECTED_TOOLS
    # …plus the two hand-written discovery tools.
    assert len(registry.specs) == EXPECTED_TOOLS + 2


def test_eway_bill_routes_are_not_exposed_as_tools(registry):
    spec = app.openapi()
    eway_paths = {path for path in spec["paths"] if "eway-bill" in path}
    # settings, transporters (x2), invoice precheck and generate, challan precheck and generate
    assert len(eway_paths) == 7
    assert not [tool.name for tool in registry.specs.values() if "eway-bill" in tool.path]


def test_invoice_items_excel_download_is_not_a_tool(registry):
    assert "/api/invoices/export-items" in app.openapi()["paths"]
    assert not [tool.name for tool in registry.specs.values() if tool.path == "/api/invoices/export-items"]


def test_bulk_product_update_routes_are_not_exposed_as_tools(registry):
    prefix = "/api/products/bulk-update/"
    paths = {path for path in app.openapi()["paths"] if path.startswith(prefix)}
    assert paths == {prefix + action for action in ("export", "preview", "confirm")}
    assert not [tool.name for tool in registry.specs.values() if tool.path.startswith(prefix)]


def test_sales_person_routes_are_not_exposed_as_tools(registry):
    prefix = "/api/sales-persons"
    paths = {path for path in app.openapi()["paths"] if path.startswith(prefix)}
    assert paths == {
        prefix + "/",
        prefix + "/{sales_person_id}",
        prefix + "/summary",
        prefix + "/{sales_person_id}/invoices",
        prefix + "/none/invoices",
        prefix + "/summary/export",
        prefix + "/{sales_person_id}/invoices/export",
        prefix + "/none/invoices/export",
        prefix + "/summary/pdf",
        prefix + "/{sales_person_id}/invoices/pdf",
        prefix + "/none/invoices/pdf",
    }
    assert not [tool.name for tool in registry.specs.values() if tool.path.startswith(prefix)]


def test_exclusion_counts(registry):
    assert registry.measurements["excluded"] == EXPECTED_EXCLUDED
    assert registry.measurements["skipped_multipart"] == EXPECTED_MULTIPART_SKIPPED


def test_only_header_parameter_is_company_id(registry):
    """Header params are never tool arguments, so any *other* header would be
    silently unreachable from MCP."""
    assert registry.measurements["header_params"] == ["X-Company-Id"]


def test_no_name_collisions(registry):
    assert registry.measurements["collisions"] == []
    names = [spec.name for spec in registry.specs.values()]
    assert len(names) == len(set(names))


def test_names_are_short_and_well_formed(registry):
    for name in registry.specs:
        assert len(name) <= MAX_TOOL_NAME_LENGTH, name
        assert name == name.lower(), name
        assert name.replace("_", "").isalnum(), name


def test_every_input_schema_is_self_contained(registry):
    for name, spec in registry.specs.items():
        leaked = list(iter_refs(spec.input_schema))
        assert leaked == [], f"{name} leaked $refs: {leaked}"
        assert spec.input_schema["type"] == "object"


def test_zero_recursive_schemas():
    """Refs are inlined outright rather than emitted as $defs; that is only safe
    because nothing in this spec is self-referential. Strict mode raises if that
    ever stops being true."""
    spec = app.openapi()
    components = spec["components"]["schemas"]
    for name, schema in components.items():
        try:
            inline_refs(schema, components, strict=True)
        except RecursiveSchemaError as exc:  # pragma: no cover - would be a real finding
            pytest.fail(f"{name} is recursive: {exc}")


def test_zero_query_body_collisions():
    """A body property that shadows a query parameter would silently win. There
    are none today; assert it so a future one fails CI."""
    spec = app.openapi()
    components = spec["components"]["schemas"]
    for path, item in spec["paths"].items():
        for method, operation in item.items():
            if method not in ("get", "post", "put", "patch", "delete"):
                continue
            if "multipart/form-data" in (operation.get("requestBody") or {}).get("content", {}):
                continue
            try:
                build_input_schema(operation, components, strict=True)
            except SchemaCollisionError as exc:  # pragma: no cover
                pytest.fail(f"{method.upper()} {path}: {exc}")


def test_excluded_paths_produce_no_tool(registry):
    for spec in registry.specs.values():
        for prefix in EXCLUDED_PATH_PREFIXES:
            assert not spec.path.startswith(prefix), f"{spec.name} exposes {spec.path}"
        assert (spec.method, spec.path) not in EXCLUDED_OPERATIONS


def test_credential_and_restore_routes_are_unreachable(registry):
    paths = {(spec.method, spec.path) for spec in registry.specs.values()}
    for forbidden in [
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/refresh"),
        ("POST", "/api/auth/change-password"),
        ("POST", "/api/backups/restore"),
        ("POST", "/api/api-keys/"),
        ("POST", "/api/company/select/{company_id}"),
        ("POST", "/api/oauth/token"),
        ("POST", "/api/oauth/register"),
    ]:
        assert forbidden not in paths


def test_oauth_server_routes_produce_no_tool(registry):
    """A tool that mints or revokes tokens is the same privilege escalation as an
    API-key minting tool. Excluded explicitly, not merely by the OAuth router
    happening to set include_in_schema=False."""
    for spec in registry.specs.values():
        assert not spec.path.startswith("/api/oauth"), spec.name
        assert not spec.path.startswith("/.well-known"), spec.name


def test_whoami_survives_the_auth_exclusion(registry):
    assert registry.specs["whoami"].path == "/api/auth/me"


def test_no_slash_duplicate_routes_produce_one_tool_each(registry):
    """The double-decorator convention registers `/api/invoices` and
    `/api/invoices/`; only the documented one becomes a tool."""
    by_path = {}
    for spec in registry.specs.values():
        if spec.path:
            by_path.setdefault((spec.method, spec.path.rstrip("/")), []).append(spec.name)
    duplicates = {key: names for key, names in by_path.items() if len(names) > 1}
    assert duplicates == {}


def test_multipart_operations_are_skipped(registry):
    paths = {spec.path for spec in registry.specs.values()}
    assert "/api/products/import-csv" not in paths


def test_email_tools_need_the_send_email_scope(registry):
    from src.mcp_server.config import SCOPE_SEND_EMAIL, SCOPE_WRITE

    for spec in registry.specs.values():
        if spec.is_email:
            assert SCOPE_SEND_EMAIL in spec.required_scopes
            assert SCOPE_WRITE not in spec.required_scopes
            assert spec.annotations["destructiveHint"] is True


def test_annotations_follow_the_method(registry):
    for spec in registry.specs.values():
        if spec.handler is not None:
            continue
        assert spec.annotations["readOnlyHint"] is (spec.method == "GET")
        if spec.method in ("PUT", "DELETE"):
            assert spec.annotations["idempotentHint"] is True
        if spec.method == "DELETE":
            assert spec.annotations["destructiveHint"] is True


def test_sync_is_open_world(registry):
    assert registry.specs["marketplace_sync"].annotations["openWorldHint"] is True


def test_generated_tools_omit_output_schema(registry):
    """Truncation injects `_truncated`, which would violate a declared schema."""
    for spec in registry.specs.values():
        tool = spec.to_mcp()
        if spec.handler is None:
            assert "outputSchema" not in tool, spec.name
        else:
            assert "outputSchema" in tool, spec.name


def test_every_tool_has_a_description(registry):
    for spec in registry.specs.values():
        assert spec.description and len(spec.description) > 10, spec.name


def test_core_profile_names_all_exist(registry):
    assert CORE_TOOLS <= set(registry.specs)


def test_name_overrides_all_apply(registry):
    """A stale override key is dead weight and hides a rename."""
    live = {(spec.method, spec.path) for spec in registry.specs.values()}
    excluded = set(EXCLUDED_OPERATIONS)
    for key in NAME_OVERRIDES:
        assert key in live or key in excluded or key[1].startswith(EXCLUDED_PATH_PREFIXES), key


def test_mcp_endpoint_is_absent_from_openapi():
    """add_route bypasses OpenAPI, so no tool can ever call the MCP endpoint."""
    paths = app.openapi()["paths"]
    for path in ("/mcp", "/mcp/", "/api/mcp", "/api/mcp/"):
        assert path not in paths


def test_naming_is_stable_for_known_shapes():
    assert generate_tool_name("GET", "/api/invoices/", "invoices") == "invoices_list"
    assert generate_tool_name("GET", "/api/invoices/{invoice_id}", "invoices") == "invoices_get"
    assert generate_tool_name("POST", "/api/invoices/", "invoices") == "invoices_create"
    assert generate_tool_name("GET", "/api/ledgers/{ledger_id}/statement", "ledgers") == "ledgers_get_statement"
    assert generate_tool_name("DELETE", "/api/credit-notes/{cn_id}", "credit-notes") == "credit_notes_delete"


def test_prune_drops_titles_and_null_unions():
    pruned = prune({"title": "X", "anyOf": [{"type": "string"}, {"type": "null"}]})
    assert pruned == {"type": "string"}


def test_build_specs_rejects_a_duplicate_name(monkeypatch):
    """A collision must fail the build, not silently shadow a tool."""
    import src.mcp_server.registry as registry_module

    original = dict(registry_module.NAME_OVERRIDES)
    original[("GET", "/api/invoices/")] = "ledgers_list"
    monkeypatch.setattr(registry_module, "NAME_OVERRIDES", original)
    with pytest.raises(RegistryError, match="Duplicate tool name"):
        build_specs(app)
