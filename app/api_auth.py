from datetime import datetime, timedelta, timezone
from hashlib import sha256
from os import environ
from secrets import token_urlsafe
from typing import Annotated

import jwt
from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from pwdlib import PasswordHash
from pwdlib.exceptions import UnknownHashError
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher
from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.mail import deliver, is_configured
from app.models import User

router = APIRouter(prefix="/auth", tags=["Authentication"])
Database = Annotated[Session, Depends(get_db)]
passwords = PasswordHash((Argon2Hasher(), BcryptHasher()))
dummy_hash = passwords.hash("AQMS invalid account timing check")
bearer = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/token")
issuer = "aqms"
audience = "aqms-api"


def signing_key() -> str:
    key = environ.get("AQMS_JWT_SECRET", "")
    if len(key.encode()) < 32:
        raise RuntimeError("AQMS_JWT_SECRET must contain at least 32 bytes")
    return key


class Registration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    email: EmailStr = Field(max_length=200)
    password: str = Field(min_length=12, max_length=128)


class Credentials(BaseModel):
    email: EmailStr = Field(max_length=200)
    password: str = Field(min_length=1, max_length=128)


class SessionToken(BaseModel):
    access_token: str
    token_type: str = "bearer"


class Profile(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    email: str
    role: str
    province_id: int | None
    region_id: int | None
    email_verified_at: datetime | None


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)


def unauthorized() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail="Invalid credentials or expired session",
        headers={"WWW-Authenticate": "Bearer"},
    )


def current_user(token: Annotated[str, Depends(bearer)], db: Database) -> User:
    try:
        payload = jwt.decode(
            token,
            signing_key(),
            algorithms=["HS256"],
            issuer=issuer,
            audience=audience,
            options={"require": ["exp", "iat", "sub"]},
        )
        user_id = int(payload["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise unauthorized() from None
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise unauthorized()
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_role(user: User, *roles: str) -> None:
    if user.role not in roles:
        raise HTTPException(403, "This role cannot perform that action")


def authenticate(db: Session, email: str, password: str) -> SessionToken:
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
    if upgraded:
        user.password_hash = upgraded
        db.commit()
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": str(user.id), "iss": issuer, "aud": audience,
         "iat": now, "exp": now + timedelta(minutes=30)},
        signing_key(),
        algorithm="HS256",
    )
    return SessionToken(access_token=token)


@router.post("/register", response_model=Profile, status_code=201)
def register(data: Registration, db: Database):
    user = User(
        name=data.name,
        email=data.email.lower(),
        password_hash=passwords.hash(data.password),
        role="citizen",
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email is already registered") from None
    db.refresh(user)
    return user


@router.post("/login", response_model=SessionToken)
def login(data: Credentials, db: Database):
    return authenticate(db, data.email, data.password)


@router.post("/token", response_model=SessionToken)
def login_form(form: Annotated[OAuth2PasswordRequestForm, Depends()], db: Database):
    if len(form.username) > 200 or len(form.password) > 128:
        raise unauthorized()
    return authenticate(db, form.username, form.password)


@router.get("/me", response_model=Profile)
def profile(user: CurrentUser):
    return user


@router.patch("/me", response_model=Profile)
def update_profile(data: ProfileUpdate, user: CurrentUser, db: Database):
    user.name = data.name
    db.commit()
    db.refresh(user)
    return user


class EmailChallenge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=32, max_length=32)


@router.post("/email/challenge", status_code=202)
def request_email_challenge(user: CurrentUser, db: Database):
    if user.email_verified_at is not None:
        return {"status": "verified"}
    if not is_configured():
        raise HTTPException(503, "Email verification service is unavailable")
    now = datetime.now(timezone.utc)
    code = token_urlsafe(24)
    issued = db.execute(update(User).where(
        User.id == user.id, User.email_verified_at.is_(None),
        or_(User.email_challenge_at.is_(None), User.email_challenge_at < now - timedelta(minutes=15)),
    ).values(
        email_challenge_hash=sha256(code.encode()).hexdigest(), email_challenge_at=now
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
    verified = db.execute(update(User).where(
        User.id == user.id, User.email_verified_at.is_(None),
        User.email_challenge_at >= now - timedelta(minutes=30),
        User.email_challenge_hash == sha256(data.code.encode()).hexdigest(),
    ).values(
        email_verified_at=now, email_challenge_hash=None, email_challenge_at=None
    ).execution_options(synchronize_session=False))
    if verified.rowcount != 1:
        db.rollback()
        raise HTTPException(422, "The email code is invalid or expired")
    db.commit()
    db.refresh(user)
    return user
