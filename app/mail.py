from contextlib import contextmanager
from dataclasses import dataclass
from email.message import EmailMessage
from os import getenv
from smtplib import SMTP, SMTPException, SMTPRecipientsRefused, SMTPResponseException
import ssl

from email_validator import validate_email


@dataclass(frozen=True, repr=False)
class SMTPSettings:
    host: str
    port: int
    sender: str
    username: str
    password: str


def _settings() -> SMTPSettings | None:
    host = getenv("SMTP_HOST", "").strip()
    sender = getenv("SMTP_FROM", "").strip()
    username, password = getenv("SMTP_USERNAME", "").strip(), getenv("SMTP_PASSWORD", "")
    if not host or not sender or bool(username) != bool(password):
        return None
    try:
        port = int(getenv("SMTP_PORT", "").strip() or "587")
        sender = validate_email(sender, check_deliverability=False).normalized
    except ValueError:
        return None
    if not 1 <= port <= 65535 or port == 465:
        return None
    return SMTPSettings(host, port, sender, username, password)


def is_configured() -> bool:
    return _settings() is not None


@contextmanager
def _session(settings: SMTPSettings):
    with SMTP(settings.host, settings.port, timeout=15) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if settings.username:
            smtp.login(settings.username, settings.password)
        yield smtp


def probe() -> str:
    """Check STARTTLS and authentication without submitting a message."""
    settings = _settings()
    if settings is None:
        return "unconfigured"
    try:
        with _session(settings):
            pass
    except (OSError, SMTPException):
        return "failed"
    return "connected"


def deliver(recipient: str, subject: str, content: str) -> str:
    settings = _settings()
    if settings is None:
        return "unconfigured"
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = settings.sender, recipient, subject
    message.set_content(content)
    submitting = accepted = False
    try:
        with _session(settings) as smtp:
            submitting = True
            accepted = not smtp.send_message(message)
    except (SMTPResponseException, SMTPRecipientsRefused):
        return "sent" if accepted else "failed"
    except (OSError, SMTPException):
        if accepted:
            return "sent"
        return "unknown" if submitting else "failed"
    return "sent" if accepted else "failed"


if __name__ == "__main__":
    from app import config  # Load the local .env without printing values.

    result = probe()
    if result == "connected":
        print("SMTP STARTTLS and configured authentication passed. No message was sent.")
    elif result == "unconfigured":
        print("SMTP settings are missing or invalid. Use a STARTTLS port such as 587.")
    else:
        print("SMTP connection, STARTTLS, or authentication failed. No message was sent.")
    raise SystemExit(int(result != "connected"))
