"""SMTP failures give useful responses without aborting a reminder batch."""

import io
import smtplib
from datetime import datetime
from unittest.mock import AsyncMock, MagicMock

import pytest

from src.api.routes import email as email_routes
from src.core.config import settings
from src.models.buyer import Buyer
from src.models.company import CompanyProfile
from src.models.email_log import EmailLog
from src.models.invoice import Invoice
from src.models.payment import Payment
from src.models.smtp_config import SMTPConfig
from src.models.user import User, UserRole
from src.services import mail
from src.services import pdf_paper


@pytest.fixture
def recipients(db_session, monkeypatch, request):
    monkeypatch.setattr(settings, "DEPLOYMENT_MODE", "single_tenant")
    user = User(
        id=1, email="test@example.com", full_name="Test Admin", hashed_password="x", role=UserRole.admin,
    )
    company = CompanyProfile(
        id=1, name="Email Test Co", address="", gst="", phone_number="", currency_code="INR",
    )
    config = SMTPConfig(
        name="test", host="smtp.example.com", port=587, username="test",
        password="test-password", from_email="sender@example.com", from_name="Sender",
        is_active=True, use_starttls=True,
    )
    db_session.add_all([user, company, config])
    db_session.flush()
    rows = []
    recipient_count = getattr(request, "param", 3)
    for index in range(recipient_count):
        ledger = Buyer(
            company_id=company.id, name=f"Customer {index}", address="", phone_number="",
            email=f"customer{index}@example.com",
        )
        db_session.add(ledger)
        db_session.flush()
        invoice = Invoice(
            company_id=company.id, ledger_id=ledger.id, created_by=user.id,
            invoice_number=f"INV-{index}", voucher_type="sales", status="active",
            taxable_amount=100, total_amount=100, invoice_date=datetime(2026, 2, 1),
        )
        db_session.add(invoice)
        db_session.flush()
        rows.append((ledger.id, invoice.id, ledger.email))
    db_session.commit()

    # Rendering is unrelated to delivery; keep the real route, mail service and log.
    monkeypatch.setattr(email_routes, "render_invoice_pdf", lambda *args, **kwargs: io.BytesIO(b"pdf"))
    pdf = MagicMock()
    pdf.write_pdf.return_value = b"pdf"
    monkeypatch.setattr(pdf_paper.weasyprint, "HTML", MagicMock(return_value=pdf))
    return rows


def _send(client, kind, recipient):
    ledger_id, invoice_id, _ = recipient
    entity_id = invoice_id if kind == "invoice" else ledger_id
    payload = {"from_date": "2026-02-01", "to_date": "2026-02-28"} if kind == "ledger-statement" else {}
    return client.post(f"/api/email/{kind}/{entity_id}", json=payload)


@pytest.mark.parametrize("kind", ["invoice", "ledger-statement", "payment-reminder"])
def test_single_send_returns_a_safe_error_and_keeps_the_failed_log(
    client, db_session, monkeypatch, recipients, kind,
):
    error = smtplib.SMTPAuthenticationError(535, b"private authentication details")
    deliver = MagicMock(side_effect=error)
    monkeypatch.setattr(mail, "_send_sync", deliver)

    response = _send(client, kind, recipients[0])

    assert response.status_code == 400, response.text
    assert response.json() == {"detail": "Could not send the email. Check the SMTP settings."}
    deliver.assert_called_once()
    log = db_session.query(EmailLog).one()
    assert log.status == "failed"
    assert log.error_message == str(error)
    history = client.get("/api/email-logs/", params={"status": "failed"})
    assert history.status_code == 200
    assert history.json()["items"][0]["error_message"] == str(error)


@pytest.mark.parametrize("kind", ["invoice", "ledger-statement", "payment-reminder"])
def test_single_send_still_succeeds(client, db_session, monkeypatch, recipients, kind):
    deliver = MagicMock()
    monkeypatch.setattr(mail, "_send_sync", deliver)

    response = _send(client, kind, recipients[0])

    assert response.status_code == 200, response.text
    deliver.assert_called_once()
    assert db_session.query(EmailLog).one().status == "sent"


@pytest.mark.parametrize(("due_date", "expected"), [(datetime(2026, 6, 4), "04 Jun 2026"), (None, None)])
def test_invoice_email_shows_the_due_date(client, db_session, monkeypatch, recipients, due_date, expected):
    invoice = db_session.get(Invoice, recipients[0][1])
    invoice.due_date = due_date
    db_session.commit()
    send = AsyncMock()
    monkeypatch.setattr(email_routes, "send_email", send)

    response = _send(client, "invoice", recipients[0])

    assert response.status_code == 200, response.text
    html_body = send.call_args.kwargs["html_body"]
    if expected:
        assert "Due date" in html_body
        assert expected in html_body
    else:
        assert "Due date" not in html_body


