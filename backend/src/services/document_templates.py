"""Company-defined document templates: HTML + CSS, rendered to PDF by WeasyPrint.

A template is an HTML document with placeholders (``{{ company.name }}``) and one
repeating block (``{% for item in items %}``). It goes through the same pipeline
as the built-in designs: :func:`src.services.pdf_paper.render_pdf`, which uses
WeasyPrint with the safe URL fetcher, so a template cannot load remote or local
files.

Safety:

* Templates are rendered by Jinja's ``ImmutableSandboxedEnvironment`` with HTML
  autoescaping on: no Python attribute tricks, no mutation, every value escaped.
* At save time :func:`validate_template` parses the template and rejects anything
  outside the documented variables (naming the offending variable), the ``safe``
  filter, ``{% autoescape %}`` blocks, and ``include`` / ``extends`` / ``import``.
* Tax variables (GST rates and amounts) exist only for document types that carry
  tax. A Bill of Supply or delivery challan template cannot use them, nor can any
  template of a composition company. When a document has no tax (a bill of supply,
  a composition dealer's quotation), the tax variables are not even in the
  context.

The registry below is the single source of truth for the variable palette shown in
the editor and the reference in the user guide.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from types import SimpleNamespace

from jinja2 import nodes
from jinja2.exceptions import SecurityError, TemplateError, TemplateSyntaxError
from jinja2.sandbox import ImmutableSandboxedEnvironment

from src.core.validation import GST_STATE_NAMES
from src.services.composition import BILL_OF_SUPPLY_TITLE, COMPOSITION_DECLARATION
from src.services.pdf_paper import is_thermal, page_css

DOCUMENT_TYPES: dict[str, str] = {
    "tax_invoice": "Tax Invoice",
    "bill_of_supply": "Bill of Supply",
    "quotation": "Quotation",
    "proforma": "Proforma Invoice",
    "credit_note": "Credit / Debit Note",
    "delivery_challan": "Delivery Challan",
}
# Document types whose templates may print GST. A Bill of Supply never does, and a
# delivery challan is not a tax document.
TAX_DOCUMENT_TYPES = frozenset({"tax_invoice", "quotation", "proforma", "credit_note"})
# Documents that must show the tax: Rule 46(m) for a tax invoice, Rule 53 for a
# credit or debit note.
TAX_REQUIRED_TYPES = {"tax_invoice": "A tax invoice", "credit_note": "A credit or debit note"}
TEMPLATE_PAPERS = ("a4", "a5", "thermal80", "thermal58")

MAX_HTML_LENGTH = 200_000
MAX_CSS_LENGTH = 100_000


@dataclass(frozen=True)
class Variable:
    path: str  # "company.name"; loop fields as "item.rate"
    group: str
    description: str
    example: str
    tax: bool = False  # GST variable: only for tax document types
    kind: str = "text"  # text / flag / list / loop (all escaped)


GROUPS = {
    "company": "Company",
    "customer": "Customer / ledger",
    "document": "Document",
    "items": "Line items (repeat for each line)",
    "totals": "Totals",
    "custom": "Custom fields",
}

V = Variable
VARIABLES: tuple[Variable, ...] = (
    # Company
    V("company.name", "company", "Company or trade name", "Asha Stores"),
    V("company.address", "company", "Full address as one block of text", "12 MG Road, Pune 411001"),
    V("company.address_lines", "company", "Address split into lines (loop over it)", "['12 MG Road', 'Pune 411001']", kind="list"),
    V("company.phone", "company", "Phone number", "98200 12345"),
    V("company.email", "company", "Email address", "hello@ashastores.in"),
    V("company.website", "company", "Website", "ashastores.in"),
    V("company.gstin", "company", "GSTIN", "27ABCDE1234F1Z5"),
    V("company.pan", "company", "PAN (from the GSTIN)", "ABCDE1234F"),
    V("company.state", "company", "State name", "Maharashtra"),
    V("company.state_code", "company", "Two-digit GST state code", "27"),
    V("company.bank_name", "company", "Bank name", "HDFC Bank"),
    V("company.bank_branch", "company", "Bank branch", "Kothrud"),
    V("company.account_name", "company", "Account holder name", "Asha Stores"),
    V("company.account_number", "company", "Account number", "50200012345678"),
    V("company.ifsc", "company", "IFSC code", "HDFC0001234"),
    V("company.upi_id", "company", "UPI ID of the first account shown on bills", "ashastores@hdfcbank"),
    V("company.logo", "company", "Logo as a data URL, for <img src=\"{{ company.logo }}\">. Empty if none", "data:image/png;base64,..."),
    V("company.additional_info", "company", "Extra company info from settings", "FSSAI 11521999000123"),
    V("company.registration_type", "company", "regular or composition", "regular"),
    # Customer
    V("customer.name", "customer", "Customer (ledger) name", "Sample Traders"),
    V("customer.billing_address", "customer", "Billing address", "5 Station Road, Nashik"),
    V("customer.billing_address_lines", "customer", "Billing address split into lines", "['5 Station Road', 'Nashik']", kind="list"),
    V("customer.shipping_address", "customer", "Shipping address (empty if same as billing)", "Godown 3, MIDC, Nashik"),
    V("customer.shipping_label", "customer", "Shipping address label", "Godown"),
    V("customer.gstin", "customer", "Customer GSTIN (empty if unregistered)", "27PQRSX5678K1Z2"),
    V("customer.phone", "customer", "Phone", "98220 54321"),
    V("customer.email", "customer", "Email (from the ledger)", "accounts@sampletraders.in"),
    V("customer.state", "customer", "State name, from the GSTIN", "Maharashtra"),
    V("customer.state_code", "customer", "State code, from the GSTIN", "27"),
    V("customer.place_of_supply", "customer", "Place of supply with state name", "Maharashtra (27)"),
    # Document
    V("document.type", "document", "Document type key: tax_invoice, bill_of_supply, quotation, proforma, credit_note, delivery_challan", "tax_invoice"),
    V("document.title", "document", "Printed title: Tax Invoice, Bill of Supply, Quotation...", "Tax Invoice"),
    V("document.number", "document", "Document number", "INV-0042"),
    V("document.date", "document", "Document date", "17 Dec 2026"),
    V("document.due_date", "document", "Due date (invoices), valid until (quotations)", "01 Jan 2027"),
    V("document.place_of_supply", "document", "Place of supply with state name", "Maharashtra (27)"),
    V("document.reverse_charge", "document", "Tax payable on reverse charge: Yes or No", "No", tax=True),
    V("document.is_interstate", "document", "True when the document carries IGST rather than CGST and SGST", "False", tax=True, kind="flag"),
    V("document.prices_include_tax", "document", "True when the rates typed on the document include GST", "False", tax=True, kind="flag"),
    V("document.is_bill_of_supply", "document", "True on a composition dealer's bill of supply", "False"),
    V("document.composition_declaration", "document", "The mandatory composition declaration (empty unless a bill of supply)", COMPOSITION_DECLARATION),
    V("document.terms", "document", "Terms and conditions text", "Goods once sold will not be taken back."),
    V("document.terms_lines", "document", "Terms split into lines", "['Goods once sold...', 'Subject to Pune jurisdiction']", kind="list"),
    V("document.notes", "document", "Reference notes on the document", "PO 4471"),
    V("document.signature_label", "document", "Signature block text", "For Asha Stores"),
    V("document.copy_label", "document", "Copy label", "Original for recipient"),
    V("document.status", "document", "active or cancelled", "active"),
    V("document.currency", "document", "Currency code", "INR"),
    V("document.reason", "document", "Reason (credit notes)", "Damaged in transit"),
    V("document.against", "document", "Invoice numbers a credit note is against", "INV-0040"),
    # Items
    V("items", "items", "The lines. Use {% for item in items %} ... {% endfor %}", "[...]", kind="loop"),
    V("item.sl_no", "items", "Serial number of the line", "1"),
    V("item.name", "items", "Product name", "Basmati Rice 5kg"),
    V("item.description", "items", "Line description", "New crop"),
    V("item.sku", "items", "Product SKU", "RICE-5"),
    V("item.hsn_sac", "items", "HSN or SAC code", "1006"),
    V("item.quantity", "items", "Quantity", "10"),
    V("item.unit", "items", "Unit", "Bag"),
    V("item.rate", "items", "Unit price, formatted", "₹450.00"),
    V("item.discount", "items", "Line discount, formatted (empty if none)", "₹50.00"),
    V("item.taxable_value", "items", "Taxable value (the value of supply on a bill of supply)", "₹4,450.00"),
    V("item.gst_rate", "items", "GST rate %", "5", tax=True),
    V("item.cgst", "items", "CGST amount", "₹111.25", tax=True),
    V("item.sgst", "items", "SGST amount", "₹111.25", tax=True),
    V("item.igst", "items", "IGST amount", "₹0.00", tax=True),
    V("item.total", "items", "Line total", "₹4,672.50"),
    # Totals
    V("totals.subtotal", "totals", "Sum of line values before the bill discount", "₹33,052.00"),
    V("totals.discount", "totals", "Bill discount taken before GST (empty if none)", "₹500.00"),
    V("totals.discount_after_tax", "totals", "Bill discount taken after GST, on older bills (empty if none)", "₹100.00", tax=True),
    V("totals.taxable_value", "totals", "Total taxable value (value of supply on a bill of supply)", "₹32,552.00"),
    V("totals.cgst", "totals", "Total CGST", "₹1,140.00", tax=True),
    V("totals.sgst", "totals", "Total SGST", "₹1,140.00", tax=True),
    V("totals.igst", "totals", "Total IGST", "₹0.00", tax=True),
    V("totals.total_tax", "totals", "Total GST", "₹2,280.00", tax=True),
    V("totals.tcs", "totals", "TCS collected (empty if none)", "₹0.00"),
    V("totals.round_off", "totals", "Round-off (empty if none)", "₹0.40"),
    V("totals.grand_total", "totals", "Grand total", "₹34,832.00"),
    V("totals.amount_in_words", "totals", "Grand total in words", "Thirty Four Thousand Eight Hundred Thirty Two Rupees Only"),
    V("totals.amount_paid", "totals", "Amount received against the bill", "₹10,000.00"),
    V("totals.balance_due", "totals", "Balance still due", "₹24,832.00"),
    # Custom
    V("custom.<name>", "custom", "Custom fields you define on the template (key = value), e.g. {{ custom.fssai }}", "11521999000123"),
)

_BY_PATH = {v.path: v for v in VARIABLES}
ROOTS = frozenset({"company", "customer", "document", "items", "totals", "custom"})
TAX_PATHS = frozenset(v.path for v in VARIABLES if v.tax)
# Jinja builtins a template may use without declaring them. No `range`: the data's
# own lists are the only things a template loops over.
_ALLOWED_GLOBALS = frozenset({"loop", "true", "false", "none", "True", "False", "None"})
# Filters are allow-listed: anything that can unescape output (safe, xmlattr), reach
# into objects (attr, map), or build a huge string from a small template (center,
# indent, wordwrap, format, slice) is left out.
_ALLOWED_FILTERS = frozenset({
    "abs", "batch", "capitalize", "count", "d", "default", "e", "escape", "first", "float",
    "int", "join", "last", "length", "list", "lower", "max", "min", "reject", "rejectattr",
    "replace", "reverse", "round", "select", "selectattr", "sort", "string", "striptags",
    "sum", "title", "trim", "truncate", "unique", "upper", "wordcount",
})
# Operators that can grow a string or a number without bound ("x" * 50000000, 9 ** 9 ** 9,
# "%099999999d" % 1). Refused when the template is saved and again while it renders.
_BLOCKED_OPERATORS = {nodes.Mul: "*", nodes.Pow: "**", nodes.Mod: "%"}
# Loops inside loops inside loops are plenty for a bill; deeper nesting only multiplies work.
MAX_LOOP_DEPTH = 3
# The rendered HTML of one document copy. A 500-line bill in the built-in designs is
# well under 1 MB.
MAX_OUTPUT_CHARS = 2_000_000
# Tags that have no place in a printed document and could act on the public share page.
# <meta charset> is fine; <meta http-equiv="refresh"> would redirect the share page.
_FORBIDDEN_TAGS = ("script", "iframe", "frame", "frameset", "object", "embed", "applet", "base", "form", "link")
# Matches only the start of a tag, so the scan is linear: a pattern that runs on to
# the closing ">" takes minutes on a template full of "<", and holds up every request.
_FORBIDDEN_TAG_RE = re.compile(r"<[\s/]*(" + "|".join(_FORBIDDEN_TAGS) + r")\b", re.IGNORECASE)
_HTTP_EQUIV_RE = re.compile(r"http-equiv", re.IGNORECASE)
_LOOP_SOURCES = {"items": "item", "company.address_lines": None, "customer.billing_address_lines": None, "document.terms_lines": None}
CUSTOM_KEY = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


def variables_for(document_types: list[str] | None, *, composition: bool) -> list[Variable]:
    """The palette for a template: tax variables only where tax can be printed."""
    allow_tax = tax_allowed(document_types or [], composition=composition)
    return [v for v in VARIABLES if allow_tax or not v.tax]


def tax_allowed(document_types: list[str], *, composition: bool) -> bool:
    if composition:
        return False
    return bool(document_types) and all(t in TAX_DOCUMENT_TYPES for t in document_types)


# ── Sandbox ──────────────────────────────────────────────────────────────────


class _Env(ImmutableSandboxedEnvironment):
    """The sandbox, with the operators that can blow up a render intercepted.

    Validation already refuses ``*``, ``**`` and ``%``; this is the second line for a
    template saved before a rule existed, and it caps ``+`` on strings.
    """

    intercepted_binops = frozenset({"*", "**", "%", "+"})

    def call_binop(self, context, operator, left, right):
        if operator in ("*", "**", "%"):
            raise SecurityError(f"the {operator} operator is not allowed in a document template")
        result = super().call_binop(context, operator, left, right)
        if isinstance(result, str) and len(result) > MAX_OUTPUT_CHARS:
            raise SecurityError("a value in the template grew too large")
        return result


def _capped_replace(eval_ctx, value, old, new, count=None):
    """``replace`` that cannot be chained into a giant string."""
    from jinja2.filters import do_replace

    if not old:
        raise SecurityError("replace needs some text to find")
    result = do_replace(eval_ctx, value, old, new, count)
    if len(result) > MAX_OUTPUT_CHARS:
        raise SecurityError("replace made a value too large")
    return result


def _environment() -> _Env:
    from jinja2.utils import pass_eval_context

    env = _Env(autoescape=True, trim_blocks=True, lstrip_blocks=True)
    env.filters = {name: f for name, f in env.filters.items() if name in _ALLOWED_FILTERS}
    env.filters["replace"] = pass_eval_context(_capped_replace)
    env.globals = {}
    return env


_ENV = _environment()


class TemplateValidationError(ValueError):
    def __init__(self, message: str, *, variable: str | None = None, line: int | None = None):
        super().__init__(message)
        self.variable = variable
        self.line = line


@dataclass
class ValidationResult:
    variables: list[str]
    uses_tax: bool


def _loop_depth(node, depth: int = 0) -> int:
    deepest = depth
    for child in node.iter_child_nodes():
        deepest = max(deepest, _loop_depth(child, depth + 1 if isinstance(child, nodes.For) else depth))
    return deepest


def _dotted(node) -> str | None:
    """``company.bank.name`` for a Getattr/Getitem chain rooted at a Name."""
    parts = []
    while isinstance(node, (nodes.Getattr, nodes.Getitem)):
        if isinstance(node, nodes.Getattr):
            parts.append(node.attr)
        elif isinstance(node.arg, nodes.Const) and isinstance(node.arg.value, str):
            parts.append(node.arg.value)
        elif isinstance(node.arg, nodes.Const) and isinstance(node.arg.value, int):
            parts.append("[]")  # items[0].name reads as item.name
        else:
            return None
        node = node.node
    if not isinstance(node, nodes.Name):
        return None
    parts.append(node.name)
    return ".".join(reversed(parts))


def validate_template(
    html: str, *, document_types: list[str], composition: bool, custom_keys: list[str] | None = None
) -> ValidationResult:
    """Parse ``html`` and check every variable against the registry.

    Raises :class:`TemplateValidationError` naming the first offending variable.
    """
    if len(html) > MAX_HTML_LENGTH:
        raise TemplateValidationError(f"The template is too long (over {MAX_HTML_LENGTH:,} characters).")
    try:
        ast = _ENV.parse(html)
        return _validate_ast(ast, html, document_types=document_types, composition=composition, custom_keys=custom_keys)
    except TemplateSyntaxError as exc:
        raise TemplateValidationError(f"Template syntax error on line {exc.lineno}: {exc.message}", line=exc.lineno) from exc
    except RecursionError as exc:
        raise TemplateValidationError("The template is nested too deeply. Simplify it.") from exc


def _refuse_forbidden_markup(source: str, *, what: str) -> None:
    match = _FORBIDDEN_TAG_RE.search(source)
    tag = match.group(1).lower() if match else None
    if match is None:
        match = _HTTP_EQUIV_RE.search(source)
        tag = "meta http-equiv"
    if match is not None:
        raise TemplateValidationError(
            f"The <{tag}> tag is not allowed in {what}.",
            variable=f"<{tag}>",
            line=source.count("\n", 0, match.start()) + 1,
        )


def _validate_ast(
    ast, html: str, *, document_types: list[str], composition: bool, custom_keys: list[str] | None
) -> ValidationResult:
    for blocked in (nodes.Include, nodes.Extends, nodes.Import, nodes.FromImport):
        found = next(iter(ast.find_all(blocked)), None)
        if found is not None:
            raise TemplateValidationError(
                "Templates cannot include, extend or import other templates.", line=found.lineno
            )
    for node in ast.find_all((nodes.EvalContextModifier, nodes.ScopedEvalContextModifier)):
        raise TemplateValidationError(
            "{% autoescape %} is not allowed: every value is escaped so customer data cannot change your layout.",
            line=node.lineno,
        )
    for node in ast.find_all(nodes.Filter):
        if node.name not in _ENV.filters:
            raise TemplateValidationError(
                f"The filter '{node.name}' is not allowed.", variable=node.name, line=node.lineno
            )
    for node in ast.find_all((nodes.Macro, nodes.CallBlock)):
        raise TemplateValidationError("Macros are not supported in document templates.", line=node.lineno)
    for node in ast.find_all((nodes.Assign, nodes.AssignBlock, nodes.With)):
        raise TemplateValidationError(
            "{% set %} and {% with %} are not supported in document templates: use the variables directly.",
            line=node.lineno,
        )
    for kind, symbol in _BLOCKED_OPERATORS.items():
        for node in ast.find_all(kind):
            raise TemplateValidationError(
                f"The {symbol} operator is not allowed in document templates.", variable=symbol, line=node.lineno
            )
    for node in ast.find_all(nodes.Call):
        # loop.cycle('odd', 'even') is the one call a template needs.
        func = node.node
        if not (isinstance(func, nodes.Getattr) and isinstance(func.node, nodes.Name) and func.node.name == "loop"):
            raise TemplateValidationError(
                "Templates cannot call functions or methods; use a filter such as |upper instead.",
                line=node.lineno,
            )
    depth = _loop_depth(ast)
    if depth > MAX_LOOP_DEPTH:
        raise TemplateValidationError(
            f"Loops can be nested at most {MAX_LOOP_DEPTH} deep (this template nests {depth}).",
        )
    _refuse_forbidden_markup(html, what="a document template")

    # Loop aliases: {% for item in items %} binds "item" to a line.
    aliases: dict[str, str] = {}
    local_names: set[str] = set()
    for loop in ast.find_all(nodes.For):
        source = _dotted(loop.iter) if not isinstance(loop.iter, nodes.Name) else loop.iter.name
        targets = [loop.target] if isinstance(loop.target, nodes.Name) else list(getattr(loop.target, "items", []))
        for target in targets:
            if not isinstance(target, nodes.Name):
                continue
            if source == "items":
                aliases[target.name] = "item"
            else:
                local_names.add(target.name)
    for assign in ast.find_all(nodes.Assign):
        for name in assign.target.find_all(nodes.Name) if not isinstance(assign.target, nodes.Name) else [assign.target]:
            local_names.add(name.name)

    allow_tax = tax_allowed(document_types, composition=composition)
    custom = set(custom_keys or [])
    seen: list[str] = []
    uses_tax = False
    attr_nodes = set()
    # What {{ ... }} prints, as opposed to what an {% if %} only tests.
    output_nodes = {
        id(node) for output in ast.find_all(nodes.Output) for node in output.find_all((nodes.Getattr, nodes.Getitem))
    }
    printed: set[str] = set()
    for node in ast.find_all((nodes.Getattr, nodes.Getitem)):
        path = _dotted(node)
        if path is None:
            if isinstance(node, nodes.Getattr) and not isinstance(node.node, (nodes.Getattr, nodes.Getitem, nodes.Name)):
                # "text".upper or (a ~ b).ljust: only the template's own variables can be read.
                raise TemplateValidationError(
                    f"'.{node.attr}' can only follow a template variable.", variable=node.attr, line=node.lineno
                )
            continue
        # Only the outermost lookup of a chain is checked; inner ones are its prefixes.
        attr_nodes.add(id(node.node))
        if id(node) in attr_nodes:
            continue
        if path.startswith("items.[]."):
            path = "item." + path[len("items.[]."):]
        elif path == "items.[]":
            continue
        root, _, rest = path.partition(".")
        if root in aliases:
            path = f"{aliases[root]}.{rest}"
        elif root in local_names or root in _ALLOWED_GLOBALS:
            continue
        line = node.lineno
        if path.startswith("custom."):
            key = path.split(".", 1)[1]
            if key not in custom:
                raise TemplateValidationError(
                    f"Unknown custom field '{path}'. Add '{key}' under Custom fields first.", variable=path, line=line
                )
            seen.append(path)
            continue
        variable = _BY_PATH.get(path)
        if variable is None or variable.kind == "loop":
            raise TemplateValidationError(f"Unknown variable '{path}'.", variable=path, line=line)
        if variable.tax:
            uses_tax = True
            if not allow_tax:
                raise TemplateValidationError(
                    f"'{path}' is a GST variable. "
                    + (
                        "A composition dealer's documents carry no tax, so tax variables are not available."
                        if composition
                        else "Tax variables are only for Tax Invoice, quotation, proforma and credit note templates, "
                        "never a Bill of Supply or delivery challan."
                    ),
                    variable=path,
                    line=line,
                )
        seen.append(path)
        if id(node) in output_nodes:
            printed.add(path)

    # Bare names: {{ company }} or an undeclared name.
    for node in ast.find_all(nodes.Name):
        if node.ctx != "load" or id(node) in attr_nodes:
            continue
        name = node.name
        if name in aliases or name in local_names or name in _ALLOWED_GLOBALS or name == "items":
            continue
        raise TemplateValidationError(
            f"Unknown variable '{name}'." if name not in ROOTS else f"'{name}' is a group: use a field such as '{name}.name'.",
            variable=name,
            line=node.lineno,
        )
    if not composition:
        _require_tax_amounts(document_types, printed, allow_tax=allow_tax)
    if "bill_of_supply" in document_types:
        _require_bill_of_supply_wording(html, set(seen))
    return ValidationResult(variables=sorted(set(seen)), uses_tax=uses_tax)


def _require_tax_amounts(document_types: list[str], printed: set[str], *, allow_tax: bool) -> None:
    """A tax invoice, credit note or debit note that shows no GST is not a valid one."""
    needs = next((t for t in document_types if t in TAX_REQUIRED_TYPES), None)
    if needs is None:
        return
    if not allow_tax:
        other = next(DOCUMENT_TYPES[t] for t in document_types if t not in TAX_DOCUMENT_TYPES)
        raise TemplateValidationError(
            f"{TAX_REQUIRED_TYPES[needs]} must show the GST amounts and a {other} cannot, "
            f"so one template cannot be for both. Make a separate template for the {other}."
        )
    if "totals.total_tax" in printed:
        return
    if all(f"totals.{tax}" in printed or f"item.{tax}" in printed for tax in ("cgst", "sgst", "igst")):
        return
    raise TemplateValidationError(
        f"{TAX_REQUIRED_TYPES[needs]} must show the GST amounts. "
        "Add {{ totals.total_tax }} or the CGST, SGST and IGST lines.",
        variable="totals.total_tax",
    )


def _require_bill_of_supply_wording(html: str, used: set[str]) -> None:
    """Section 31(3)(c) and Rule 49 name the document; Rule 5(1)(g) requires the declaration."""
    lowered = " ".join(html.lower().split())
    if "document.title" not in used and BILL_OF_SUPPLY_TITLE.lower() not in lowered:
        raise TemplateValidationError(
            "A Bill of Supply template must print the title: add {{ document.title }} "
            "(or the words \"Bill of Supply\").",
            variable="document.title",
        )
    if "document.composition_declaration" not in used and COMPOSITION_DECLARATION.lower() not in lowered:
        raise TemplateValidationError(
            "A Bill of Supply template must print the composition declaration: add "
            "{{ document.composition_declaration }}.",
            variable="document.composition_declaration",
        )


def ensure_bill_of_supply_wording(rendered: str) -> str:
    """Put the title and declaration on a rendered bill of supply that lacks them.

    Saving already insists on both; a template can still hide them behind an
    {% if %}, so the print checks its own output and adds what is missing at the top.
    """
    text = " ".join(re.sub(r"<[^<>]+>", " ", rendered).lower().split())
    missing = []
    if BILL_OF_SUPPLY_TITLE.lower() not in text:
        missing.append(f'<div style="text-align:center;font-weight:bold;font-size:14pt">{BILL_OF_SUPPLY_TITLE.upper()}</div>')
    if COMPOSITION_DECLARATION.lower() not in text:
        missing.append(f'<div style="text-align:center;font-size:9pt">{COMPOSITION_DECLARATION}</div>')
    if not missing:
        return rendered
    banner = "".join(missing)
    match = re.search(r"<body[^<>]*>", rendered, re.IGNORECASE)
    if match:
        return rendered[: match.end()] + banner + rendered[match.end():]
    return banner + rendered


def validate_css(css: str) -> None:
    if len(css) > MAX_CSS_LENGTH:
        raise TemplateValidationError(f"The CSS is too long (over {MAX_CSS_LENGTH:,} characters).")
    if re.search(r"</\s*style", css, re.IGNORECASE):
        raise TemplateValidationError("The CSS cannot contain '</style>'.")
    _refuse_forbidden_markup(css, what="the CSS")


# ── Rendering ────────────────────────────────────────────────────────────────


def compose_html(html_body: str, css: str, paper: str) -> str:
    """Put the page size and the user's CSS in front of the rendered template."""
    rule = page_css(paper, a4_margin="12mm", a5_margin="8mm") if not is_thermal(paper) else "@page { margin: 2mm; }"
    style = f"<style>{rule}\n{css}</style>"
    lowered = html_body.lower()
    head_at = lowered.find("</head>")
    if head_at != -1:
        return html_body[:head_at] + style + html_body[head_at:]
    if "<html" in lowered:
        body_at = lowered.find("<body")
        return html_body[:body_at] + f"<head><meta charset=\"utf-8\">{style}</head>" + html_body[body_at:]
    return f"<!DOCTYPE html><html><head><meta charset=\"utf-8\">{style}</head><body>{html_body}</body></html>"


