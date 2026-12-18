from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, inspect
from sqlalchemy.orm import Session

from pydantic import BaseModel, ValidationError

from src.api.deps import (
    act_for_company,
    company_required_error,
    get_active_company,
    get_current_user,
    get_requested_company_id,
    get_session_user,
    pinned_company_id,
    require_company_role,
)
from src.api.routes.financial_years import _seed_series_for_fy
from src.core.analytics import distinct_id_for, set_person_properties, track
from src.core.config import settings
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.company_term import CompanyTerm
from src.models.financial_year import FinancialYear
from src.models.global_settings import GlobalSettings
from src.models.user import User, UserRole
from src.services.company_accounts import seed_default_cash_account
from src.services.gst_tax_service import india_today
from src.services.company_access import (
    accessible_company_ids,
    add_membership,
    admin_company_count,
    can_access_company,
    first_accessible_company,
    legacy_default_company,
)
from src.schemas.company import (
    CompanyCreationCapOut,
    CompanyListItem,
    CompanyProfileOut,
    CompanyProfileOutWithLogo,
    CompanyProfileUpdate,
    CompanySelectOut,
    CompanyTermCreate,
    CompanyTermOut,
    CompanyTermUpdate,
    CompositionCategoryInfo,
    GstRegistrationUpdate,
    InvoiceDesignUpdate,
    InvoiceTextStyles,
)
from src.services.composition import CATEGORY_RULES, composition_rate, is_composition
from src.services.invoice_design_sample import render_sample_invoice_pdf
from src.services.pdf_templates.invoice_design import (
    InvoiceAccentName,
    InvoiceDesignName,
    InvoiceLogoPosition,
    design_for,
    resolve_design,
    resolve_text_styles,
)
from src.services.share_documents import build_pay_qr_card_html, invoice_bank_accounts

router = APIRouter()


def _get_max_companies(db: Session) -> int:
    settings_row = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    return settings_row.max_companies if settings_row else 1


def _get_company_creation_capability(db: Session, user: User) -> CompanyCreationCapOut:
    if settings.is_shared_hosting:
        # Per person, not per database: counting every tenant's companies would
        # let strangers use up each other's allowance.
        current_companies = admin_company_count(db, user)
        max_companies = settings.MAX_COMPANIES_PER_USER
    else:
        current_companies = db.query(func.count(CompanyProfile.id)).scalar() or 0
        max_companies = _get_max_companies(db)
    return CompanyCreationCapOut(
        max_companies=max_companies,
        current_companies=current_companies,
        can_create_company=current_companies < max_companies,
    )


def _checked_purchase_tds(enabled: bool, tan: str | None) -> bool:
    """TDS on payments to suppliers (#770) needs the company's TAN first."""
    if enabled and not tan:
        raise HTTPException(
            status_code=400,
            detail="TDS on payments to suppliers needs the company TAN. Enter the TAN first.",
        )
    return enabled


def _create_company_profile(db: Session, payload: CompanyProfileUpdate) -> CompanyProfile:
    profile = CompanyProfile(
        name=payload.name.strip(),
        address=payload.address.strip(),
        gst=payload.gst.strip().upper(),
        pan=payload.pan,
        tan=payload.tan,
        enable_purchase_tds=_checked_purchase_tds(bool(payload.enable_purchase_tds), payload.tan),
        phone_number=payload.phone_number.strip(),
        currency_code=payload.currency_code.strip().upper() if payload.currency_code else "INR",
        email=payload.email.strip() if payload.email else None,
        website=payload.website.strip() if payload.website else None,
        bank_name=payload.bank_name.strip() if payload.bank_name else None,
        branch_name=payload.branch_name.strip() if payload.branch_name else None,
        account_name=payload.account_name.strip() if payload.account_name else None,
        account_number=payload.account_number.strip() if payload.account_number else None,
        ifsc_code=payload.ifsc_code.strip().upper() if payload.ifsc_code else None,
        additional_company_info=payload.additional_company_info,
        show_sku_on_pdf=payload.show_sku_on_pdf,
        default_pdf_paper=payload.default_pdf_paper or "a4",
        eway_enabled=payload.eway_enabled,
        eway_local_threshold=payload.eway_local_threshold,
        eway_interstate_threshold=payload.eway_interstate_threshold,
        eway_always_show_button=payload.eway_always_show_button,
        show_pay_qr_on_invoice=payload.show_pay_qr_on_invoice,
        show_upi_pay_button=payload.show_upi_pay_button,
        enable_tcs=bool(payload.enable_tcs),
        enable_sales_persons=bool(payload.enable_sales_persons),
    )
    db.add(profile)
    db.flush()
    return profile


