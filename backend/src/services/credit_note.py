from datetime import datetime, time
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.core.document_limits import QUANTITY_STORAGE_CUTOFF
from src.core.validation import gst_rate_warning
from src.models.buyer import Buyer as Ledger
from src.models.credit_note import CreditNote, CreditNoteInvoiceRef, CreditNoteItem
from src.models.inventory import Inventory
from src.models.invoice import Invoice, InvoiceItem
from src.models.product import Product
from src.models.product_serial import ProductSerial
from src.schemas.credit_note import CreditNoteCreate, CreditNoteOut
from src.services.financial_year import get_active_fy, get_fy_for_date
from src.services.credit_note_deadline import section34_warning
from src.services.serial_service import SerialManager
from src.services.series import generate_next_number
from src.services.gst_tax_service import (
    company_state_code,
    default_place_of_supply,
    gstr1_section,
    india_today,
    invoice_is_interstate,
    money as _money,
)
from src.services.inventory_service import InventoryManager, defer_shortfall, shortfall_detail
from src.services.company_access import company_scope
from src.services.invoice_discounts import DiscountedLine, discounted_line_amounts


def _plain(quantity) -> str:
    """A quantity without trailing zeros: 3, not 3.000."""
    return f"{Decimal(str(quantity)).normalize():f}"


def _return_note(credit_note_number: str) -> str:
    """The mark a return stamps on each unit it takes back.

    Serials have no column pointing at the credit note, so the ones it moved
    carry their own link back to it — this is what lets one of several returns
    against the same invoice be cancelled without disturbing the units the
    others brought in.
    """
    return f"Returned on credit note {credit_note_number}"


def _supplier_return_note(credit_note_number: str) -> str:
    """The mark a purchase return stamps on each unit it sends back.

    A separate namespace from `_return_note` so the two kinds of return can
    never reverse each other's units.
    """
    return f"Returned to supplier on credit note {credit_note_number}"


def credit_note_line_serials(db: Session, cn: CreditNote) -> list[list[str]]:
    """The serials each line of *cn* took back or sent back, in line order, for its PDF.

    Read from the mark the return stamped on the units. The mark is all there
    is: a unit returned again on a later note, written off since, or let go by
    cancelling this note no longer carries it. So a product whose marked units
    do not add up to what its lines returned prints none, rather than a partial
    list. A product on two lines is shared out by the bill the unit went out or
    came in on, and prints none when that cannot tell the lines apart.
    """
    items = list(cn.items or [])
    out: list[list[str]] = [[] for _ in items]
    product_ids = {item.product_id for item in items if item.product_id}
    if cn.credit_note_type != "return" or cn.status != "active" or not product_ids:
        return out

    inward = cn.direction == "inward"
    mark = (_supplier_return_note if inward else _return_note)(cn.credit_note_number)
    rows = (
        db.query(ProductSerial)
        .filter(
            ProductSerial.product_id.in_(product_ids),
            ProductSerial.note == mark,
            company_scope(ProductSerial.company_id, cn.company_id),
        )
        .order_by(ProductSerial.id.asc())
        .all()
    )
    units: dict[int, list[ProductSerial]] = {}
    for row in rows:
        units.setdefault(row.product_id, []).append(row)
    lines: dict[int, list[int]] = {}
    for index, item in enumerate(items):
        lines.setdefault(item.product_id, []).append(index)

    for product_id, indexes in lines.items():
        pool = units.get(product_id, [])
        if sum(int(items[i].quantity) for i in indexes) != len(pool):
            continue
        if len(indexes) == 1:
            out[indexes[0]] = [row.serial_number for row in pool]
            continue
        bills = [items[i].invoice_id for i in indexes]
        if None in bills or len(set(bills)) != len(bills):
            continue
        for i in indexes:
            # The bill a returned unit went out on is replaced when it is sold again.
            mine = [
                row.serial_number
                for row in pool
                if (row.purchase_invoice_id if inward else row.sales_invoice_id) == items[i].invoice_id
            ]
            if len(mine) == int(items[i].quantity):
                out[i] = mine
    return out


def _pro_rata(amount: Decimal, before: Decimal, quantity: Decimal, whole: Decimal) -> Decimal:
    """A return's share of a line amount, given how many units earlier returns took.

    The difference of two running totals, so a line returned in parts adds back
    to exactly what it charged, however each part rounds.
    """
    return _money(amount * (before + quantity) / whole) - _money(amount * before / whole)


def _change_inventory_quantity(
    db: Session,
    product_id: int,
    quantity_delta: Decimal | int,
    *,
    context: str,
    company_id: int | None = None,
    document: str | None = None,
) -> None:
    inventory_query = db.query(Inventory).filter(Inventory.product_id == product_id)
    if company_id is not None:
        inventory_query = inventory_query.filter(company_scope(Inventory.company_id, company_id))
    inventory = inventory_query.with_for_update().first()
    if not inventory:
        inventory = Inventory(product_id=product_id, quantity=0, company_id=company_id)
        db.add(inventory)
        db.flush()

    new_quantity = Decimal(str(inventory.quantity)) + quantity_delta
    if new_quantity < 0 and not defer_shortfall(db, product_id):
        raise HTTPException(
            status_code=400,
            detail=(
                shortfall_detail(
                    "return",
                    document,
                    inventory.product.name if inventory.product else None,
                    Decimal(str(inventory.quantity)),
                    -Decimal(str(quantity_delta)),
                    context,
                )
                if document
                else f"Insufficient inventory while {context}"
            ),
        )
    if new_quantity >= Decimal(str(QUANTITY_STORAGE_CUTOFF)):
        raise HTTPException(
            status_code=400,
            detail=f"Stock for {inventory.product.name} can't go above 999,999,999.999.",
        )
    inventory.quantity = new_quantity