def scrub_html(html: str) -> str:
    """Disarm tags a printed document never needs and that could act in a browser.

    Saving refuses them, but a template can still put one together while it renders
    (``<{{ 'script' }}>``). This runs on the finished page, CSS included, because the
    public share page shows that page in a browser. Nothing is removed, only escaped
    or renamed: removing a tag can join the text around it into a new one.
    """
    html = _FORBIDDEN_TAG_RE.sub(lambda match: "&lt;" + match.group(0)[1:], html)
    return _HTTP_EQUIV_RE.sub("data-http-equiv", html)


def _render_body(html: str, context: dict) -> str:
    """Render in this process, streaming so a runaway template stops at the size cap."""
    try:
        parts: list[str] = []
        size = 0
        for chunk in _ENV.from_string(html).generate(**context):
            size += len(chunk)
            if size > MAX_OUTPUT_CHARS:
                raise TemplateValidationError(
                    f"The template produces too much output (over {MAX_OUTPUT_CHARS:,} characters)."
                )
            parts.append(chunk)
    except SecurityError as exc:
        raise TemplateValidationError(f"Not allowed in a template: {exc}") from exc
    except TemplateError as exc:
        raise TemplateValidationError(f"The template could not be rendered: {exc}") from exc
    except (MemoryError, RecursionError) as exc:
        raise TemplateValidationError("The template needs too much memory to render.") from exc
    return "".join(parts)