def _current_indian_fy_bounds(today: date) -> tuple[str, date, date]:
    """The April-to-March financial year containing ``today``, e.g. "2026-27"."""
    start_year = today.year if today.month >= 4 else today.year - 1
    label = f"{start_year}-{str(start_year + 1)[-2:]}"
    return label, date(start_year, 4, 1), date(start_year + 1, 3, 31)


def _seed_current_financial_year(db: Session, company: CompanyProfile) -> FinancialYear:
    """Give a brand-new company an active FY and its numbering series.

    Without them its first invoice would fall back to the series-less numbering;
    with them it starts at INV-<year>-001 like any configured company.
    """
    label, start_date, end_date = _current_indian_fy_bounds(india_today())
    fy = FinancialYear(
        company_id=company.id,
        label=label,
        start_date=start_date,
        end_date=end_date,
        is_active=False,
    )
    db.add(fy)
    db.flush()
    # Seeded before activating: with no active FY yet the series get the defaults.
    _seed_series_for_fy(db, fy.id, company.id)
    fy.is_active = True
    db.flush()
    return fy


def _create_blank_company_profile(db: Session) -> CompanyProfile:
    profile = CompanyProfile(
        name="",
        address="",
        gst="",
        phone_number="",
        currency_code="INR",
        email="",
        website="",
        bank_name="",
        branch_name="",
        account_name="",
        account_number="",
        ifsc_code="",
    )
    db.add(profile)
    db.flush()
    seed_default_cash_account(db, profile)
    db.commit()
    db.refresh(profile)
    return profile


def _set_active_company(db: Session, user: User, company_id: int) -> None:
    user.active_company_id = company_id
    db.commit()
    if inspect(user).persistent:
        db.refresh(user)


def _serial_company_terms(company_id: int, db: Session) -> None:
    """Re-sequence serial numbers for a company's terms after any mutation."""
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company_id)
        .order_by(CompanyTerm.serial_number, CompanyTerm.id)
        .all()
    )
    for idx, term in enumerate(terms, start=1):
        if term.serial_number != idx:
            term.serial_number = idx
    db.commit()


def _company_to_out(company: CompanyProfile) -> CompanyProfileOut:
    """Convert company to output schema with terms eagerly loaded."""
    design = design_for(company)
    return CompanyProfileOut(
        id=company.id,
        name=company.name,
        address=company.address,
        gst=company.gst or "",
        pan=company.pan,
        tan=company.tan,
        enable_purchase_tds=bool(company.enable_purchase_tds),
        phone_number=company.phone_number or "",
        currency_code=company.currency_code,
        email=company.email,
        website=company.website,
        bank_name=company.bank_name,
        branch_name=company.branch_name,
        account_name=company.account_name,
        account_number=company.account_number,
        ifsc_code=company.ifsc_code,
        logo_data=company.logo_data,
        logo_mime_type=company.logo_mime_type,
        additional_company_info=company.additional_company_info,
        show_sku_on_pdf=company.show_sku_on_pdf,
        default_pdf_paper=company.default_pdf_paper or "a4",
        invoice_design=design.name,
        invoice_accent=design.accent,
        invoice_logo_position=design.logo_position,
        invoice_text_styles=InvoiceTextStyles.model_validate(design.text_styles.as_dict()),
        eway_enabled=company.eway_enabled,
        eway_local_threshold=company.eway_local_threshold,
        eway_interstate_threshold=company.eway_interstate_threshold,
        eway_always_show_button=company.eway_always_show_button,
        show_pay_qr_on_invoice=company.show_pay_qr_on_invoice,
        show_upi_pay_button=company.show_upi_pay_button,
        enable_tcs=bool(company.enable_tcs),
        enable_sales_persons=bool(company.enable_sales_persons),
        gst_registration_type=company.gst_registration_type or "regular",
        composition_category=company.composition_category if is_composition(company) else None,
        composition_rate=float(composition_rate(company)) if is_composition(company) else None,
        composition_rate_custom=is_composition(company) and company.composition_rate is not None,
        composition_since=company.composition_since if is_composition(company) else None,
        terms=[
            CompanyTermOut(
                id=t.id,
                company_id=t.company_id,
                serial_number=t.serial_number,
                content=t.content,
            )
            for t in company.terms
        ],
    )


