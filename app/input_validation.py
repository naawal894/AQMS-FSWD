"""Shared constraints for user-supplied API fields."""
import re
import unicodedata
from typing import Annotated

from pydantic import AfterValidator, BeforeValidator, EmailStr, Field, StringConstraints

RecordId = Annotated[int, Field(gt=0, le=2_147_483_647)]
BodyId = Annotated[RecordId, Field(strict=True)]
Code = Annotated[str, Field(pattern=r"^(?:[0-9]{6}|[A-Za-z0-9_-]{32})$")]


def bare_address(value):
    if isinstance(value, str):
        value = value.strip()
        if len(value) > 200 or re.search(r"[<>\s]", value):
            raise ValueError("Enter only the email address, including a complete domain.")
    return value


def complete_domain(value: str) -> str:
    suffix = value.rsplit(".", 1)[-1]
    if suffix.isascii() and len(suffix) < 2:
        raise ValueError("Enter a complete email domain, such as example.com.")
    return value


def personal_name(value: str) -> str:
    if not any(c.isalpha() for c in value) or any(
        unicodedata.category(c)[0] not in "LM" and c not in " .'-’‐‑" for c in value
    ):
        raise ValueError("Use letters, spaces, apostrophes, periods or hyphens.")
    return value


def meaningful_text(value: str) -> str:
    if (not any(c.isalnum() for c in value)
            or any(unicodedata.category(c) in {"Cc", "Cs"} and c not in "\r\n\t" for c in value)):
        raise ValueError("Include at least one letter or number and remove control characters.")
    return value


def nonblank(value: str) -> str:
    if not any(c.isprintable() and not c.isspace() for c in value):
        raise ValueError("Include a visible character.")
    return value


Address = Annotated[EmailStr, Field(max_length=200), BeforeValidator(bare_address),
                    AfterValidator(complete_domain)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
                 AfterValidator(personal_name)]
NewPassword = Annotated[str, Field(min_length=12, max_length=128), AfterValidator(nonblank)]