def render_template_html_inline(html: str, css: str, context: dict, *, paper: str) -> str:
    """Render without the worker process. Only the worker itself should call this."""
    return scrub_html(compose_html(_render_body(html, context), css, paper))


def render_template_pdf_inline(html: str, css: str, context: dict, *, paper: str) -> bytes:
    from src.services.pdf_paper import render_pdf

    return render_pdf(render_template_html_inline(html, css, context, paper=paper), paper)


def render_template_html(html: str, css: str, context: dict, *, paper: str) -> str:
    """Render a user template to HTML in a worker with time and memory limits."""
    from src.services.template_sandbox import run_limited

    return run_limited("template_html", html, css, context, paper)


def render_template_pdf(html: str, css: str, context: dict, *, paper: str) -> bytes:
    """Render a user template to a PDF (Jinja and WeasyPrint) in a limited worker."""
    from src.services.template_sandbox import run_limited

    return run_limited("template_pdf", html, css, context, paper)


class TemplateDocument(str):
    """The finished HTML of a document drawn with a company's own template.

    The mark tells :func:`src.services.document_template_store.document_pdf` to make
    the PDF in the limited worker: the page is only as well behaved as its author.
    """


def render_document_pdf(html: str | list[str], paper: str) -> bytes:
    """A finished template page (or one per copy) to a PDF, in the limited worker."""
    from src.services.template_sandbox import run_limited

    pages = str(html) if isinstance(html, str) else [str(page) for page in html]
    return run_limited("document_pdf", pages, paper)


