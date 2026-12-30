from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from pydantic import TypeAdapter
from sqlalchemy import and_, select

from app import operations
from app.input_validation import RecordId
from app.api_auth import CurrentUser, Database, require_role
from app.aqi_provider_data import CAMS_SOURCE, CURRENT_MAX_AGE, HAWANAMA_SOURCE, FORECAST_HISTORY_HOURS, hourly_tail
from app.models import AQIReading, City, FavoriteCity, Forecast, ForecastRun

from app.api_city_scope import CityView, Observation, scoped_city, utc_timestamp

router = APIRouter()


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