# ---------------------------------------------------------------------------
# Company listing & selection
# ---------------------------------------------------------------------------

@router.get("/companies", response_model=list[CompanyListItem])
def list_companies(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    requested_company_id: int | None = Depends(get_requested_company_id),
):
    query = db.query(CompanyProfile)
    allowed_ids = accessible_company_ids(db, current_user)
    # An si_ key or an MCP connection sees only the company it was issued for,
    # in either mode.
    pinned_id = pinned_company_id(current_user)
    if pinned_id is not None:
        allowed_ids = {pinned_id} if allowed_ids is None else allowed_ids & {pinned_id}
    if allowed_ids is not None:
        query = query.filter(CompanyProfile.id.in_(allowed_ids))
    companies = query.order_by(CompanyProfile.name.asc(), CompanyProfile.id.asc()).all()
    # The company this request names is the active one (#1306), so the sidebar matches
    # "Billing as" and saves even when another device stored a different company. A header
    # id outside the user's list falls back to the stored selection. Nothing is persisted.
    active_id = pinned_id if pinned_id is not None else current_user.active_company_id
    if requested_company_id is not None and any(c.id == requested_company_id for c in companies):
        active_id = requested_company_id
    return [
        CompanyListItem(
            id=company.id,
            name=company.name,
            gst=company.gst or "",
            currency_code=company.currency_code,
            is_active=company.id == active_id,
        )
        for company in companies
    ]


@router.post("/companies", response_model=CompanyProfileOut)
def create_company_profile(
    payload: CompanyProfileUpdate,
    request: Request,
    # Sent only by the first-run setup screen (#1151). Hidden from the OpenAPI
    # schema, so MCP tools and API clients keep creating companies as before.
    first_setup: bool = Query(False, include_in_schema=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_session_user),
):
    shared = settings.is_shared_hosting
    if shared:
        # Anyone who has proven their address may start a company of their own;
        # the global role means nothing here, since the company does not exist yet.
        if current_user.email_verified_at is None or current_user.is_active is False:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
    elif current_user.role not in (UserRole.admin, UserRole.manager):
        raise HTTPException(status_code=403, detail="Insufficient permissions")

    if first_setup:
        # The setup screen is for someone with no company yet. If they already
        # have one, this is a second tab (or a stale one) that was still showing
        # the form: hand back the company they have instead of making another,
        # so that tab moves on into it. Checked before the limit, so a stale tab
        # never sees "limit reached" either.
        if shared:
            existing = first_accessible_company(db, current_user)
        else:
            # Single tenant: every company is everyone's, so any company means
            # setup is done. Keep the one already selected, if there is one.
            existing = (
                db.get(CompanyProfile, current_user.active_company_id)
                if current_user.active_company_id is not None
                else None
            ) or legacy_default_company(db)
        if existing is not None:
            # The same rule as a new company below: switch in shared hosting,
            # or fill an empty single-tenant selection.
            if "X-MCP-Tool" not in request.headers and (shared or current_user.active_company_id is None):
                _set_active_company(db, current_user, existing.id)
            return _company_to_out(existing)

    cap = _get_company_creation_capability(db, current_user)
    if not cap.can_create_company:
        raise HTTPException(
            status_code=403,
            detail=(
                f"Company creation limit reached. You can create up to {cap.max_companies} companies."
                if shared
                else (
                    "Company creation limit reached. "
                    "Update global_settings.max_companies directly in PostgreSQL to allow more companies."
                )
            ),
        )

    # One transaction: a company without its admin membership would be
    # unreachable in shared hosting, so the two are created together or not at all.
    profile = _create_company_profile(db, payload)
    # The rows seeded below (and the terms read back) belong to the new company,
    # so that is the tenant row-level security must see from here on.
    act_for_company(db, profile, current_user)
    if inspect(current_user).persistent:
        add_membership(db, current_user, profile, UserRole.admin)
    _seed_current_financial_year(db, profile)
    seed_default_cash_account(db, profile, created_by=getattr(current_user, "id", None))
    db.commit()
    db.refresh(profile)

    # Tool calls use the new company only for this request. Browser creation keeps
    # its existing rule: switch in shared hosting, or fill an empty single-tenant selection.
    if "X-MCP-Tool" not in request.headers and (shared or current_user.active_company_id is None):
        _set_active_company(db, current_user, profile.id)

    track(
        "company_created",
        distinct_id_for(current_user),
        {
            "company_id": profile.id,
            "deployment_mode": settings.DEPLOYMENT_MODE,
            "has_gst": bool(profile.gst),
            "currency_code": profile.currency_code,
        },
    )
    return _company_to_out(profile)