# ── Context ──────────────────────────────────────────────────────────────────


def _money(value, currency: str | None) -> str:
    from src.core.currency import format_currency

    return format_currency(float(value or 0), currency)


def _opt_money(value, currency: str | None) -> str:
    return _money(value, currency) if value not in (None, 0) and Decimal(str(value)) != 0 else ""


def _fmt_date(value) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        value = value.date()
    return value.strftime("%d %b %Y") if isinstance(value, date) else str(value)


def _lines(text: str | None) -> list[str]:
    return [line.strip() for line in (text or "").splitlines() if line.strip()]


def _state(code: str | None) -> tuple[str, str]:
    code = (code or "")[:2]
    return (GST_STATE_NAMES.get(code, ""), code) if code else ("", "")


def _pos(code: str | None) -> str:
    name, code = _state(code)
    return f"{name} ({code})" if name else (code or "")


def _qty(value) -> str:
    d = Decimal(str(value or 0)).normalize()
    return f"{d:f}"


def _rate(value) -> str:
    d = Decimal(str(value or 0)).normalize()
    return f"{d:f}"


def _line_tax(item, interstate: bool):
    """The line's GST split as the built-in designs print it.

    A credit note line stores only its tax, not the CGST, SGST and IGST.
    """
    from src.services.pdf_templates.design_parts import line_tax

    fields = ("gst_rate", "tax_amount", "cgst_amount", "sgst_amount", "igst_amount")
    return line_tax(SimpleNamespace(**{f: getattr(item, f, None) for f in fields}), interstate)


