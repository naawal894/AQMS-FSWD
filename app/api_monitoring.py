from datetime import datetime, timedelta, timezone

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import and_, func, or_, select

from app import operations
from app.input_validation import RecordId
from app.api_auth import CurrentUser, Database, require_role
from app.aqi_provider_data import CAMS_SOURCE, CURRENT_MAX_AGE, HAWANAMA_SOURCE
from app.city_catalogue import CATALOGUE
from app.models import AQIReading, City, FavoriteCity, ForecastRun, Province, Region

from app.api_city_details import router as city_details_router
from app.api_city_scope import CitySnapshot, CityView, Observation, city_scope, scoped_city, utc_timestamp

router = APIRouter(tags=["Monitoring"])


class CatalogueReview(BaseModel):
    provider_id: int
    name: str
    province: str
    reason: str


class CatalogueMetadata(BaseModel):
    aliases: dict[int, list[str]]
    pending: list[CatalogueReview]


@router.get("/catalogue", response_model=CatalogueMetadata)
def catalogue_metadata(db: Database, user: CurrentUser):
    scoped = city_scope(user).join(Province, Region.province_id == Province.id).with_only_columns(
        City.id, Province.name, Region.name, City.name
    )
    scoped_ids = {(province, region, name): city_id for city_id, province, region, name in db.execute(scoped)}
    aliases: dict[int, list[str]] = {}
    pending = []
    for entry in CATALOGUE:
        if entry.status == "pending":
            if user.role in {"citizen", "super_admin"}:
                pending.append({"provider_id": entry.provider_id, "name": entry.provider_name,
                                "province": entry.province, "reason": entry.note})
        elif entry.provider_name and entry.provider_name != entry.city:
            city_id = scoped_ids.get(entry.locality)
            if city_id is not None:
                aliases.setdefault(city_id, []).append(entry.provider_name)
    return {"aliases": aliases, "pending": pending}


@router.get("/cities", response_model=list[CitySnapshot])
def cities(db: Database, user: CurrentUser):
    scoped_cities = db.scalars(city_scope(user).order_by(City.name, City.id)).all()
    if not scoped_cities:
        return []
    now = datetime.now(timezone.utc)
    ranked = (
        select(AQIReading.id, func.row_number().over(
            partition_by=(AQIReading.city_id, AQIReading.source),
            order_by=(AQIReading.recorded_at.desc(), AQIReading.id.desc()),
        ).label("position"))
        .join(City, City.id == AQIReading.city_id)
        .where(
            City.id.in_([city.id for city in scoped_cities]),
            or_(
                and_(AQIReading.source == "WAQI", AQIReading.station_id == City.waqi_station_id,
                     AQIReading.recorded_at <= now),
                and_(AQIReading.source == HAWANAMA_SOURCE, AQIReading.station_id.is_(None),
                     AQIReading.recorded_at <= now),
                and_(AQIReading.source == CAMS_SOURCE, AQIReading.station_id.is_(None),
                     AQIReading.recorded_at.between(now - CURRENT_MAX_AGE, now)),
            ),
        )
        .subquery()
    )
    readings = {
        (reading.city_id, reading.source): reading
        for reading in db.scalars(
            select(AQIReading).join(ranked, ranked.c.id == AQIReading.id)
            .where(ranked.c.position == 1)
        )
    }
    result = []
    for city in scoped_cities:
        waqi = readings.get((city.id, "WAQI"))
        paqi = readings.get((city.id, HAWANAMA_SOURCE))
        observation = max((reading for reading in (paqi, waqi) if reading is not None),
                          key=lambda reading: utc_timestamp(reading.recorded_at), default=None)
        estimate = readings.get((city.id, CAMS_SOURCE))
        if observation is None:
            freshness = "unavailable"
        elif observation.source == HAWANAMA_SOURCE:
            freshness = ("recent" if now - utc_timestamp(observation.recorded_at) <= CURRENT_MAX_AGE
                         else "cached")
        elif (
            city.waqi_poll_status == "ok"
            and city.waqi_polled_at is not None
            and now - utc_timestamp(city.waqi_polled_at) <= timedelta(minutes=30)
            and now - utc_timestamp(observation.recorded_at) <= timedelta(hours=3)
        ):
            freshness = "recent"
        else:
            freshness = "cached"
        # Retain the measured value for provenance even if an estimate is
        # preferred on screen after the measurement ages out.
        if estimate and (not observation or now - utc_timestamp(observation.recorded_at) > CURRENT_MAX_AGE):
            display_kind = "estimate"
        elif observation:
            display_kind = "station"
        else:
            display_kind = "unavailable"
        result.append({"city": city, "observation": observation, "freshness": freshness,
                       "estimate": estimate, "display_kind": display_kind,
                       "provider_status": city.waqi_poll_status,
                       "station_configured": city.waqi_station_id is not None})
    return result


router.include_router(city_details_router)


@router.post("/favorites/{city_id}", response_model=CityView)
def favorite(city_id: RecordId, db: Database, user: CurrentUser):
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
def unfavorite(city_id: RecordId, db: Database, user: CurrentUser):
    from app.crud import remove_favorite

    require_role(user, "citizen")
    remove_favorite(db, user.id, city_id)

@router.get("/admin/operations")
def operations_overview(db: Database, user: CurrentUser):
    require_role(user, "super_admin")
    now = datetime.now(timezone.utc)
    total = db.scalar(select(func.count(City.id)))
    latest = db.execute(
        select(ForecastRun.city_id, func.max(ForecastRun.last_observed_at))
        .join(City, ForecastRun.city_id == City.id)
        .where(ForecastRun.last_observed_at.between(now - CURRENT_MAX_AGE, now),
               or_(ForecastRun.station_id.in_([CAMS_SOURCE, HAWANAMA_SOURCE]),
                   ForecastRun.station_id == City.waqi_station_id))
        .group_by(ForecastRun.city_id)
    ).all()
    expiring = sum(now - utc_timestamp(stamp) >= CURRENT_MAX_AGE - timedelta(hours=1) for _, stamp in latest)
    sources = db.execute(
        select(AQIReading.source, func.count(func.distinct(AQIReading.city_id)),
               func.max(AQIReading.recorded_at))
        .join(City, AQIReading.city_id == City.id)
        .where(AQIReading.recorded_at.between(now - CURRENT_MAX_AGE, now),
               or_(and_(AQIReading.source == "WAQI", AQIReading.station_id == City.waqi_station_id),
                   and_(AQIReading.source.in_([CAMS_SOURCE, HAWANAMA_SOURCE]), AQIReading.station_id.is_(None))))
        .group_by(AQIReading.source)
    )
    return dict(operations.metrics(), checked=now, total=total, expiring=expiring,
                current=len(latest) - expiring, missing=total - len(latest),
                providers={source: dict(count=count, latest=utc_timestamp(stamp))
                           for source, count, stamp in sources})
