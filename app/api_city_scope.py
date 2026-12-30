from datetime import datetime, timezone
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict

from app.input_validation import RecordId
from app.api_auth import CurrentUser, Database
from app.geography_scope import accessible_city_query
from app.models import City, User

class CityView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    region_id: int
    latitude: float | None
    longitude: float | None


class Observation(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    aqi: float
    source: str
    recorded_at: datetime
    fetched_at: datetime | None
    dominant_pollutant: str | None
    pm25: float | None
    pm10: float | None
    no2: float | None
    co: float | None
    station_id: str | None = None


class CitySnapshot(BaseModel):
    city: CityView
    observation: Observation | None
    freshness: str
    provider_status: str | None
    station_configured: bool
    estimate: Observation | None = None
    display_kind: Literal["station", "estimate", "unavailable"]


def city_scope(user: User):
    try:
        return accessible_city_query(user)
    except PermissionError:
        raise HTTPException(403, "This account has no monitoring scope") from None


def scoped_city(db: Database, user: CurrentUser, city_id: RecordId) -> City:
    city = db.scalar(city_scope(user).where(City.id == city_id))
    if city is None:
        raise HTTPException(404, "City not found in your scope")
    return city


def utc_timestamp(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