def _line_discount(item, *, tax_inclusive: bool) -> Decimal:
    """The line's own discount, in the same terms (with or without GST) as its rate."""
    from src.services.invoice_discounts import item_discount_amount
    from src.services.pdf_templates.builders import _line_discount_gross

    if not (getattr(item, "discount_type", None) and getattr(item, "discount_value", None)):
        return Decimal("0")
    return _line_discount_gross(item) if tax_inclusive else item_discount_amount(item, tax_inclusive=False)


def _is_interstate(doc, supply_code: str, company_code: str) -> bool:
    """IGST rather than CGST and SGST: the document's own tax says so, else the two states."""
    if (getattr(doc, "igst_amount", None) or 0) > 0:
        return True
    if (getattr(doc, "cgst_amount", None) or 0) + (getattr(doc, "sgst_amount", None) or 0) > 0:
        return False
    return bool(supply_code and company_code and supply_code != company_code)


def build_context(
    doc,
    *,
    document_type: str,
    company,
    products: dict | None = None,
    bank_account=None,
    ledger=None,
    amount_paid=None,
    copy_label: str = "",
    custom: dict | None = None,
    against: list[str] | None = None,
    place_of_supply: str | None = None,
) -> dict:
    """The template context for an invoice, quotation, credit note or challan.

    ``doc`` is the stored document. Its company and customer snapshot columns are
    used when it has them (invoices, quotations, challans); a credit note has none,
    so the company profile, ``ledger`` and the invoice's ``place_of_supply`` fill in.
    """
    from src.services.pdf_templates.builders import _amount_in_words_indian

    products = products or {}
    currency = getattr(doc, "company_currency_code", None) or getattr(company, "currency_code", None) or "INR"
    no_tax = document_type in ("bill_of_supply", "delivery_challan") or bool(getattr(doc, "bill_of_supply", False))
    composition = (getattr(company, "gst_registration_type", None) == "composition")
    tax_visible = not no_tax and not composition

    def snap(field: str, fallback: str | None = None):
        value = getattr(doc, f"company_{field}", None)
        return value if value else fallback

    gstin = snap("gst", getattr(company, "gst", None)) or ""
    c_state, c_code = _state(gstin)
    logo = ""
    logo_data = getattr(doc, "company_logo_data", None) or getattr(company, "logo_data", None)
    logo_mime = getattr(doc, "company_logo_mime_type", None) or getattr(company, "logo_mime_type", None)
    if logo_data and logo_mime:
        logo = f"data:{logo_mime};base64,{logo_data}"
    address = snap("address", getattr(company, "address", None)) or ""
    company_ctx = {
        "name": snap("name", getattr(company, "name", None)) or "",
        "address": address,
        "address_lines": _lines(address),
        "phone": snap("phone", getattr(company, "phone_number", None)) or "",
        "email": snap("email", getattr(company, "email", None)) or "",
        "website": snap("website", getattr(company, "website", None)) or "",
        "gstin": gstin,
        "pan": gstin[2:12] if len(gstin) >= 12 else (getattr(company, "pan", None) or ""),
        "state": c_state,
        "state_code": c_code,
        "bank_name": snap("bank_name", getattr(bank_account, "bank_name", None) or getattr(company, "bank_name", None)) or "",
        "bank_branch": snap("branch_name", getattr(bank_account, "branch_name", None) or getattr(company, "branch_name", None)) or "",
        "account_name": snap("account_name", getattr(bank_account, "account_name", None) or getattr(company, "account_name", None)) or "",
        "account_number": snap("account_number", getattr(bank_account, "account_number", None) or getattr(company, "account_number", None)) or "",
        "ifsc": snap("ifsc_code", getattr(bank_account, "ifsc_code", None) or getattr(company, "ifsc_code", None)) or "",
        "upi_id": getattr(bank_account, "upi_vpa", None) or "",
        "logo": logo,
        "additional_info": snap("additional_info", getattr(company, "additional_company_info", None)) or "",
        "registration_type": getattr(company, "gst_registration_type", None) or "regular",
    }

    ledger_gst = getattr(doc, "ledger_gst", None) or getattr(ledger, "gst", None) or ""
    l_state, l_code = _state(ledger_gst)
    billing = getattr(doc, "ledger_address", None) or getattr(ledger, "address", None) or ""
    pos = getattr(doc, "place_of_supply", None) or place_of_supply
    customer_ctx = {
        "name": getattr(doc, "ledger_name", None) or getattr(ledger, "name", None) or "",
        "billing_address": billing,
        "billing_address_lines": _lines(billing),
        "shipping_address": getattr(doc, "shipping_address", None) or "",
        "shipping_label": getattr(doc, "shipping_address_label", None) or "",
        "gstin": ledger_gst,
        "phone": getattr(doc, "ledger_phone", None) or getattr(ledger, "phone_number", None) or "",
        "email": getattr(ledger, "email", None) or "",
        "state": l_state,
        "state_code": l_code,
        "place_of_supply": _pos(pos or l_code or c_code),
    }

    number = (
        getattr(doc, "invoice_number", None) or getattr(doc, "quotation_number", None)
        or getattr(doc, "credit_note_number", None) or getattr(doc, "challan_number", None) or ""
    )
    doc_date = (
        getattr(doc, "invoice_date", None) or getattr(doc, "quotation_date", None)
        or getattr(doc, "credit_note_date", None) or getattr(doc, "challan_date", None)
    )
    due = getattr(doc, "due_date", None) or getattr(doc, "valid_until", None)
    if document_type == "credit_note":
        title = "Debit Note" if getattr(doc, "direction", None) == "inward" else "Credit Note"
    elif document_type == "bill_of_supply":
        title = BILL_OF_SUPPLY_TITLE
    else:
        title = DOCUMENT_TYPES[document_type]
        if document_type == "tax_invoice" and not ledger_gst:
            title = "Tax Invoice"
    terms = getattr(doc, "company_terms_text", None) or getattr(doc, "terms_text", None) or ""
    is_bos = document_type == "bill_of_supply" or bool(getattr(doc, "bill_of_supply", False))
    document_ctx = {
        "type": document_type,
        "title": title,
        "number": number,
        "date": _fmt_date(doc_date),
        "due_date": _fmt_date(due),
        "place_of_supply": customer_ctx["place_of_supply"],
        "is_bill_of_supply": is_bos,
        "composition_declaration": COMPOSITION_DECLARATION if (is_bos or composition) else "",
        "terms": terms,
        "terms_lines": _lines(terms),
        "notes": getattr(doc, "reference_notes", None) or "",
        "signature_label": f"For {company_ctx['name']}" if company_ctx["name"] else "Authorised signatory",
        "copy_label": copy_label,
        "status": getattr(doc, "status", None) or "active",
        "currency": currency,
        "reason": getattr(doc, "reason", None) or "",
        "against": ", ".join(against or []),
    }
    interstate = _is_interstate(doc, pos or l_code, c_code)
    tax_inclusive = bool(getattr(doc, "tax_inclusive", False)) and not no_tax
    if tax_visible:
        document_ctx["reverse_charge"] = "No"
        document_ctx["is_interstate"] = interstate
        document_ctx["prices_include_tax"] = tax_inclusive

    items_ctx = []
    subtotal = Decimal("0")
    for idx, item in enumerate(getattr(doc, "items", None) or [], start=1):
        product = products.get(item.product_id)
        taxable = Decimal(str(item.taxable_amount or 0))
        subtotal += taxable + Decimal(str(getattr(item, "bill_discount_amount", None) or 0))
        line = {
            "sl_no": idx,
            "name": getattr(product, "name", None) or f"Product #{item.product_id}",
            "description": getattr(item, "description", None) or "",
            "sku": getattr(product, "sku", None) or "",
            "hsn_sac": getattr(item, "hsn_sac", None) or getattr(product, "hsn_sac", None) or "",
            "quantity": _qty(item.quantity),
            "unit": getattr(product, "unit", None) or "",
            "rate": _money(item.unit_price, currency),
            "discount": _opt_money(_line_discount(item, tax_inclusive=tax_inclusive), currency),
            "taxable_value": _money(taxable, currency),
            "total": _money(item.line_total if not no_tax else taxable, currency),
        }
        if tax_visible:
            split = _line_tax(item, interstate)
            line.update(
                gst_rate=_rate(item.gst_rate),
                cgst=_money(split.cgst, currency),
                sgst=_money(split.sgst, currency),
                igst=_money(split.igst, currency),
            )
        items_ctx.append(line)

    total = getattr(doc, "total_amount", None) or 0
    if document_type == "delivery_challan":
        total = getattr(doc, "taxable_amount", None) or 0
    paid = Decimal(str(amount_paid or 0))
    totals_ctx = {
        "subtotal": _money(subtotal, currency),
        "discount": _opt_money(subtotal - Decimal(str(getattr(doc, "taxable_amount", 0) or 0)), currency)
        if subtotal > Decimal(str(getattr(doc, "taxable_amount", 0) or 0)) else "",
        "taxable_value": _money(getattr(doc, "taxable_amount", None), currency),
        "tcs": _opt_money(getattr(doc, "tcs_amount", None), currency),
        "round_off": _opt_money(getattr(doc, "round_off_amount", None), currency),
        "grand_total": _money(total, currency),
        "amount_in_words": _amount_in_words_indian(float(total or 0), currency),
        "amount_paid": _money(paid, currency),
        "balance_due": _money(Decimal(str(total or 0)) - paid, currency),
    }
    if tax_visible:
        from src.services.invoice_discounts import invoice_discount_amount, takes_discount_before_tax
        from src.services.pdf_templates.design_parts import bill_tax

        tax = bill_tax(
            SimpleNamespace(**{
                f: getattr(doc, f, None) for f in ("cgst_amount", "sgst_amount", "igst_amount", "total_tax_amount")
            }),
            interstate,
        )
        after_tax = Decimal("0")
        if getattr(doc, "discount_type", None) and getattr(doc, "discount_value", None) and not takes_discount_before_tax(doc):
            after_tax = invoice_discount_amount(doc)
        totals_ctx.update(
            cgst=_money(tax.cgst, currency),
            sgst=_money(tax.sgst, currency),
            igst=_money(tax.igst, currency),
            total_tax=_money(tax.cgst + tax.sgst + tax.igst, currency),
            discount_after_tax=_opt_money(after_tax, currency),
        )

    return {
        "company": company_ctx,
        "customer": customer_ctx,
        "document": document_ctx,
        "items": items_ctx,
        "totals": totals_ctx,
        "custom": dict(custom or {}),
    }