def _credited_on_line(db: Session, invoice_item_id: int, company_id: int | None) -> Decimal:
    """What active notes of every type have already credited against an invoice line."""
    query = (
        db.query(func.sum(CreditNoteItem.line_total))
        .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
        .filter(CreditNoteItem.invoice_item_id == invoice_item_id, CreditNote.status == "active")
    )
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    return Decimal(str(query.scalar() or 0))


def _returned_amounts_on_line(db: Session, invoice_item_id: int, company_id: int | None) -> tuple[Decimal, Decimal]:
    """Taxable value and GST actually credited by active goods returns."""
    query = (
        db.query(func.sum(CreditNoteItem.taxable_amount), func.sum(CreditNoteItem.tax_amount))
        .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
        .filter(
            CreditNoteItem.invoice_item_id == invoice_item_id,
            CreditNote.status == "active",
            CreditNote.credit_note_type != "discount",
        )
    )
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    taxable, tax = query.one()
    return Decimal(str(taxable or 0)), Decimal(str(tax or 0))


def returned_quantities(db: Session, invoice_item_ids, company_id: int | None) -> dict[int, Decimal]:
    """Units active notes have already taken back from each invoice line, 0 for none (#1600).

    Every note but a discount counts: a discount's quantity is a placeholder,
    while a return (and an API-only adjustment) claims units of the line, which
    is what the quantity limit in ``create_credit_note`` checks. A cancelled
    note gives its units back. One grouped query for all the lines.
    """
    ids = set(invoice_item_ids)
    returned = {item_id: Decimal("0") for item_id in ids}
    if not ids:
        return returned
    query = (
        db.query(CreditNoteItem.invoice_item_id, func.sum(CreditNoteItem.quantity))
        .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
        .filter(
            CreditNoteItem.invoice_item_id.in_(ids),
            CreditNote.status == "active",
            CreditNote.credit_note_type != "discount",
        )
        .group_by(CreditNoteItem.invoice_item_id)
    )
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    for item_id, quantity in query.all():
        returned[item_id] = Decimal(str(quantity or 0))
    return returned


def active_notes_for_invoices(
    db: Session, invoice_ids, company_id: int | None
) -> dict[int, list[tuple[CreditNote, Decimal]]]:
    """The active (not cancelled) notes made against each bill, oldest first, with the bill's own share (#1708).

    The share is the note's lines on that bill plus their TCS, the figure Balance due uses
    (_credit_totals_by_invoice), so a note over several bills credits each bill only its part.
    A ref whose bill has no line on the note is left out: nothing was credited there.
    One query for all the bills. Bills with no note are absent from the result.
    """
    ids = set(invoice_ids)
    notes: dict[int, list[tuple[CreditNote, Decimal]]] = {}
    if not ids:
        return notes
    shares = (
        db.query(
            CreditNoteItem.credit_note_id.label("credit_note_id"),
            CreditNoteItem.invoice_id.label("invoice_id"),
            func.sum(CreditNoteItem.line_total + func.coalesce(CreditNoteItem.tcs_amount, 0)).label("share"),
        )
        .filter(CreditNoteItem.invoice_id.in_(ids))
        .group_by(CreditNoteItem.credit_note_id, CreditNoteItem.invoice_id)
        .subquery()
    )
    query = (
        db.query(CreditNoteInvoiceRef.invoice_id, CreditNote, shares.c.share)
        .join(CreditNote, CreditNote.id == CreditNoteInvoiceRef.credit_note_id)
        .join(
            shares,
            (shares.c.credit_note_id == CreditNoteInvoiceRef.credit_note_id)
            & (shares.c.invoice_id == CreditNoteInvoiceRef.invoice_id),
        )
        .filter(CreditNoteInvoiceRef.invoice_id.in_(ids), CreditNote.status == "active")
        .order_by(CreditNote.id)
    )
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    for invoice_id, note, share in query.all():
        notes.setdefault(invoice_id, []).append((note, _money(Decimal(str(share or 0)))))
    return notes


def _left_to_return_refusal(
    db: Session, item: InvoiceItem, invoice: Invoice, returned: Decimal, company_id: int | None
) -> HTTPException:
    """The refusal of a return that asks for more units than the line has left (#1600).

    It names the item and the bill, never a database id, so the owner can find both.
    """
    name_query = db.query(Product.name).filter(Product.id == item.product_id)
    if company_id is not None:
        name_query = name_query.filter(company_scope(Product.company_id, company_id))
    name = name_query.scalar() or "of this item"
    sold = Decimal(str(item.quantity))
    left = max(sold - returned, Decimal("0"))
    bill = invoice.invoice_number or f"#{invoice.id}"
    return HTTPException(
        status_code=400,
        detail=(
            f"Only {_plain(left)} {name} left to return on {bill} "
            f"({_plain(sold)} sold, {_plain(returned)} already returned)."
        ),
    )


