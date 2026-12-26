from smtplib import SMTPAuthenticationError, SMTPDataError, SMTPServerDisconnected
from unittest.mock import MagicMock

import pytest

from app import mail


@pytest.fixture
def relay(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "relay.example.com")
    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.setenv("SMTP_FROM", "alerts@example.com")
    monkeypatch.setenv("SMTP_USERNAME", "test-login")
    monkeypatch.setenv("SMTP_PASSWORD", "test-key")
    smtp_factory = MagicMock()
    session = smtp_factory.return_value.__enter__.return_value
    session.send_message.return_value = {}
    monkeypatch.setattr(mail, "SMTP", smtp_factory)
    return smtp_factory, session


def test_probe_authenticates_without_sending(relay):
    factory, smtp = relay
    assert mail.probe() == "connected"
    factory.assert_called_once_with("relay.example.com", 587, timeout=15)
    assert [call[0] for call in smtp.method_calls] == ["starttls", "login"]
    assert smtp.starttls.call_args.kwargs["context"].check_hostname
    smtp.send_message.assert_not_called()


def test_rejects_invalid_port_without_connecting(relay, monkeypatch):
    factory, _ = relay
    monkeypatch.setenv("SMTP_PORT", "465")
    assert mail.probe() == "unconfigured"
    assert mail.deliver("test@example.com", "Smoke test", "Test message") == "unconfigured"
    factory.assert_not_called()


def test_authentication_error_never_submits(relay):
    _, smtp = relay
    smtp.login.side_effect = SMTPAuthenticationError(535, b"denied")
    assert mail.deliver("test@example.com", "Smoke test", "Test message") == "failed"
    smtp.send_message.assert_not_called()


@pytest.mark.parametrize(("failure", "status"), [
    (SMTPDataError(554, b"rejected"), "failed"),
    (SMTPServerDisconnected("disconnected during submission"), "unknown"),
])
def test_smtp_delivery_outcome(relay, failure, status):
    _, smtp = relay
    smtp.send_message.side_effect = failure
    assert mail.deliver("test@example.com", "Smoke test", "Test message") == status


def test_acceptance_survives_quit_disconnect(relay):
    factory, smtp = relay
    factory.return_value.__exit__.side_effect = SMTPServerDisconnected("disconnected after acceptance")
    assert mail.deliver("test@example.com", "Smoke test", "Test message") == "sent"
    assert [call[0] for call in smtp.method_calls] == ["starttls", "login", "send_message"]


@pytest.mark.parametrize("subject", ["Verify your AQMS email", "Reset your AQMS password"])
def test_branded_message_keeps_copyable_code_and_text_fallback(relay, subject):
    _, smtp = relay
    assert mail.deliver("test@example.org", subject, "Verification\n\n001234\n") == "sent"
    message = smtp.send_message.call_args.args[0]
    assert str(message["From"]) == "AQMS <alerts@example.com>"
    assert str(message["Reply-To"]) == "alerts@example.com"
    assert message.get_content_type() == "multipart/alternative"
    assert "001234" in message.get_body(("plain",)).get_content()
    markup = message.get_body(("html",)).get_content()
    assert "001234" in markup and "30 minutes" in markup
    images = [part for part in message.walk() if part.get_content_maintype() == "image"]
    assert len(images) == 2
    assert all("cid:" + part["Content-ID"][1:-1] in markup for part in images)


def test_alert_body_is_escaped():
    message = mail.compose("sender@example.org", "test@example.org", "AQMS alert", "<b>quoted</b>")
    assert "&lt;b&gt;quoted" in message.get_body(("html",)).get_content()