@router.get("/companies/capability", response_model=CompanyCreationCapOut)
def get_company_creation_capability(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _get_company_creation_capability(db, current_user)


@router.post("/select/{company_id}", response_model=CompanySelectOut)
def select_active_company(
    company_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_session_user),
):
    if not can_access_company(db, current_user, company_id):
        raise HTTPException(status_code=403, detail="You do not have access to this company")
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _set_active_company(db, current_user, company.id)

    # A person property, not an event: which company someone is looking at is a
    # dimension to break other events down by. Login sets it too; this keeps it
    # true for an operator who switches companies without signing out again.
    set_person_properties(
        distinct_id_for(current_user),
        {"active_company_id": company.id},
    )
    return CompanySelectOut(active_company_id=company.id)


@router.get("", response_model=CompanyProfileOut, include_in_schema=False)
@router.get("/", response_model=CompanyProfileOut)
def get_company_profile(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    requested_company_id: int | None = Depends(get_requested_company_id),
):
    # Resolve the company exactly as PUT does, so the profile a form shows is the
    # one a save writes to. Shared hosting answers 403 for a company the user is
    # not a member of. Single tenant has always tolerated a stale header, which
    # must not end in a 404 or the blank-company fallback below: an id that
    # matches no company is ignored and the stored company is read instead.
    if (
        requested_company_id is not None
        and not settings.is_shared_hosting
        and db.query(CompanyProfile.id).filter(CompanyProfile.id == requested_company_id).first() is None
    ):
        requested_company_id = None
    try:
        company = get_active_company(
            request=request,
            db=db,
            current_user=current_user,
            requested_company_id=requested_company_id,
        )
        return _company_to_out(company)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        # Shared hosting never conjures a company up: the user creates one.
        if settings.is_shared_hosting:
            raise company_required_error() from exc
        profile = _create_blank_company_profile(db)
        _set_active_company(db, current_user, profile.id)
        return _company_to_out(profile)


