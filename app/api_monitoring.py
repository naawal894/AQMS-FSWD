from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select

from app.api_auth import CurrentUser, Database, require_role
from app.geography_scope import accessible_city_query
from app.models import AQIReading, City, FavoriteCity, Forecast, ForecastRun, User

router = APIRouter(tags=["Monitoring"])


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


class CitySnapshot(BaseModel):
    city: CityView
    observation: Observation | None
    freshness: str
    provider_status: str | None
    station_configured: bool


def city_scope(user: User):
    try:
        return accessible_city_query(user)
    except PermissionError:
        raise HTTPException(403, "This account has no monitoring scope") from None


def scoped_city(db: Database, user: CurrentUser, city_id: int) -> City:
    city = db.scalar(city_scope(user).where(City.id == city_id))
    if city is None:
        raise HTTPException(404, "City not found in your scope")
    return city


def utc_timestamp(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


@router.get("/cities", response_model=list[CitySnapshot])
def cities(db: Database, user: CurrentUser):
    scoped_cities = db.scalars(city_scope(user).order_by(City.name, City.id)).all()
    if not scoped_cities:
        return []
    now = datetime.now(timezone.utc)
    ranked = (
        select(AQIReading.id, func.row_number().over(
            partition_by=AQIReading.city_id,
            order_by=(AQIReading.recorded_at.desc(), AQIReading.id.desc()),
        ).label("position"))
        .join(City, City.id == AQIReading.city_id)
        .where(
            City.id.in_([city.id for city in scoped_cities]),
            AQIReading.source == "WAQI",
            AQIReading.station_id == City.waqi_station_id,
            AQIReading.recorded_at <= now,
        )
        .subquery()
    )
    readings = {
        reading.city_id: reading
        for reading in db.scalars(
            select(AQIReading).join(ranked, ranked.c.id == AQIReading.id)
            .where(ranked.c.position == 1)
        )
    }
    result = []
    for city in scoped_cities:
        observation = readings.get(city.id)
        if observation is None:
            freshness = "unavailable"
        elif (
            city.waqi_poll_status == "ok"
            and city.waqi_polled_at is not None
            and now - utc_timestamp(city.waqi_polled_at) <= timedelta(minutes=30)
            and now - utc_timestamp(observation.recorded_at) <= timedelta(hours=3)
        ):
            freshness = "recent"
        else:
            freshness = "cached"
        result.append({"city": city, "observation": observation, "freshness": freshness,
                       "provider_status": city.waqi_poll_status,
                       "station_configured": city.waqi_station_id is not None})
    return result


@router.get("/cities/{city_id}/history", response_model=list[Observation])
def history(
    city_id: int,
    db: Database,
    user: CurrentUser,
    hours: Annotated[int, Query(ge=1, le=24 * 31)] = 72,
):
    city = scoped_city(db, user, city_id)
    end = datetime.now(timezone.utc)
    return db.scalars(
        select(AQIReading)
        .where(
            AQIReading.city_id == city.id,
            AQIReading.source == "WAQI",
            AQIReading.station_id == city.waqi_station_id,
            AQIReading.station_id.is_not(None),
            AQIReading.recorded_at.between(end - timedelta(hours=hours), end),
        )
        .order_by(AQIReading.recorded_at)
        .limit(5000)
    ).all()


@router.get("/favorites", response_model=list[CityView])
def favorites(db: Database, user: CurrentUser):
    require_role(user, "citizen")
    return db.scalars(
        select(City).join(FavoriteCity, FavoriteCity.city_id == City.id)
        .where(FavoriteCity.user_id == user.id).order_by(City.name)
    ).all()


@router.get("/cities/{city_id}/forecast")
def forecast(city_id: int, db: Database, user: CurrentUser, hours: Literal["24", "48"] = "24"):
    city = scoped_city(db, user, city_id)
    horizon = int(hours)
    now = datetime.now(timezone.utc)
    run = db.scalar(select(ForecastRun).where(
        ForecastRun.city_id == city_id,
        ForecastRun.station_id == city.waqi_station_id,
        ForecastRun.last_observed_at.between(now - timedelta(hours=3), now),
    ).order_by(ForecastRun.issued_at.desc()).limit(1))
    if run is None:
        return {"status": "unavailable", "reason": "No recent forecast from verified station history"}
    points = db.execute(select(Forecast.forecast_for, Forecast.predicted_aqi).where(
        Forecast.run_id == run.id,
        Forecast.forecast_for > now,
        Forecast.forecast_for <= utc_timestamp(run.last_observed_at) + timedelta(hours=horizon),
    ).order_by(Forecast.forecast_for)).all()
    return {
        "status": "predicted", "issued_at": run.issued_at, "last_observed_at": run.last_observed_at,
        "version": run.version, "horizon_hours": horizon, "evaluation": run.evaluation[hours],
        "evaluation_origins": run.evaluation["origins"],
        "points": [dict(point._mapping) for point in points],
    }


@router.post("/favorites/{city_id}", response_model=CityView)
def favorite(city_id: int, db: Database, user: CurrentUser):
    from app.crud import add_favorite
    from sqlalchemy.exc import IntegrityError

    require_role(user, "citizen")
    city = scoped_city(db, user, city_id)
    try:
        add_favorite(db, user.id, city_id)
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(FavoriteCity.id).where(
            FavoriteCity.user_id == user.id, FavoriteCity.city_id == city_id
        ))
        if existing is None:
            raise
    return city


@router.delete("/favorites/{city_id}", status_code=204)
def unfavorite(city_id: int, db: Database, user: CurrentUser):
    from app.crud import remove_favorite

    require_role(user, "citizen")
    remove_favorite(db, user.id, city_id)