def sample_context(document_type: str, *, composition: bool, custom: dict | None = None) -> dict:
    """The context the editor preview uses: every variable's example value."""
    no_tax = composition or document_type not in TAX_DOCUMENT_TYPES
    ctx: dict[str, dict] = {"company": {}, "customer": {}, "document": {}, "totals": {}}
    for v in VARIABLES:
        if v.tax and no_tax:
            continue
        root, _, field = v.path.partition(".")
        if root not in ctx or not field:
            continue
        value = v.example
        if v.kind == "list":
            value = [part.strip(" '") for part in v.example.strip("[]").split("',")]
        ctx[root][field] = value
    ctx["company"]["logo"] = ""
    ctx["company"]["registration_type"] = "composition" if composition else "regular"
    bos = document_type == "bill_of_supply"
    title = BILL_OF_SUPPLY_TITLE if bos else DOCUMENT_TYPES.get(document_type, "Tax Invoice")
    ctx["document"].update(
        type=document_type,
        title=title,
        is_bill_of_supply=bos,
        composition_declaration=COMPOSITION_DECLARATION if (bos or composition) else "",
    )
    if document_type != "credit_note":
        ctx["document"].update(against="", reason="")
    lines = [
        ("Smartphone X2", "Black, 128 GB", "8517", "2", "Pcs", "₹9,999.00", "₹19,998.00", "18", "₹1,799.82", "₹23,597.64"),
        ("Basmati Rice 5kg", "", "1006", "10", "Bag", "₹450.00", "₹4,500.00", "5", "₹112.50", "₹4,725.00"),
    ]
    items = []
    for i, (name, desc, hsn, qty, unit, rate, taxable, gst, half, total) in enumerate(lines, start=1):
        line = {
            "sl_no": i, "name": name, "description": desc, "sku": "", "hsn_sac": hsn, "quantity": qty,
            "unit": unit, "rate": rate, "discount": "", "taxable_value": taxable,
            "total": taxable if no_tax else total,
        }
        if not no_tax:
            line.update(gst_rate=gst, cgst=half, sgst=half, igst="₹0.00")
        items.append(line)
    ctx["items"] = items
    # Totals that add up from the two sample lines, so the preview never shows
    # a total that disagrees with its own rows or words.
    from src.services.pdf_templates.builders import _amount_in_words_indian

    taxable = 19998.00 + 4500.00
    tax = 0.0 if no_tax else round(2 * (1799.82 + 112.50), 2)
    grand = round(taxable + tax)
    round_off = round(grand - (taxable + tax), 2)
    paid = 10000.00

    def rupees(value: float) -> str:
        return f"₹{value:,.2f}"

    ctx["totals"].update(
        subtotal=rupees(taxable),
        discount="",
        tcs="",
        taxable_value=rupees(taxable),
        round_off=rupees(round_off) if round_off else "",
        grand_total=rupees(grand),
        amount_in_words=_amount_in_words_indian(float(grand), "INR"),
        amount_paid=rupees(paid),
        balance_due=rupees(grand - paid),
    )
    if not no_tax:
        ctx["document"].update(is_interstate=False, prices_include_tax=False)
        half = round(tax / 2, 2)
        ctx["totals"].update(cgst=rupees(half), sgst=rupees(half), igst=rupees(0), total_tax=rupees(tax), discount_after_tax="")
    ctx["custom"] = dict(custom or {})
    return ctx