def _credited_on_invoice(db: Session, invoice_id: int, company_id: int | None) -> tuple[Decimal, Decimal]:
    """What active notes have already credited against a whole invoice: line totals and TCS."""
    query = (
        db.query(func.sum(CreditNoteItem.line_total), func.sum(CreditNoteItem.tcs_amount))
        .join(CreditNote, CreditNote.id == CreditNoteItem.credit_note_id)
        .filter(CreditNoteItem.invoice_id == invoice_id, CreditNote.status == "active")
    )
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    lines, tcs = query.one()
    return Decimal(str(lines or 0)), Decimal(str(tcs or 0))


def _billed_lines(invoices: list[Invoice]) -> dict[int, DiscountedLine]:
    """What each line of these invoices billed, keyed by invoice item id.

    Stored line figures are before any invoice-level discount and round-off, so
    a note built on them would credit more (or less) than the buyer was charged
    (#797). ``discounted_line_amounts`` shares both out over the lines, so the
    lines of an invoice add up to exactly its total less TCS.
    """
    billed: dict[int, DiscountedLine] = {}
    for invoice in invoices:
        billed.update(discounted_line_amounts(invoice, include_round_off=True))
    return billed


def _billed_line(item: InvoiceItem, billed: dict[int, DiscountedLine]) -> DiscountedLine:
    """What one line billed. Its ``line_total`` is the most all notes together may credit.

    A row from before the tax columns carries only its total, which is used as is.
    """
    if (not item.taxable_amount and not item.tax_amount) or item.id not in billed:
        return DiscountedLine(_money(Decimal(str(item.line_total or 0))), Decimal("0"))
    return billed[item.id]


def _assign_tcs_shares(
    db: Session,
    built_items: list[dict],
    invoice_map: dict[int, Invoice],
    billed: dict[int, DiscountedLine],
    company_id: int | None,
) -> Decimal:
    """Give each note line its share of its invoice's TCS, and return the note's total.

    TCS is reversed in proportion to what the notes credit out of what the invoice's
    lines billed, after any invoice-level discount and round-off (#797). Each share
    brings the TCS reversed by the active notes up to the invoice's TCS x credited /
    billed line totals, rounded, rather than adding a separately rounded
    slice. So the active notes always add up to the rounded proportion of what they
    credit, a note cancelled in the middle leaves no paisa behind, and once the lines
    are fully credited exactly the invoice's TCS has been reversed. That is what lets a
    full credit note settle a TCS invoice (#769).
    """
    total = Decimal("0")
    credited: dict[int, Decimal] = {}
    reversed_tcs: dict[int, Decimal] = {}
    for item in built_items:
        item["tcs_amount"] = Decimal("0")
        invoice = invoice_map.get(item["invoice_id"])
        invoice_tcs = Decimal(str(getattr(invoice, "tcs_amount", 0) or 0)) if invoice is not None else Decimal("0")
        if invoice_tcs <= 0:
            continue
        whole = sum((_billed_line(line, billed).line_total for line in invoice.items), Decimal("0"))
        if whole <= 0:
            continue
        if invoice.id not in credited:
            credited[invoice.id], reversed_tcs[invoice.id] = _credited_on_invoice(db, invoice.id, company_id)
        credited[invoice.id] += Decimal(str(item["line_total"]))
        target = _money(invoice_tcs * min(credited[invoice.id], whole) / whole)
        share = min(max(target - reversed_tcs[invoice.id], Decimal("0")), invoice_tcs - reversed_tcs[invoice.id])
        share = max(share, Decimal("0"))
        reversed_tcs[invoice.id] += share
        item["tcs_amount"] = share
        total += share
    return _money(total)


def _recompute_credit_status(invoice_id: int, db: Session, company_id: int | None = None) -> None:
    """Recalculate and persist credit_status for a single invoice."""
    invoice_query = db.query(Invoice).filter(Invoice.id == invoice_id)
    if company_id is not None:
        invoice_query = invoice_query.filter(company_scope(Invoice.company_id, company_id))
    invoice = invoice_query.first()
    if not invoice:
        return

    # Sum line_total of active CN items targeting this invoice
    from src.models.credit_note import CreditNoteItem as CNItem, CreditNote as CN

    result_query = (
        db.query(func.sum(CNItem.line_total + func.coalesce(CNItem.tcs_amount, 0)))
        .join(CN, CN.id == CNItem.credit_note_id)
        .filter(
            CNItem.invoice_id == invoice_id,
            CN.status == "active",
        )
    )
    if company_id is not None:
        result_query = result_query.filter(company_scope(CN.company_id, company_id))
    result = result_query.scalar()
    credited_total = Decimal(str(result or 0))
    # line_total includes tax, and the TCS share is added to it, so compare against
    # total_amount (which also includes both) — taxable_amount excludes tax and would mark an invoice
    # fully credited too early. Fall back to taxable_amount for legacy rows
    # that never stored a total.
    invoice_total = Decimal(str(invoice.total_amount or invoice.taxable_amount or 0))

    if credited_total <= 0:
        invoice.credit_status = "not_credited"
    elif credited_total >= invoice_total:
        invoice.credit_status = "fully_credited"
    else:
        invoice.credit_status = "partially_credited"


