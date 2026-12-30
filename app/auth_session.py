from os import environ
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from pwdlib.hashers.bcrypt import BcryptHasher
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User

passwords = PasswordHash((Argon2Hasher(), BcryptHasher()))
dummy_hash = passwords.hash("AQMS invalid account timing check")

Database = Annotated[Session, Depends(get_db)]


bearer = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/token")
issuer = "aqms"
audience = "aqms-api"


def signing_key() -> str:
    key = environ.get("AQMS_JWT_SECRET", "")
    if len(key.encode()) < 32:
        raise RuntimeError("AQMS_JWT_SECRET must contain at least 32 bytes")
    return key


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
    if user is None or not user.is_active or payload.get("av", 0) != user.auth_version:
        raise unauthorized()
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require_role(user: User, *roles: str) -> None:
    if user.role not in roles:
        raise HTTPException(403, "This role cannot perform that action")