_STARTER_TOP = """<!-- Simple Invoicing document template. Variables: see the palette. -->
<div class="head">
  {% if company.logo %}<img class="logo" src="{{ company.logo }}" alt="">{% endif %}
  <div>
    <h1>{{ company.name }}</h1>
    {% for line in company.address_lines %}<div>{{ line }}</div>{% endfor %}
    {% if company.gstin %}<div>GSTIN {{ company.gstin }}</div>{% endif %}
  </div>
</div>
<h2 class="title">{{ document.title }}</h2>
{% if document.status == "cancelled" %}<p class="cancelled">Cancelled</p>{% endif %}
"""

_STARTER_SIGN = """<p class="words">{{ totals.amount_in_words }}</p>
<div class="sign">{% if company.name %}For {{ company.name }}{% endif %}<div class="space"></div>Authorised Signatory</div>
"""

# For documents that carry no tax: a bill of supply, a delivery challan, and every
# document of a composition company.
STARTER_HTML = _STARTER_TOP + """{% if document.composition_declaration %}<p class="declaration">{{ document.composition_declaration }}</p>{% endif %}
<table class="meta">
  <tr><td>No. <b>{{ document.number }}</b></td><td>Date <b>{{ document.date }}</b></td></tr>
  <tr><td colspan="2">Bill to: <b>{{ customer.name }}</b>{% if customer.gstin %} &middot; GSTIN {{ customer.gstin }}{% endif %}<br>{{ customer.billing_address }}</td></tr>
</table>
<table class="lines">
  <thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead>
  <tbody>
  {% for item in items %}
    <tr><td>{{ item.sl_no }}</td><td>{{ item.name }}{% if item.description %}<br><small>{{ item.description }}</small>{% endif %}</td>
    <td>{{ item.hsn_sac }}</td><td class="r">{{ item.quantity }} {{ item.unit }}</td><td class="r">{{ item.rate }}</td><td class="r">{{ item.total }}</td></tr>
  {% endfor %}
  </tbody>
</table>
<p class="total">Total <b>{{ totals.grand_total }}</b></p>
""" + _STARTER_SIGN