def create_credit_note(
    payload: CreditNoteCreate,
    db: Session,
    current_user_id: int,
    company_id: int | None = None,
    *,
    gst_warnings: list[str] | None = None,
) -> CreditNote:
    # ── 1. Validate ledger ───────────────────────────────────────────────────
    ledger_query = db.query(Ledger).filter(Ledger.id == payload.ledger_id, Ledger.deleted_at.is_(None))
    if company_id is not None:
        ledger_query = ledger_query.filter(company_scope(Ledger.company_id, company_id))
    ledger = ledger_query.first()
    if not ledger:
        raise HTTPException(status_code=404, detail=f"Ledger {payload.ledger_id} not found")

    # ── 2. Validate all invoices belong to this ledger ───────────────────────
    invoices_query = db.query(Invoice).filter(Invoice.id.in_(payload.invoice_ids))
    if company_id is not None:
        invoices_query = invoices_query.filter(company_scope(Invoice.company_id, company_id))
    # Read the latest invoice status under the same row lock used by edits and
    # cancellations. Lock multiple invoices in ID order, including TCS reversals.
    invoices = invoices_query.order_by(Invoice.id).with_for_update().populate_existing().all()
    found_ids = {inv.id for inv in invoices}
    missing = set(payload.invoice_ids) - found_ids
    if missing:
        raise HTTPException(status_code=404, detail=f"Invoices not found: {sorted(missing)}")

    wrong_ledger = [inv.id for inv in invoices if inv.ledger_id != payload.ledger_id]
    if wrong_ledger:
        raise HTTPException(
            status_code=400,
            detail=f"Invoices {wrong_ledger} do not belong to ledger {payload.ledger_id}",
        )

    cancelled_invoices = [inv.id for inv in invoices if inv.status == "cancelled"]
    if cancelled_invoices:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot credit cancelled invoices: {cancelled_invoices}",
        )

    # ── 2b. Settle which way the note runs ───────────────────────────────────
    # A note against a sales invoice is one we issued; a note against a
    # purchase is the supplier's own, and reverses input tax rather than
    # output. The two move stock in opposite directions and number out of
    # different series, so one note cannot be both. The `or "sales"` matters:
    # an Invoice built but never flushed has no column default applied yet.
    voucher_types = {(inv.voucher_type or "sales") for inv in invoices}
    if len(voucher_types) > 1:
        raise HTTPException(
            status_code=400,
            detail="A credit note cannot cover both sales and purchase invoices",
        )
    source_voucher_type = voucher_types.pop()
    direction = "inward" if source_voucher_type == "purchase" else "outward"
    if payload.direction != direction:
        raise HTTPException(
            status_code=400,
            detail=(
                f"These are {source_voucher_type} invoices, so this note must be "
                f"recorded as {direction}, not {payload.direction}"
            ),
        )

    if direction == "inward":
        # Recording the same supplier note twice reverses the input tax twice,
        # and nothing downstream would notice.
        supplier_number = payload.supplier_credit_note_number.strip()
        duplicate_query = (
            db.query(CreditNote.credit_note_number)
            .filter(
                CreditNote.ledger_id == payload.ledger_id,
                CreditNote.status == "active",
                func.upper(CreditNote.supplier_credit_note_number) == supplier_number.upper(),
            )
        )
        if company_id is not None:
            duplicate_query = duplicate_query.filter(
                company_scope(CreditNote.company_id, company_id)
            )
        duplicate = duplicate_query.first()
        if duplicate:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Supplier credit note {supplier_number} is already recorded "
                    f"for this ledger as {duplicate[0]}"
                ),
            )

    # One note carries one tax treatment, and GSTR-1 files it under one place of
    # supply, so it cannot span sales made to different states.
    places_of_supply = {
        inv.place_of_supply or default_place_of_supply(inv.company_gst, inv.ledger_gst)
        for inv in invoices
    }
    if len(places_of_supply) > 1:
        raise HTTPException(
            status_code=400,
            detail="A credit note cannot cover invoices with different places of supply",
        )

    # GSTR-1 files a note whole, under the table its invoices were filed in. A
    # company with no GSTIN files no GSTR-1, so it has no tables to keep apart.
    if direction == "outward" and any((inv.company_gst or "").strip() for inv in invoices):
        sections = {gstr1_section(inv, company_state_code(inv.company_gst)) for inv in invoices}
        if len(sections) > 1:
            raise HTTPException(
                status_code=400,
                detail=(
                    "A credit note cannot cover invoices filed in different GSTR-1 tables "
                    f"({', '.join(sorted(sections))}). Raise one note for each."
                ),
            )

    # A date somebody chose has to make sense; the default needs no such check,
    # and a future-dated invoice can still take a note issued today.
    if payload.credit_note_date is not None:
        if payload.credit_note_date > india_today():
            raise HTTPException(status_code=400, detail="The credit note date cannot be in the future")
        too_late = [
            inv.invoice_number or f"#{inv.id}"
            for inv in invoices
            if inv.invoice_date and payload.credit_note_date < inv.invoice_date.date()
        ]
        if too_late:
            raise HTTPException(
                status_code=400,
                detail=f"The credit note date cannot be before the date of invoice {too_late[0]}",
            )

    invoice_map = {inv.id: inv for inv in invoices}

    # ── 3. Load invoice items and validate quantity limits ───────────────────
    item_ids = [it.invoice_item_id for it in payload.items]
    item_query = db.query(InvoiceItem).filter(InvoiceItem.id.in_(item_ids))
    if company_id is not None:
        # Another company's item is "not found", not "belongs to another invoice".
        item_query = item_query.join(Invoice, Invoice.id == InvoiceItem.invoice_id).filter(
            company_scope(Invoice.company_id, company_id)
        )
    invoice_items = item_query.all()
    invoice_item_map = {ii.id: ii for ii in invoice_items}

    missing_items = set(item_ids) - set(invoice_item_map)
    if missing_items:
        raise HTTPException(status_code=404, detail=f"Invoice items not found: {sorted(missing_items)}")

    # Units earlier notes took back from each line. A discount note's quantity is
    # a placeholder, not units, so a discount note checks none of this.
    returned_before: dict[int, Decimal] = (
        returned_quantities(db, item_ids, company_id) if payload.credit_note_type != "discount" else {}
    )

    # Verify each item belongs to the correct invoice
    for cn_item in payload.items:
        ii = invoice_item_map[cn_item.invoice_item_id]
        if ii.invoice_id != cn_item.invoice_id:
            raise HTTPException(
                status_code=400,
                detail=f"Invoice item {cn_item.invoice_item_id} does not belong to invoice {cn_item.invoice_id}",
            )
        quantity = cn_item.quantity
        if quantity is not None and quantity != quantity.to_integral_value():
            product_query = db.query(Product).filter(Product.id == ii.product_id)
            if company_id is not None:
                product_query = product_query.filter(company_scope(Product.company_id, company_id))
            product = product_query.first()
            if not product:
                raise HTTPException(status_code=404, detail=f"Product {ii.product_id} not found")
            if not product.allow_decimal or product.track_serials:
                raise HTTPException(
                    status_code=400, detail=f"Quantity for {product.name} must be a whole number"
                )
        if payload.credit_note_type != "discount" and cn_item.quantity > ii.quantity:
            raise _left_to_return_refusal(
                db, ii, invoice_map[ii.invoice_id], returned_before[ii.id], company_id
            )

    # Check cumulative credited quantities per invoice_item_id. A line can be
    # listed twice in one request.
    if payload.credit_note_type != "discount":
        requested_qty: dict[int, Decimal] = {}
        for cn_item in payload.items:
            item_id = cn_item.invoice_item_id
            requested_qty[item_id] = requested_qty.get(item_id, 0) + cn_item.quantity
            ii = invoice_item_map[item_id]
            if returned_before[item_id] + requested_qty[item_id] > Decimal(str(ii.quantity)):
                raise _left_to_return_refusal(
                    db, ii, invoice_map[ii.invoice_id], returned_before[item_id], company_id
                )

    # ── 4. Resolve financial year ────────────────────────────────────────────
    active_fy = get_active_fy(db, company_id=company_id)
    fy = active_fy
    cn_date = payload.credit_note_date or india_today()
    if direction == "outward" and gst_warnings is not None:
        credited_invoice_ids = {item.invoice_id for item in payload.items}
        for inv in invoices:
            if inv.id not in credited_invoice_ids:
                continue
            warning = section34_warning(cn_date, inv.invoice_date, inv.invoice_number or f"#{inv.id}")
            if warning:
                gst_warnings.append(warning)
        for item in payload.items:
            source = invoice_item_map[item.invoice_item_id]
            warning = gst_rate_warning(source.gst_rate)
            if (source.invoice.company_gst or "").strip() and warning:
                gst_warnings.append(
                    f"Invoice {source.invoice.invoice_number}, item #{source.id}: {warning} "
                    "Correct the invoice first; if this note is saved, cancel it before editing "
                    "the invoice and then raise the note again. GSTR-1 export remains blocked."
                )
    dated_fy = get_fy_for_date(db, cn_date, company_id=company_id)
    if dated_fy:
        fy = dated_fy
    fy_id = fy.id if fy else None

    # ── 5. Generate CN number ────────────────────────────────────────────────
    # An inward note numbers out of its own series: the outward one is declared
    # to the portal as a from/to range in GSTR-1 Table 13, and numbers spent on
    # documents we never issued would make that range wrong.
    cn_number = generate_next_number(
        db,
        "debit_note" if direction == "inward" else "credit_note",
        fy_id,
        cn_date,
        active_fy.id if active_fy else None,
        company_id=company_id,
    )

    # ── 6. Calculate totals ──────────────────────────────────────────────────
    # A note reverses the tax its invoice charged, so it follows that invoice.
    first_invoice = invoice_map[payload.invoice_ids[0]]
    interstate = invoice_is_interstate(first_invoice)

    taxable_total = Decimal("0")
    cgst_total = Decimal("0")
    sgst_total = Decimal("0")
    igst_total = Decimal("0")
    built_items = []
    new_credit: dict[int, Decimal] = {}
    # What each line billed after the invoice-level discount and round-off: a
    # return credits its share of this, and no note may take a line past it (#797).
    billed = _billed_lines(invoices)

    for cn_item in payload.items:
        ii = invoice_item_map[cn_item.invoice_item_id]
        gst_rate = Decimal(str(ii.gst_rate or 0))
        if payload.credit_note_type == "discount":
            line_total = _money(Decimal(str(cn_item.discount_amount_inclusive or 0)))
            # A discount note must credit exactly this inclusive amount.
            new_credit[ii.id] = new_credit.get(ii.id, Decimal("0")) + line_total
            if gst_rate > 0:
                taxable = _money(line_total / (Decimal("1") + (gst_rate / Decimal("100"))))
                tax = _money(line_total - taxable)
            else:
                taxable = line_total
                tax = Decimal("0")
            unit_price = taxable
            quantity = 1
            half = _money(tax / Decimal("2"))
        else:
            # What the line charged, not its stored unit_price: on a tax-inclusive
            # invoice that price holds the tax, and it is always before discount.
            quantity = cn_item.quantity or Decimal("0")
            # Net of the line's share of any invoice-level discount and round-off.
            line = _billed_line(ii, billed)
            line_taxable, line_tax, line_limit = line.taxable_amount, line.tax_amount, line.line_total
            whole = Decimal(str(ii.quantity))
            before = returned_before[ii.id]
            taxable = _pro_rata(line_taxable, before, quantity, whole)
            tax = _pro_rata(line_tax, before, quantity, whole)
            half = _pro_rata(line_tax / Decimal("2"), before, quantity, whole)
            returned_before[ii.id] = before + quantity
            if before and returned_before[ii.id] == whole:
                # After a cancellation, the surviving notes may not represent the
                # first shares of the line. Close against the amounts they took.
                prior_taxable, prior_tax = _returned_amounts_on_line(db, ii.id, company_id)
                for item in built_items:
                    if item["invoice_item_id"] == ii.id:
                        prior_taxable += item["taxable_amount"]
                        prior_tax += item["tax_amount"]
                taxable = max(line_taxable - prior_taxable, Decimal("0"))
                tax = max(line_tax - prior_tax, Decimal("0"))
                half = max(_money(line_tax / Decimal("2")) - prior_tax / Decimal("2"), Decimal("0"))
            # The goods can still come back when earlier notes have used up part of
            # the line's value, as a discount note does. They bring back only what
            # is left of it, and the note carries nothing once none is.
            remaining = max(
                line_limit
                - _credited_on_line(db, ii.id, company_id)
                - new_credit.get(ii.id, Decimal("0")),
                Decimal("0"),
            )
            share = taxable + tax
            if share > remaining + Decimal("0.01"):
                taxable = _money(taxable * remaining / share)
                tax = remaining - taxable
                half = _money(tax / Decimal("2"))
            unit_price = _money(taxable / quantity)
            line_total = _money(taxable + tax)

        if interstate:
            igst = tax
            cgst = Decimal("0")
            sgst = Decimal("0")
        else:
            cgst = half
            sgst = half
            igst = Decimal("0")
            tax = _money(cgst + sgst)
            if payload.credit_note_type == "discount":
                # Retain the requested gross discount after rounding equal GST
                # halves, rather than silently adding a paisa to the credit.
                taxable = _money(line_total - tax)
                unit_price = taxable
            else:
                line_total = _money(taxable + tax)

        if payload.credit_note_type != "discount":
            new_credit[ii.id] = new_credit.get(ii.id, Decimal("0")) + line_total

        taxable_total += taxable
        cgst_total += cgst
        sgst_total += sgst
        igst_total += igst

        built_items.append({
            "invoice_id": cn_item.invoice_id,
            "invoice_item_id": cn_item.invoice_item_id,
            "product_id": ii.product_id,
            "quantity": quantity,
            "unit_price": unit_price,
            "gst_rate": gst_rate,
            "taxable_amount": taxable,
            "tax_amount": tax,
            "line_total": line_total,
        })

    # Worked out before the line limit check below, which reads line_total only.
    tcs_total = _assign_tcs_shares(db, built_items, invoice_map, billed, company_id)
    # Like an invoice's, a note's total carries the TCS it reverses, so the buyer's
    # account is credited with all of it. The GST columns never include it.
    total = _money(taxable_total + cgst_total + sgst_total + igst_total + tcs_total)

    # A line can't be credited for more than it billed, after any invoice-level
    # discount and round-off, across all its notes of every type (#797). A return can land a
    # paisa over on an old line whose tax doesn't halve evenly, which is rounding
    # rather than an over-credit.
    tolerance = Decimal("0") if payload.credit_note_type == "discount" else Decimal("0.01")
    for item_id, credit in new_credit.items():
        credited = _credited_on_line(db, item_id, company_id)
        limit = _billed_line(invoice_item_map[item_id], billed).line_total
        if credited + credit > limit + tolerance:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Credit for item {item_id} would exceed its line total of {limit:.2f}: "
                    f"{credited:.2f} is already credited and this note adds {credit:.2f}."
                ),
            )

    # ── 7. Persist CreditNote ────────────────────────────────────────────────
    cn = CreditNote(
        credit_note_number=cn_number,
        ledger_id=payload.ledger_id,
        company_id=company_id,
        financial_year_id=fy_id,
        created_by=current_user_id,
        credit_note_type=payload.credit_note_type,
        direction=direction,
        supplier_credit_note_number=payload.supplier_credit_note_number,
        supplier_credit_note_date=payload.supplier_credit_note_date,
        credit_note_date=datetime.combine(cn_date, time.min),
        reason=payload.reason,
        status="active",
        taxable_amount=taxable_total,
        cgst_amount=cgst_total,
        sgst_amount=sgst_total,
        igst_amount=igst_total,
        tcs_amount=tcs_total,
        total_amount=total,
    )
    db.add(cn)
    db.flush()  # get cn.id

    # ── 8. Persist invoice refs ──────────────────────────────────────────────
    # Only bills the note has lines on: a ticked bill with nothing returned was credited nothing (#1708).
    lined_ids = {item["invoice_id"] for item in built_items}
    for inv_id in dict.fromkeys(payload.invoice_ids):
        if inv_id not in lined_ids:
            continue
        db.add(CreditNoteInvoiceRef(credit_note_id=cn.id, invoice_id=inv_id))

    # ── 9. Persist items ─────────────────────────────────────────────────────
    for item_data in built_items:
        db.add(CreditNoteItem(credit_note_id=cn.id, company_id=company_id, **item_data))

    if payload.credit_note_type == "return":
        serials = SerialManager(db)
        # Two lines of the same product are one return. The stock check used
        # to run line by line after earlier lines were already deducted, so the
        # second line was judged against the stock left after the first one
        # ("Can't return 2 ... stock is only 1" when stock was really 4). Sum
        # per product first and judge the whole return against the stock it
        # starts from (#1368); the per-line check below still stands as defense.
        pending: dict[int, Decimal] = {}
        products: dict[int, Product] = {}
        for cn_item, item_data in zip(payload.items, built_items):
            invoice_item = invoice_item_map[item_data["invoice_item_id"]]
            product_query = db.query(Product).filter(Product.id == item_data["product_id"])
            if company_id is not None:
                product_query = product_query.filter(company_scope(Product.company_id, company_id))
            product = product_query.first()
            if not product:
                raise HTTPException(status_code=404, detail=f"Product {item_data['product_id']} not found")
            # The main loop below reuses the product, so each line loads it once.
            products[item_data["product_id"]] = product
            if not InventoryManager.line_moved_stock(invoice_item, product):
                continue
            pending[item_data["product_id"]] = pending.get(item_data["product_id"], Decimal("0")) - InventoryManager.effect_for_voucher_type(item_data["quantity"], source_voucher_type)
        for product_id, delta in pending.items():
            if delta >= 0:
                continue
            inventory_query = db.query(Inventory).filter(Inventory.product_id == product_id)
            if company_id is not None:
                inventory_query = inventory_query.filter(company_scope(Inventory.company_id, company_id))
            inventory = inventory_query.first()
            on_hand = Decimal(str(inventory.quantity)) if inventory else Decimal("0")
            if on_hand + delta >= 0 or defer_shortfall(db, product_id):
                continue
            raise HTTPException(
                status_code=400,
                detail=shortfall_detail(
                    "return",
                    cn.credit_note_number or f"#{cn.id}",
                    products[product_id].name if products[product_id] else None,
                    on_hand,
                    -delta,
                    f"returning stock to the supplier on credit note {cn.id}",
                ),
            )
        # built_items is appended one-per-payload item, in order. The products
        # were already loaded (and stock-checked per product) above.
        for cn_item, item_data in zip(payload.items, built_items):
            product = products[item_data["product_id"]]

            codes = SerialManager.normalize_codes(cn_item.serial_numbers)
            invoice_item = invoice_item_map[item_data["invoice_item_id"]]
            # A line billed before tracking was switched on has no serials to take
            # back or send back, so its return carries none either (#1068).
            unserialed = getattr(product, "track_serials", False) and invoice_item.serials_applied is False
            if unserialed and codes:
                raise SerialManager.untracked_line_error(
                    product.name,
                    "was billed on this invoice",
                    "create the return",
                    codes_given=True,
                )
            if getattr(product, "track_serials", False) and not unserialed:
                if len(codes) != item_data["quantity"]:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"{product.name} is serial-tracked — provide "
                            f"{item_data['quantity']} serial "
                            f"number{'' if item_data['quantity'] == 1 else 's'} "
                            f"for this return ({len(codes)} provided)"
                        ),
                    )
                if direction == "inward":
                    serials.apply_credit_note_supplier_return(
                        codes,
                        product_id=product.id,
                        company_id=company_id,
                        invoice_id=item_data["invoice_id"],
                        note=_supplier_return_note(cn_number),
                    )
                else:
                    serials.apply_credit_note_return(
                        codes,
                        product_id=product.id,
                        company_id=company_id,
                        invoice_id=item_data["invoice_id"],
                        note=_return_note(cn_number),
                    )
            elif codes:
                raise HTTPException(
                    status_code=400,
                    detail=f"{product.name} is not serial-tracked — remove the serial numbers",
                )

            # Only what the invoice line itself moved comes back, whatever the
            # product's setting is now (#905).
            if not InventoryManager.line_moved_stock(invoice_item, product):
                continue
            if unserialed and direction == "inward":
                serials.require_unserialed_stock(
                    product,
                    Decimal(str(item_data["quantity"])),
                    company_id=company_id,
                    how="came in on this purchase",
                    action="create the return",
                )

            kwargs = {"company_id": company_id} if company_id is not None else {}
            # A return undoes what its invoice did to stock: a sale took units
            # out so they come back, a purchase brought them in so they go out.
            _change_inventory_quantity(
                db,
                item_data["product_id"],
                -InventoryManager.effect_for_voucher_type(
                    item_data["quantity"], source_voucher_type
                ),
                context=(
                    f"returning stock to the supplier on credit note {cn.id}"
                    if direction == "inward"
                    else f"creating return credit note {cn.id}"
                ),
                document=cn.credit_note_number or f"#{cn.id}",
                **kwargs,
            )

    db.flush()

    # ── 10. Recompute credit_status for all referenced invoices ──────────────
    for inv_id in payload.invoice_ids:
        kwargs = {"company_id": company_id} if company_id is not None else {}
        _recompute_credit_status(inv_id, db, **kwargs)

    db.commit()
    db.refresh(cn)
    return cn