@pytest.mark.parametrize("kind", ["invoice", "payment-reminder", "due-reminders"])
@pytest.mark.parametrize(
    ("currency", "expected"),
    [("INR", "₹1,00,000.00"), ("USD", "$100,000.00"), ("EUR", "€100,000.00"),
     ("GBP", "£100,000.00"), (None, "₹1,00,000.00")],
)
@pytest.mark.parametrize("recipients", [1], indirect=True)
def test_email_amounts_use_the_company_currency(
    client, db_session, monkeypatch, recipients, kind, currency, expected,
):
    company = db_session.get(CompanyProfile, 1)
    company.currency_code = currency
    invoice = db_session.get(Invoice, recipients[0][1])
    invoice.company_currency_code = None
    invoice.taxable_amount = invoice.total_amount = 100_000
    db_session.commit()
    send = AsyncMock()
    monkeypatch.setattr(email_routes, "send_email", send)

    response = (client.post("/api/email/due-reminders", json={}) if kind == "due-reminders"
                else _send(client, kind, recipients[0]))

    assert response.status_code == 200, response.text
    send.assert_awaited_once()
    html_body = send.call_args.kwargs["html_body"]
    # A reminder includes the balance and the remaining amount of its invoice.
    assert html_body.count(expected) == (1 if kind == "invoice" else 2)
    assert "₹₹" not in html_body


@pytest.mark.parametrize(
    ("received", "label", "balance"),
    [(1_250_000, "Closing balance", "₹11,50,000.00 Cr"),
     (0, "Closing balance", "₹1,00,000.00 Dr"),
     (100_000, "Closing balance", "₹0.00")],
)
@pytest.mark.parametrize("recipients", [1], indirect=True)
def test_statement_email_shows_the_closing_balance_with_its_side(
    client, db_session, monkeypatch, recipients, received, label, balance,
):
    ledger_id, invoice_id, _ = recipients[0]
    invoice = db_session.get(Invoice, invoice_id)
    invoice.taxable_amount = invoice.total_amount = 100_000
    if received:
        db_session.add(Payment(
            company_id=1, ledger_id=ledger_id, created_by=1, amount=received,
            date=datetime(2026, 2, 2), voucher_type="receipt", status="active",
        ))
    db_session.commit()
    send = AsyncMock()
    monkeypatch.setattr(email_routes, "send_email", send)

    response = _send(client, "ledger-statement", recipients[0])

    assert response.status_code == 200, response.text
    send.assert_awaited_once()
    html_body = send.call_args.kwargs["html_body"]
    assert label in html_body
    assert balance in html_body
    assert "Dr = amount due to " in html_body
    assert ". Cr = amount due to " in html_body
    assert "₹1,00,000.00" in html_body
    assert "₹-" not in html_body and "-₹" not in html_body
    if received > 100_000:
        assert "₹12,50,000.00" in html_body


@pytest.mark.parametrize(
    ("recipients", "expected_message"),
    [
        (0, "Due reminders sent to 0 ledgers"),
        (1, "Due reminders sent to 1 ledger"),
    ],
    indirect=["recipients"],
)
def test_bulk_reminders_message_matches_sent_count(client, monkeypatch, recipients, expected_message):
    monkeypatch.setattr(mail, "_send_sync", MagicMock())

    response = client.post("/api/email/due-reminders", json={})

    assert response.status_code == 200, response.text
    assert response.json()["message"] == expected_message


def test_bulk_reminders_continue_after_a_failed_delivery(client, db_session, monkeypatch, recipients):
    error = smtplib.SMTPRecipientsRefused({recipients[1][2]: (550, b"recipient rejected")})
    attempted = []

    def deliver(config, message):
        attempted.append(message["To"])
        if message["To"] == recipients[1][2]:
            raise error

    monkeypatch.setattr(mail, "_send_sync", deliver)

    response = client.post("/api/email/due-reminders", json={})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["message"] == "Due reminders sent to 2 ledgers"
    assert [row["ledger_id"] for row in body["sent"]] == [recipients[0][0], recipients[2][0]]
    assert [row["ledger_id"] for row in body["failed"]] == [recipients[1][0]]
    assert body["skipped"] == []
    assert attempted == [row[2] for row in recipients]
    logs = db_session.query(EmailLog).order_by(EmailLog.id).all()
    assert [log.status for log in logs] == ["sent", "failed", "sent"]
    assert logs[1].error_message == str(error)


@pytest.mark.parametrize("recipients", [1], indirect=True)
def test_an_invoice_from_before_company_scoping_can_still_be_emailed(client, db_session, monkeypatch, recipients):
    db_session.get(Invoice, recipients[0][1]).company_id = None
    db_session.commit()
    send = AsyncMock()
    monkeypatch.setattr(email_routes, "send_email", send)

    response = _send(client, "invoice", recipients[0])

    assert response.status_code == 200, response.text
    assert send.call_args.kwargs["attachments"] == [(b"pdf", "invoice_INV-0.pdf")]