# For documents that carry tax. Every row the grand total is made of is printed, so
# the numbers on the paper add up.
STARTER_TAX_HTML = _STARTER_TOP + """<table class="meta">
  <tr><td>No. <b>{{ document.number }}</b></td><td>Date <b>{{ document.date }}</b></td></tr>
  <tr><td colspan="2">Bill to: <b>{{ customer.name }}</b>{% if customer.gstin %} &middot; GSTIN {{ customer.gstin }}{% endif %}<br>{{ customer.billing_address }}<br>Place of supply: {{ document.place_of_supply }}</td></tr>
  {% if document.against %}<tr><td colspan="2">Against invoice <b>{{ document.against }}</b>{% if document.reason %} &middot; {{ document.reason }}{% endif %}</td></tr>{% endif %}
</table>
<table class="lines">
  <thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate{% if document.prices_include_tax %} (incl. GST){% endif %}</th><th class="r">Taxable</th><th class="r">GST %</th><th class="r">Amount</th></tr></thead>
  <tbody>
  {% for item in items %}
    <tr><td>{{ item.sl_no }}</td><td>{{ item.name }}{% if item.description %}<br><small>{{ item.description }}</small>{% endif %}{% if item.discount %}<br><small>Discount {{ item.discount }}</small>{% endif %}</td>
    <td>{{ item.hsn_sac }}</td><td class="r">{{ item.quantity }} {{ item.unit }}</td><td class="r">{{ item.rate }}</td><td class="r">{{ item.taxable_value }}</td><td class="r">{{ item.gst_rate }}%</td><td class="r">{{ item.total }}</td></tr>
  {% endfor %}
  </tbody>
</table>
<table class="sums">
  {% if totals.discount %}
  <tr><td>Subtotal</td><td class="r">{{ totals.subtotal }}</td></tr>
  <tr><td>Discount</td><td class="r">- {{ totals.discount }}</td></tr>
  {% endif %}
  <tr><td>Taxable value</td><td class="r">{{ totals.taxable_value }}</td></tr>
  {% if document.is_interstate %}
  <tr><td>IGST</td><td class="r">{{ totals.igst }}</td></tr>
  {% else %}
  <tr><td>CGST</td><td class="r">{{ totals.cgst }}</td></tr>
  <tr><td>SGST</td><td class="r">{{ totals.sgst }}</td></tr>
  {% endif %}
  <tr><td>Total GST</td><td class="r">{{ totals.total_tax }}</td></tr>
  {% if totals.discount_after_tax %}<tr><td>Discount</td><td class="r">- {{ totals.discount_after_tax }}</td></tr>{% endif %}
  {% if totals.tcs %}<tr><td>TCS</td><td class="r">{{ totals.tcs }}</td></tr>{% endif %}
  {% if totals.round_off %}<tr><td>Round off</td><td class="r">{{ totals.round_off }}</td></tr>{% endif %}
  <tr class="grand"><td>Total</td><td class="r">{{ totals.grand_total }}</td></tr>
</table>
""" + _STARTER_SIGN

STARTER_CSS = """body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #1f2933; }
.head { display: flex; gap: 12px; align-items: center; border-bottom: 2px solid #0f766e; padding-bottom: 8px; }
.logo { max-height: 48px; }
h1 { font-size: 16pt; margin: 0; }
.title { text-align: center; letter-spacing: 0.1em; text-transform: uppercase; margin: 12px 0 2px; }
.cancelled { text-align: center; font-weight: bold; text-transform: uppercase; border: 1.5pt solid #1f2933; padding: 4px; }
.declaration { text-align: center; font-weight: bold; font-size: 9pt; margin: 0 0 8px; }
table { width: 100%; border-collapse: collapse; }
.meta { margin-bottom: 8px; }
.meta td { padding: 4px 0; }
.lines th, .lines td { border-bottom: 0.5pt solid #cbd2d9; padding: 4px; text-align: left; }
.lines th { background: #f0f4f8; }
.r, .lines .r { text-align: right; white-space: nowrap; }
.sums { width: 45%; margin: 10px 0 0 55%; page-break-inside: avoid; }
.sums td { padding: 3px 4px; white-space: nowrap; }
.grand td { border-top: 1pt solid #1f2933; font-size: 13pt; font-weight: bold; }
.total { text-align: right; font-size: 13pt; margin-top: 10px; }
.words { text-align: right; font-style: italic; }
.sign { text-align: right; margin-top: 24px; page-break-inside: avoid; }
.space { height: 40px; }
"""
