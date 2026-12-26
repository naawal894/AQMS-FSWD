from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, TypeAdapter
from sqlalchemy import and_, func, or_, select

from app import operations
from app.input_validation import RecordId
from app.api_auth import CurrentUser, Database, require_role
from app.aqi_provider_data import CAMS_SOURCE, CURRENT_MAX_AGE, HAWANAMA_SOURCE, FORECAST_HISTORY_HOURS, hourly_tail
from app.city_catalogue import CATALOGUE
from app.geography_scope import accessible_city_query
from app.models import AQIReading, City, FavoriteCity, Forecast, ForecastRun, Province, Region, User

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
    station_id: str | None = None


class CitySnapshot(BaseModel):
    city: CityView
    observation: Observation | None
    freshness: str
    provider_status: str | None
    station_configured: bool
    estimate: Observation | None = None
    display_kind: Literal["station", "estimate", "unavailable"]


class CatalogueReview(BaseModel):
    provider_id: int
    name: str
    province: str
    reason: str


class CatalogueMetadata(BaseModel):
    aliases: dict[int, list[str]]
    pending: list[CatalogueReview]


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


history_rows = TypeAdapter(list[Observation])


@router.get("/cities/{city_id}/history", response_model=list[Observation])
def history(
    response: Response,
    city_id: RecordId,
    db: Database,
    user: CurrentUser,
    hours: Annotated[int, Query(ge=1, le=24 * 31)] = 72,
    series: Literal["observed", "hawanama", "estimated"] = "observed",
):
    city = scoped_city(db, user, city_id)
    end = datetime.now(timezone.utc)
    if series == "observed":
        source_filter = and_(AQIReading.source == "WAQI", AQIReading.station_id.is_not(None),
                             AQIReading.station_id == city.waqi_station_id)
    else:
        source = CAMS_SOURCE if series == "estimated" else HAWANAMA_SOURCE
        source_filter = and_(AQIReading.source == source, AQIReading.station_id.is_(None))
    key = operations.history_key(user, city, hours, series)
    response.headers["X-AQMS-Cache"] = "BYPASS"
    if key:
        cached = operations.shared(lambda r: r.get(key))
        if cached:
            try:
                valid_until, payload = cached.split("|", 1)
                if float(valid_until) > end.timestamp():
                    return Response(content=payload, media_type="application/json",
                                    headers={"X-AQMS-Cache": "HIT"})
            except ValueError:
                pass
    rows = db.scalars(
        select(AQIReading)
        .where(
            AQIReading.city_id == city.id,
            source_filter,
            AQIReading.recorded_at.between(end - timedelta(hours=hours), end),
        )
        .order_by(AQIReading.recorded_at)
        .limit(5000)
    ).all()
    if rows and key:
        payload = history_rows.dump_json(history_rows.validate_python(rows))
        # Expire no later than the oldest row leaves the requested rolling window.
        cutoff = utc_timestamp(rows[0].recorded_at) + timedelta(hours=hours)
        value = str(cutoff.timestamp()).encode() + b"|" + payload
        if operations.shared(lambda r: r.set(key, value, ex=45)):
            return Response(content=payload, media_type="application/json",
                            headers={"X-AQMS-Cache": "MISS"})
    return rows


@router.get("/favorites", response_model=list[CityView])
def favorites(db: Database, user: CurrentUser):
    require_role(user, "citizen")
    return db.scalars(
        select(City).join(FavoriteCity, FavoriteCity.city_id == City.id)
        .where(FavoriteCity.user_id == user.id).order_by(City.name)
    ).all()


