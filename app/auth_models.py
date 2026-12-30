from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.input_validation import Address, Code, Name, NewPassword

class Registration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    email: Address
    password: NewPassword


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: Address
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
    name: Name


class EmailChallenge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Code


class PasswordResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: Address


class PasswordResetConfirmation(PasswordResetRequest):
    code: Code
    password: NewPassword