@router.put("", response_model=CompanyProfileOut, include_in_schema=False)
@router.put("/", response_model=CompanyProfileOut)
def upsert_company_profile(
    payload: CompanyProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):

    # Read before the assignments below overwrite it. A profile with no name is
    # one nobody has filled in yet, so this save is the end of onboarding rather
    # than an established company correcting its address -- the same split the
    # browser event drew with `is_initial_setup`.
    is_initial_setup = not (profile.name or "").strip()

    profile.name = payload.name.strip()
    # The address may be left for later (#963), so it has a default. An update
    # that leaves it out (an API client or AI assistant changing only the phone
    # number) keeps the saved address; an explicit "" still clears it.
    if "address" in payload.model_fields_set:
        profile.address = payload.address.strip()
    # A field left out of the request keeps what is saved (#1348): the Settings
    # form does not send the bank or additional-info fields, and an API client
    # or AI assistant often sends only what it changes. An explicit null or ""
    # still clears it.
    sent = payload.model_fields_set
    if "gst" in sent:
        profile.gst = payload.gst.strip().upper()
    if "pan" in sent or "gst" in sent:
        profile.pan = payload.pan
    if "tan" in payload.model_fields_set:
        profile.tan = payload.tan
    if payload.enable_purchase_tds is not None or profile.enable_purchase_tds:
        profile.enable_purchase_tds = _checked_purchase_tds(
            payload.enable_purchase_tds if payload.enable_purchase_tds is not None else bool(profile.enable_purchase_tds),
            profile.tan,
        )
    if "phone_number" in sent:
        profile.phone_number = payload.phone_number.strip()
    if "currency_code" in sent:
        profile.currency_code = payload.currency_code.strip().upper() if payload.currency_code else "INR"
    for field in ("email", "website", "bank_name", "branch_name", "account_name", "account_number"):
        if field in sent:
            value = getattr(payload, field)
            setattr(profile, field, value.strip() if value else None)
    if "ifsc_code" in sent:
        profile.ifsc_code = payload.ifsc_code.strip().upper() if payload.ifsc_code else None
    if "additional_company_info" in sent:
        profile.additional_company_info = payload.additional_company_info
    if "show_sku_on_pdf" in sent:
        profile.show_sku_on_pdf = payload.show_sku_on_pdf
    if payload.default_pdf_paper is not None:
        profile.default_pdf_paper = payload.default_pdf_paper
    # Only what the client sent: an omitted eway_* field keeps its stored value
    # instead of snapping back to the schema default (an API client or AI
    # assistant sending a partial body must not silently change e-way settings).
    for field in ("eway_enabled", "eway_local_threshold", "eway_interstate_threshold", "eway_always_show_button"):
        if field in payload.model_fields_set:
            setattr(profile, field, getattr(payload, field))
    for field in ("show_pay_qr_on_invoice", "show_upi_pay_button"):
        if field in sent:
            setattr(profile, field, getattr(payload, field))
    # Like the eway_* fields: a client that does not know the setting keeps it.
    if payload.enable_tcs is not None:
        profile.enable_tcs = payload.enable_tcs
    if payload.enable_sales_persons is not None:
        profile.enable_sales_persons = payload.enable_sales_persons
    db.commit()
    db.refresh(profile)

    track(
        "company_profile_saved",
        distinct_id_for(current_user),
        {
            "company_id": profile.id,
            "is_initial_setup": is_initial_setup,
            "has_gst": bool(profile.gst),
            "has_logo": bool(profile.logo_data),
            "currency_code": profile.currency_code,
        },
    )
    return _company_to_out(profile)


# ---------------------------------------------------------------------------
# Logo upload / remove
# ---------------------------------------------------------------------------

try:
    from PIL import Image, UnidentifiedImageError
    _HAS_PIL = True
except ImportError:
    _HAS_PIL = False

import base64
import io


class LogoUpload(BaseModel):
    data: str  # base64-encoded image data (without data URI prefix)
    mime_type: str  # e.g. "image/png", "image/jpeg"


_MAX_LOGO_WIDTH = 400
_MAX_LOGO_HEIGHT = 150
_LOGO_QUALITY = 85


def _optimize_logo_image(data: str, mime_type: str) -> tuple[str, str]:
    """Resize and compress a base64-encoded logo image.

    Returns (optimized_base64_data, output_mime_type).
    Always outputs JPEG for best compression.
    """
    if not _HAS_PIL:
        return data, mime_type

    try:
        raw_bytes = base64.b64decode(data)
        img = Image.open(io.BytesIO(raw_bytes))

        # JPEG has no alpha. Convert alpha images by pasting them on white, so transparent
        # areas print white instead of the black that dropping the alpha channel leaves.
        has_alpha = img.mode in ("RGBA", "LA", "PA") or (img.mode in ("P", "L", "RGB") and "transparency" in img.info)
        if has_alpha:
            rgba = img.convert("RGBA")
            flattened = Image.new("RGB", rgba.size, (255, 255, 255))
            flattened.paste(rgba, mask=rgba.getchannel("A"))
            img = flattened
        elif img.mode == "P":
            img = img.convert("RGB")

        # Resize down if larger than max dimensions
        original_width, original_height = img.size
        if original_width > _MAX_LOGO_WIDTH or original_height > _MAX_LOGO_HEIGHT:
            ratio = min(_MAX_LOGO_WIDTH / original_width, _MAX_LOGO_HEIGHT / original_height)
            new_width = int(original_width * ratio)
            new_height = int(original_height * ratio)
            img = img.resize((new_width, new_height), Image.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=_LOGO_QUALITY, optimize=True)
        optimized = base64.b64encode(buf.getvalue()).decode()
        return optimized, "image/jpeg"
    except (UnidentifiedImageError, Exception):
        # If anything goes wrong, fall through to store as-is
        return data, mime_type


