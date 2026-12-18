"""Keeps the regular-dealer returns away from a composition company.

A composition dealer files CMP-08 every quarter and GSTR-4 once a year, never
GSTR-1 or GSTR-3B (rule 62). The GSTR-1 and GSTR-3B endpoints call this first so
that a composition company gets a clear answer, not a return built from bills of
supply that carry no tax.
"""

from fastapi import HTTPException

from src.services.composition import is_composition

COMPOSITION_RETURNS_MESSAGE = (
    "This company is registered under the GST composition scheme, so it does not file "
    "{name}. File CMP-08 every quarter and GSTR-4 once a year instead: see Reports > "
    "Composition returns. If you need {name} for a period before you opted in, switch the "
    "GST registration type back to Regular in Company settings for that work."
)


def require_regular_dealer(company, return_name: str) -> None:
    if is_composition(company):
        raise HTTPException(
            status_code=409,
            detail=COMPOSITION_RETURNS_MESSAGE.format(name=return_name),
        )
