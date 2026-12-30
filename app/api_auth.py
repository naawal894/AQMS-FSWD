from datetime import datetime, timedelta, timezone
from hashlib import sha256
from secrets import randbelow
import hmac
from typing import Annotated

import jwt
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from pwdlib.exceptions import UnknownHashError
from pydantic import ValidationError
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.operations import account_delay
from app.database import SessionLocal
from app.mail import deliver, is_configured
from app.models import User

from app.auth_models import (
    Credentials, EmailChallenge, PasswordResetConfirmation, PasswordResetRequest,
    Profile, ProfileUpdate, Registration, SessionToken,
)
from app.auth_session import CurrentUser, Database, audience, dummy_hash, issuer, passwords, require_role, signing_key, unauthorized

router = APIRouter(prefix="/auth", tags=["Authentication"])


def new_code() -> str:
    return f"{randbelow(1_000_000):06d}"


def code_digest(purpose: str, email: str, code: str) -> str:
    if len(code) == 32:  # Allow outstanding legacy challenges until their original expiry.
        return sha256(code.encode()).hexdigest()
    payload = f"aqms-code:{purpose}:{email.lower()}:{code}".encode()
    return hmac.digest(signing_key().encode(), payload, "sha256").hex()


def check_code(db, scope, digest_column, attempts, digest, message):
    # Claim a try atomically, including across concurrent API workers.
    claimed = db.execute(update(User).where(
        *scope, digest_column.is_not(None), attempts < 5,
    ).values({attempts: attempts + 1}).returning(digest_column)
        .execution_options(synchronize_session=False)).scalar_one_or_none()
    if claimed is None or not hmac.compare_digest(claimed, digest):
        db.commit()
        raise HTTPException(422, message)


def account_budget(action: str, email: str):
    key = hmac.digest(signing_key().encode(), f"limit:{action}:{email.lower()}".encode(), "sha256")
    delay = account_delay(key.hex())
    if delay > 0:
        raise HTTPException(429, "Too many requests", headers={"Retry-After": str(delay)})


def authenticate(db: Session, email: str, password: str) -> SessionToken:
    account_budget("login", email)
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if user is None or not user.is_active:
        passwords.verify(password, dummy_hash)
        raise unauthorized()
    try:
        valid, upgraded = passwords.verify_and_update(password, user.password_hash)
    except (ValueError, UnknownHashError):
        raise unauthorized() from None
    if not valid:
        raise unauthorized()
    version = user.auth_version
    if upgraded:
        changed = db.execute(update(User).where(
            User.id == user.id, User.password_hash == user.password_hash, User.auth_version == version,
        ).values(password_hash=upgraded))
        if changed.rowcount != 1:
            db.rollback()
            raise unauthorized()
        db.commit()
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": str(user.id), "iss": issuer, "aud": audience,
         "iat": now, "exp": now + timedelta(minutes=30), "av": version},
        signing_key(),
        algorithm="HS256",
    )
    return SessionToken(access_token=token)


