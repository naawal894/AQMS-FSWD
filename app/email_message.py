"""Self-contained transactional email for clients with or without HTML support."""
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from html import escape
from pathlib import Path
import re

ASSETS = Path(__file__).with_name("email_assets")


def compose(sender: str, recipient: str, subject: str, content: str) -> EmailMessage:
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = formataddr(("AQMS", sender)), recipient, subject
    message["Reply-To"] = sender
    message.set_content(content)
    code = re.search(r"(?m)^[0-9]{6}$", content)
    if code and subject in {"Verify your AQMS email", "Reset your AQMS password", "AQMS design preview"}:
        preview = subject == "AQMS design preview"
        recovery = subject == "Reset your AQMS password"
        title = "Reset your password" if recovery else "Verify your email"
        intro = ("Design preview only. This sample code does not work on any account." if preview
                 else "Enter this code on the AQMS password recovery page." if recovery
                 else "Enter this code in your AQMS profile to confirm your email address.")
        detail = f"""<p style="margin:12px 0 20px">{intro}</p>
        <div dir="ltr" style="background:#ecf2e9;border:1px solid #c9d9cb;border-radius:12px;
        user-select:all;padding:16px 0 16px 6px;font:bold 32px/1.3 'Courier New',monospace;letter-spacing:6px;color:#083e32">
        {code.group()}</div>
        <p style="font-size:14px;margin:16px 0 0">{"Preview only" if preview else "Valid for 30 minutes"} &middot; Never share your code.</p>"""
    else:
        title = escape(subject)
        detail = '<p style="overflow-wrap:anywhere">' + "<br>".join(map(escape, content.splitlines())) + "</p>"

    logo, city = make_msgid(), make_msgid()
    html = (ASSETS / "message.html").read_text(encoding="utf-8").format(
        title=title, detail=detail, logo=logo[1:-1], city=city[1:-1])
    message.add_alternative(html, subtype="html")
    part = message.get_payload()[-1]
    for cid, filename, subtype in [(logo, "aqms.png", "png"), (city, "lahore.jpg", "jpeg")]:
        part.add_related((ASSETS / filename).read_bytes(), maintype="image", subtype=subtype,
                         cid=cid, disposition="inline")
    return message
