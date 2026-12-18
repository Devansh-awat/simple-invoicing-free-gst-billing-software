from datetime import datetime

from sqlalchemy import CheckConstraint, Column, Date, DateTime, ForeignKey, Integer, Numeric, SmallInteger, String, Text, UniqueConstraint, text

from src.db.base import Base


class CompositionReturnFiling(Base):
    """What the owner recorded about one CMP-08 quarter or one GSTR-4 year.

    Only what they told us: paid or filed, when, the ARN. The figures themselves
    are always computed from the books (src/services/gst_returns/cmp08.py), so
    an edited bill shows up in the statement instead of a stale copy.
    """

    __tablename__ = "composition_return_filings"
    __table_args__ = (
        UniqueConstraint(
            "company_id", "return_type", "financial_year_start", "quarter",
            name="uq_composition_return_filings_period",
        ),
        CheckConstraint("return_type IN ('cmp08', 'gstr4')", name="ck_composition_return_filings_type"),
        CheckConstraint("status IN ('pending', 'paid', 'filed')", name="ck_composition_return_filings_status"),
        CheckConstraint("quarter BETWEEN 0 AND 4", name="ck_composition_return_filings_quarter"),
    )

    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("company_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    return_type = Column(String(8), nullable=False)
    financial_year_start = Column(Integer, nullable=False)
    # 1-4 for a CMP-08 quarter (1 = Apr-Jun); 0 for a GSTR-4 year.
    quarter = Column(SmallInteger, nullable=False, default=0, server_default=text("0"))
    status = Column(String(16), nullable=False, default="pending", server_default=text("'pending'"))
    tax_paid = Column(Numeric(12, 2), nullable=True)
    interest_paid = Column(Numeric(12, 2), nullable=True)
    paid_on = Column(Date, nullable=True)
    filed_on = Column(Date, nullable=True)
    arn = Column(String(32), nullable=True)
    notes = Column(Text, nullable=True)
    # The composition rate (percent) in force when the quarter was recorded paid or
    # filed, so a later rate change does not rewrite a quarter that is done.
    rate = Column(Numeric(5, 2), nullable=True)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