def cancel_credit_note(
    cn_id: int, db: Session, company_id: int | None = None, *, commit: bool = True
) -> CreditNoteOut:
    """Cancel a note and put back what it moved.

    ``commit=False`` leaves the transaction to the caller: deleting a ledger (#1050)
    cancels its notes together with its invoices and payments, all or nothing.
    """
    query = db.query(CreditNote).filter(CreditNote.id == cn_id)
    if company_id is not None:
        query = query.filter(company_scope(CreditNote.company_id, company_id))
    # Locked, so two cancels of one note cannot both reverse its stock.
    cn = query.with_for_update().first()
    if not cn:
        raise HTTPException(status_code=404, detail="Credit note not found")
    if cn.status != "active":
        raise HTTPException(status_code=400, detail="Credit note is already cancelled")

    affected_invoice_ids = list({item.invoice_id for item in cn.items if item.invoice_id})

    cn.status = "cancelled"
    cn.cancelled_at = datetime.utcnow()
    snapshot = CreditNoteOut.model_validate(cn)
    snapshot.invoice_ids = [ref.invoice_id for ref in cn.invoice_refs]

    # Rows written before the direction column existed are all outward.
    direction = cn.direction or "outward"
    source_voucher_type = "purchase" if direction == "inward" else "sales"

    if cn.credit_note_type == "return":
        serials = SerialManager(db)
        for item in cn.items:
            if item.product_id and item.quantity:
                product_query = db.query(Product).filter(Product.id == item.product_id)
                if company_id is not None:
                    product_query = product_query.filter(company_scope(Product.company_id, company_id))
                product = product_query.first()
                if not product:
                    raise HTTPException(status_code=404, detail=f"Product {item.product_id} not found")

                note = (
                    _supplier_return_note(cn.credit_note_number)
                    if direction == "inward"
                    else _return_note(cn.credit_note_number)
                )
                # The units this return moved carry its note, so they go back even
                # if tracking was switched off since (#1068). A return with none
                # follows the product: a tracked one needs units to reverse, unless
                # its line was billed before tracking was switched on, so moved none.
                marked = serials.has_marked_units(
                    product_id=product.id, company_id=company_id, note=note
                )
                unserialed = (
                    not marked
                    and getattr(product, "track_serials", False)
                    and item.invoice_item is not None
                    and item.invoice_item.serials_applied is False
                )
                if marked or (getattr(product, "track_serials", False) and not unserialed):
                    if direction == "inward":
                        serials.reverse_credit_note_supplier_return(
                            product_id=product.id,
                            company_id=company_id,
                            invoice_id=item.invoice_id,
                            note=note,
                            quantity=int(item.quantity),
                        )
                    else:
                        serials.reverse_credit_note_return(
                            product_id=product.id,
                            company_id=company_id,
                            invoice_id=item.invoice_id,
                            note=note,
                            quantity=int(item.quantity),
                        )

                # An active note's invoice can be neither edited nor cancelled, so
                # its line still says what creating the note moved (#905).
                if item.invoice_item is not None:
                    moved = InventoryManager.line_moved_stock(item.invoice_item, product)
                else:
                    moved = bool(getattr(product, "maintain_inventory", True))
                if not moved:
                    continue
                if unserialed and direction == "outward":
                    serials.require_unserialed_stock(
                        product,
                        Decimal(str(item.quantity)),
                        company_id=company_id,
                        how="was returned on this credit note",
                        action="cancel the credit note",
                    )

                kwargs = {"company_id": company_id} if company_id is not None else {}
                # Creating the note negated the invoice's effect on stock, so
                # cancelling it simply applies that effect again.
                _change_inventory_quantity(
                    db,
                    item.product_id,
                    InventoryManager.effect_for_voucher_type(item.quantity, source_voucher_type),
                    context=f"cancelling return credit note {cn.credit_note_number}",
                    **kwargs,
                )

    # The row stays, marked cancelled: its number was issued, and GSTR-1 Table 13
    # counts it as issued and cancelled (#800). Everything that adds up notes
    # reads active ones only.
    db.flush()

    for inv_id in affected_invoice_ids:
        kwargs = {"company_id": company_id} if company_id is not None else {}
        _recompute_credit_status(inv_id, db, **kwargs)

    if commit:
        db.commit()
    return snapshot