@router.get("/cities/{city_id}/pipeline")
def city_pipeline(city_id: RecordId, db: Database, user: CurrentUser):
    require_role(user, "super_admin", "provincial_admin", "regional_officer")
    city = scoped_city(db, user, city_id)
    now = datetime.now(timezone.utc)
    rows = []
    for source in ("WAQI", HAWANAMA_SOURCE, CAMS_SOURCE):
        station = city.waqi_station_id if source == "WAQI" else None
        if source == "WAQI" and not station:
            continue
        samples = db.execute(select(AQIReading.recorded_at, AQIReading.fetched_at).where(
            AQIReading.city_id == city_id, AQIReading.source == source,
            AQIReading.station_id == station,
            AQIReading.recorded_at.between(now - timedelta(days=60), now),
            AQIReading.aqi >= 0,
        )).all()
        tail = hourly_tail(t for t, _ in samples)
        last_fetch = max((utc_timestamp(t) for _, t in samples if t), default=None)
        run = db.scalar(select(ForecastRun).where(
            ForecastRun.city_id == city_id, ForecastRun.station_id == (station or source),
        ).order_by(ForecastRun.last_observed_at.desc(), ForecastRun.issued_at.desc()).limit(1))
        age = now - utc_timestamp(run.last_observed_at) if run else None
        status = "waiting" if age is None else (
            "expired" if age > CURRENT_MAX_AGE else
            "expiring" if age >= CURRENT_MAX_AGE - timedelta(hours=1) else "current"
        )
        rows.append({"source": source, "hours": len(tail), "last_fetch": last_fetch,
                     "last_input": tail[-1] if tail else None, "state": status,
                     "published": utc_timestamp(run.issued_at) if run else None,
                     "expires": utc_timestamp(run.last_observed_at) + CURRENT_MAX_AGE if run else None})
    return {"required_hours": FORECAST_HISTORY_HOURS, "series": rows}


@router.get("/cities/{city_id}/forecast")
def forecast(city_id: RecordId, db: Database, user: CurrentUser, hours: Literal["24", "48"] = "24"):
    city = scoped_city(db, user, city_id)
    horizon = int(hours)
    now = datetime.now(timezone.utc)
    candidates = ([city.waqi_station_id] if city.waqi_station_id is not None else []) + [
        HAWANAMA_SOURCE, CAMS_SOURCE,
    ]
    run = None
    for candidate_station in candidates:
        run = db.scalar(select(ForecastRun).where(
            ForecastRun.city_id == city_id,
            ForecastRun.station_id == candidate_station,
            ForecastRun.last_observed_at.between(now - timedelta(hours=3), now),
        ).order_by(ForecastRun.issued_at.desc()).limit(1))
        if run is not None:
            break
    if run is None:
        sources = {HAWANAMA_SOURCE: [], CAMS_SOURCE: []}
        if city.waqi_station_id:
            sources["WAQI"] = []
        for source, station, stamp in db.execute(
            select(AQIReading.source, AQIReading.station_id, AQIReading.recorded_at).where(
                AQIReading.city_id == city.id,
                AQIReading.recorded_at.between(now - timedelta(days=60), now),
                AQIReading.source.in_(sources.keys()),
                AQIReading.aqi >= 0,
            )
        ):
            if station == (city.waqi_station_id if source == "WAQI" else None):
                sources[source].append(stamp)
        tails = {source: hourly_tail(times) for source, times in sources.items()}
        recent = {key: tail for key, tail in tails.items() if tail and now - tail[-1] <= CURRENT_MAX_AGE}
        best = max(recent or tails, key=lambda key: len(tails[key]))
        history = tails[best]
        if not history:
            reason = "No hourly history is available yet."
        elif not recent:
            reason = "The latest available history is over three hours old."
        elif len(history) < FORECAST_HISTORY_HOURS:
            reason = f"The longest recent series has {len(history)} consecutive hours. Training needs 10 days without gaps."
        else:
            reason = "History is ready. The forecast worker has not published a new run yet."
        return {"status": "unavailable", "reason": reason, "source": best if history else None,
                "history_hours": len(history), "required_hours": FORECAST_HISTORY_HOURS}
    points = db.execute(select(Forecast.forecast_for, Forecast.predicted_aqi).where(
        Forecast.run_id == run.id,
        Forecast.forecast_for > now,
        Forecast.forecast_for <= utc_timestamp(run.last_observed_at) + timedelta(hours=horizon),
    ).order_by(Forecast.forecast_for)).all()
    return {
        "status": "predicted",
        "source": run.evaluation.get("source", "WAQI"),
        "issued_at": run.issued_at,
        "last_observed_at": run.last_observed_at,
        "version": run.version,
        "horizon_hours": horizon,
        "evaluation": run.evaluation[hours],
        "evaluation_origins": run.evaluation["origins"],
        "points": [dict(point._mapping) for point in points],
    }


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