@router.put("/logo", response_model=CompanyProfileOut)
def upload_logo(
    payload: LogoUpload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):

    # Decode to check file size before optimization. Strict, because this string is
    # later written into PDF markup: outside the base64 alphabet it would be HTML.
    try:
        raw_bytes = base64.b64decode(payload.data, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 data.")

    file_size_kb = len(raw_bytes) / 1024
    if file_size_kb > 100:
        raise HTTPException(
            status_code=400,
            detail="Logo size cannot exceed 100 KB.",
        )

    # The bytes decide the type, not the client: mime_type is served back on the public
    # share page, where image/svg+xml would run as a script on this origin.
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        detected_mime = "image/png"
    elif raw_bytes.startswith(b"\xff\xd8\xff"):
        detected_mime = "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Logo must be a PNG or JPEG image.")

    # Optimize (resize + compress)
    optimized_data, optimized_mime = _optimize_logo_image(payload.data, detected_mime)

    profile.logo_data = optimized_data
    profile.logo_mime_type = optimized_mime
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


@router.delete("/logo", response_model=CompanyProfileOut)
def remove_logo(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    profile.logo_data = None
    profile.logo_mime_type = None
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


# ---------------------------------------------------------------------------
# Invoice design (#1307)
# ---------------------------------------------------------------------------

@router.put("/invoice-design", response_model=CompanyProfileOut)
def update_invoice_design(
    payload: InvoiceDesignUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    """Save how this company's A4 sales invoices look. Applies to every invoice's
    PDF from now on, old ones included (it is read when the PDF is made)."""
    profile.invoice_design = payload.invoice_design
    profile.invoice_accent = payload.invoice_accent
    profile.invoice_logo_position = payload.invoice_logo_position
    if "invoice_text_styles" in payload.model_fields_set:
        styles = payload.invoice_text_styles
        # Only the chosen values are stored; nothing chosen is NULL.
        profile.invoice_text_styles = resolve_text_styles(styles.model_dump() if styles else None).as_dict() or None
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


# ---------------------------------------------------------------------------
# GST registration type: regular or composition
# ---------------------------------------------------------------------------

@router.get("/gst-registration/categories", response_model=list[CompositionCategoryInfo])
def composition_categories(current_user: User = Depends(get_current_user)):
    """The composition categories, their rate under the current rules and where it comes from."""
    return [
        CompositionCategoryInfo(
            key=key,
            label=rule.label,
            default_rate=float(rule.default_rate),
            tax_base=rule.tax_base,
            turnover_limit_note=rule.turnover_limit_note,
            source=rule.source,
        )
        for key, rule in CATEGORY_RULES.items()
    ]


@router.put("/gst-registration", response_model=CompanyProfileOut)
def update_gst_registration(
    payload: GstRegistrationUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    """Switch between a regular and a composition registration.

    Only bills saved from now on follow it: each bill keeps the document type it
    was issued as, so a switch never turns an old tax invoice into a bill of supply.
    """
    if payload.gst_registration_type == "composition" and not (profile.gst or "").strip():
        raise HTTPException(
            status_code=400,
            detail="The composition scheme is for GST-registered businesses. Enter the company GSTIN first.",
        )
    profile.gst_registration_type = payload.gst_registration_type
    profile.composition_category = payload.composition_category
    rate = payload.composition_rate
    if rate is not None and payload.composition_category is not None:
        # Storing the default would pin today's figure; NULL follows the rules.
        if Decimal(str(rate)) == CATEGORY_RULES[payload.composition_category].default_rate:
            rate = None
    profile.composition_rate = rate
    profile.composition_since = payload.composition_since
    db.commit()
    db.refresh(profile)
    track(
        "gst_registration_saved",
        distinct_id_for(current_user),
        {"registration_type": profile.gst_registration_type, "category": profile.composition_category},
    )
    return _company_to_out(profile)


@router.get("/invoice-design/preview")
def preview_invoice_design(
    request: Request,
    invoice_design: InvoiceDesignName | None = Query(None),
    invoice_accent: InvoiceAccentName | None = Query(None),
    invoice_logo_position: InvoiceLogoPosition | None = Query(None),
    invoice_text_styles: str | None = Query(
        None, max_length=2000, description="Highlight styles and font as JSON (the PUT body's shape)."
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    profile: CompanyProfile = Depends(get_active_company),
):
    """A4 PDF of a made-up bill (SAMPLE-001) in the given design, or the saved one
    for anything left out. Built in memory: it never creates an invoice."""
    saved = design_for(profile)
    text_styles = saved.text_styles
    if invoice_text_styles is not None:
        try:
            chosen = InvoiceTextStyles.model_validate_json(invoice_text_styles)
        except ValidationError:
            raise HTTPException(status_code=422, detail="invoice_text_styles is not a valid set of styles")
        text_styles = resolve_text_styles(chosen.model_dump())
    design = resolve_design(
        invoice_design or saved.name,
        invoice_accent or saved.accent,
        invoice_logo_position or saved.logo_position,
        text_styles,
    )
    # The pay QR is shown when the company prints one, pointing at the app itself:
    # a sample has no share page of its own.
    pay_qr_html = build_pay_qr_card_html(str(request.base_url)) if profile.show_pay_qr_on_invoice else ""
    pdf = render_sample_invoice_pdf(
        profile, design, invoice_bank_accounts(db, profile.id), pay_qr_html=pay_qr_html
    )
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": 'inline; filename="sample-bill.pdf"'},
    )


# ---------------------------------------------------------------------------
# Terms & Conditions CRUD
# ---------------------------------------------------------------------------

@router.get("/terms", response_model=list[CompanyTermOut])
def list_terms(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company.id)
        .order_by(CompanyTerm.serial_number)
        .all()
    )
    return [
        CompanyTermOut(id=t.id, company_id=t.company_id, serial_number=t.serial_number, content=t.content)
        for t in terms
    ]


@router.post("/terms", response_model=CompanyTermOut)
def create_term(
    payload: CompanyTermCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    max_serial = (
        db.query(func.coalesce(func.max(CompanyTerm.serial_number), 0))
        .filter(CompanyTerm.company_id == company.id)
        .scalar()
    )
    term = CompanyTerm(
        company_id=company.id,
        serial_number=max_serial + 1,
        content=payload.content.strip(),
    )
    db.add(term)
    db.commit()
    db.refresh(term)
    return CompanyTermOut(id=term.id, company_id=term.company_id, serial_number=term.serial_number, content=term.content)


@router.put("/terms/{term_id}", response_model=CompanyTermOut)
def update_term(
    term_id: int,
    payload: CompanyTermUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    term = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.id == term_id, CompanyTerm.company_id == company.id)
        .first()
    )
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    term.content = payload.content.strip()
    db.commit()
    db.refresh(term)
    return CompanyTermOut(id=term.id, company_id=term.company_id, serial_number=term.serial_number, content=term.content)


@router.delete("/terms/{term_id}", response_model=list[CompanyTermOut])
def delete_term(
    term_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    term = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.id == term_id, CompanyTerm.company_id == company.id)
        .first()
    )
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    db.delete(term)
    db.commit()
    # Re-sequence serial numbers
    _serial_company_terms(company.id, db)
    # Return updated list
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company.id)
        .order_by(CompanyTerm.serial_number)
        .all()
    )
    return [
        CompanyTermOut(id=t.id, company_id=t.company_id, serial_number=t.serial_number, content=t.content)
        for t in terms
    ]