@router.post("/register", response_model=Profile, status_code=201)
def register(data: Registration, db: Database, tasks: BackgroundTasks):
    account_budget("register", data.email)
    should_send_code = is_configured()
    code = new_code() if should_send_code else None
    now = datetime.now(timezone.utc) if should_send_code else None
    user = User(
        name=data.name,
        email=data.email.lower(),
        password_hash=passwords.hash(data.password),
        role="citizen",
        email_challenge_hash=code_digest("verify", data.email, code) if code else None,
        email_challenge_at=now,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email is already registered") from None
    if code is not None:
        tasks.add_task(_deliver_registration_code, user.id, user.email, code)
    db.refresh(user)
    return user


def _deliver_registration_code(user_id: int, email: str, code: str) -> None:
    result = deliver(
        email,
        "Verify your AQMS email",
        f"Enter this code in AQMS within 30 minutes:\n\n{code}\n",
    )
    if result != "failed":
        return
    digest = code_digest("verify", email, code)
    with SessionLocal() as db:
        db.execute(update(User).where(
            User.id == user_id, User.email_challenge_hash == digest,
        ).values(email_challenge_hash=None, email_challenge_at=None, email_attempts=0))
        db.commit()


@router.post("/login", response_model=SessionToken)
def login(data: Credentials, db: Database):
    return authenticate(db, data.email, data.password)


@router.post("/token", response_model=SessionToken)
def login_form(form: Annotated[OAuth2PasswordRequestForm, Depends()], db: Database):
    try:
        data = Credentials(email=form.username, password=form.password)
    except ValidationError:
        raise unauthorized() from None
    return authenticate(db, data.email, data.password)


@router.get("/me", response_model=Profile)
def profile(user: CurrentUser):
    return user


@router.patch("/me", response_model=Profile)
def update_profile(data: ProfileUpdate, user: CurrentUser, db: Database):
    user.name = data.name
    db.commit()
    db.refresh(user)
    return user


def send_password_reset(email: str) -> None:
    now = datetime.now(timezone.utc)
    code = new_code()
    with SessionLocal() as db:
        issued = db.execute(update(User).where(
            User.email == email, User.is_active.is_(True), User.email_verified_at.is_not(None),
            User.role != "super_admin",
            or_(User.password_reset_at.is_(None), User.password_reset_at < now - timedelta(minutes=15)),
        ).values(password_reset_hash=code_digest("reset", email, code), password_reset_at=now, reset_attempts=0))
        if issued.rowcount != 1:
            return
        db.commit()

    deliver(email, "Reset your AQMS password",
            f"Enter this code on the AQMS password recovery page within 30 minutes:\n\n{code}\n\n"
            "If you didn’t request this, you can ignore this email.")


@router.post("/password/reset/request", status_code=202)
def request_password_reset(data: PasswordResetRequest, tasks: BackgroundTasks):
    if not is_configured():
        raise HTTPException(503, "Password recovery is temporarily unavailable")
    account_budget("recover", data.email)
    tasks.add_task(send_password_reset, data.email.lower())
    return {"status": "accepted"}


@router.post("/password/reset/confirm", status_code=204)
def confirm_password_reset(data: PasswordResetConfirmation, db: Database):
    now = datetime.now(timezone.utc)
    match = (
        User.email == data.email.lower(), User.is_active.is_(True), User.email_verified_at.is_not(None),
        User.role != "super_admin",
        User.password_reset_at >= now - timedelta(minutes=30),
    )
    check_code(db, match, User.password_reset_hash, User.reset_attempts,
               code_digest("reset", data.email, data.code), "The password reset code is invalid or expired")
    changed = db.execute(update(User).where(*match).values(
        password_hash=passwords.hash(data.password), password_reset_hash=None,
        auth_version=User.auth_version + 1,
    ))
    if changed.rowcount != 1:
        db.rollback()
        raise HTTPException(422, "The password reset code is invalid or expired")
    db.commit()


@router.post("/email/challenge", status_code=202)
def request_email_challenge(user: CurrentUser, db: Database):
    if user.email_verified_at is not None:
        return {"status": "verified"}
    if not is_configured():
        raise HTTPException(503, "Email verification service is unavailable")
    now = datetime.now(timezone.utc)
    code = new_code()
    issued = db.execute(update(User).where(
        User.id == user.id, User.email_verified_at.is_(None),
        or_(User.email_challenge_at.is_(None), User.email_challenge_at < now - timedelta(minutes=15)),
    ).values(
        email_challenge_hash=code_digest("verify", user.email, code), email_challenge_at=now, email_attempts=0
    ).execution_options(synchronize_session=False))
    if issued.rowcount != 1:
        db.rollback()
        raise HTTPException(429, "An email code was requested recently")
    db.commit()
    result = deliver(user.email, "Verify your AQMS email", f"Enter this code in AQMS within 30 minutes:\n\n{code}\n")
    if result != "sent":
        raise HTTPException(503, "Email delivery could not be confirmed")
    return {"status": "sent"}


@router.post("/email/verify", response_model=Profile)
def verify_email(data: EmailChallenge, user: CurrentUser, db: Database):
    now = datetime.now(timezone.utc)
    scope = (
        User.id == user.id, User.email_verified_at.is_(None),
        User.email_challenge_at >= now - timedelta(minutes=30),
    )
    check_code(db, scope, User.email_challenge_hash, User.email_attempts,
               code_digest("verify", user.email, data.code), "The email code is invalid or expired")
    verified = db.execute(update(User).where(*scope).values(
        email_verified_at=now, email_challenge_hash=None, email_challenge_at=None
    ).execution_options(synchronize_session=False))
    if verified.rowcount != 1:
        db.rollback()
        raise HTTPException(422, "The email code is invalid or expired")
    db.commit()
    db.refresh(user)
    return user
