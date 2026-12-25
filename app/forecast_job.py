"""Publish forecasts trained and evaluated on continuous hourly observations."""

import logging
from datetime import datetime, timedelta, timezone

import numpy as np
from sklearn.linear_model import Ridge
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.aqi_provider_data import CAMS_SOURCE, HAWANAMA_SOURCE
from app.database import SessionLocal
from app.forecasting import make_features
from app.models import AQIReading, City, Forecast, ForecastRun

logger = logging.getLogger(__name__)
VERSION = "ridge-verified-hourly-v1"
HOUR = timedelta(hours=1)
SOURCE_SPECS = (
    ("WAQI", "ridge-verified-hourly-v1"),
    (HAWANAMA_SOURCE, "ridge-hawanama-hourly-v1"),
    (CAMS_SOURCE, "ridge-cams-hourly-v1"),
)


def predict(history, dates, horizon):
    features = [make_features(history[:index], dates[index].hour) for index in range(24, len(history))]
    model = Ridge(alpha=1.0).fit(features, history[24:])
    values = list(history)
    for step in range(1, horizon + 1):
        at = dates[-1] + step * HOUR
        estimate = model.predict([make_features(values, at.hour)])[0]
        values.append(max(0.0, float(estimate)))
    return values[-horizon:]


def _load_continuous_series(db, city_id: int, source: str, station_id: str | None, now: datetime):
    query = select(AQIReading.recorded_at, AQIReading.aqi).where(
        AQIReading.city_id == city_id,
        AQIReading.source == source,
        AQIReading.recorded_at.between(now - timedelta(days=60), now),
    )
    if source == "WAQI":
        query = query.where(AQIReading.station_id == station_id)
    else:
        query = query.where(AQIReading.station_id.is_(None))
    observations = db.execute(query.order_by(AQIReading.recorded_at)).all()
    hourly = {}
    for timestamp, aqi in observations:
        timestamp = timestamp.astimezone(timezone.utc) if timestamp.tzinfo else timestamp.replace(tzinfo=timezone.utc)
        if np.isfinite(aqi) and aqi >= 0:
            hourly[timestamp.replace(minute=0, second=0, microsecond=0)] = aqi
    if not hourly:
        return None
    most_recent = max(hourly)
    if now - most_recent > timedelta(hours=3):
        return None
    dates = [most_recent]
    while dates[-1] - HOUR in hourly:
        dates.append(dates[-1] - HOUR)
    dates.reverse()
    values = [hourly[date] for date in dates]
    # Three non-overlapping 48-hour holdouts after the initial training window.
    if len(values) < 96 + 3 * 48:
        return None
    return dates, values, most_recent


def publish_forecasts():
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        cities = db.execute(select(City.id, City.waqi_station_id).order_by(City.id)).all()
    for city_id, waqi_station_id in cities:
        with SessionLocal() as db:
            chosen = None
            for source, version in SOURCE_SPECS:
                if source == "WAQI" and waqi_station_id is None:
                    continue
                series = _load_continuous_series(db, city_id, source, waqi_station_id, now)
                if series is not None:
                    run_station_id = waqi_station_id if source == "WAQI" else source
                    chosen = (source, version, run_station_id, *series)
                    break
            if chosen is None:
                continue
            source, version, run_station_id, dates, values, most_recent = chosen
            exists = db.scalar(select(ForecastRun.id).where(
                ForecastRun.city_id == city_id, ForecastRun.station_id == run_station_id,
                ForecastRun.last_observed_at == most_recent, ForecastRun.version == version,
            ))
            if exists is not None:
                continue
            estimates, baselines, actuals = [], [], []
            for origin in range(len(values) - 3 * 48, len(values), 48):
                estimates.append(predict(values[:origin], dates[:origin], 48))
                baselines.append([values[origin - 1]] * 48)
                actuals.append(values[origin:origin + 48])
            residuals = np.asarray(estimates) - np.asarray(actuals)
            baseline_errors = np.asarray(baselines) - np.asarray(actuals)
            evaluation = {
                "origins": len(actuals),
                "method": "chronological recursive holdout",
                "source": source,
                "training_data_start": dates[0].isoformat(),
            }
            for horizon in (24, 48):
                errors = residuals[:, :horizon]
                persistence = baseline_errors[:, :horizon]
                evaluation[str(horizon)] = {
                    "mae": float(np.mean(np.abs(errors))),
                    "rmse": float(np.sqrt(np.mean(errors ** 2))),
                    "persistence_mae": float(np.mean(np.abs(persistence))),
                }
            run = ForecastRun(
                city_id=city_id, station_id=run_station_id, last_observed_at=most_recent,
                issued_at=now, version=version, evaluation=evaluation,
            )
            try:
                db.add(run)
                db.flush()
                for step, value in enumerate(predict(values, dates, 48), start=1):
                    db.add(Forecast(
                        city_id=city_id, run_id=run.id, forecast_for=most_recent + step * HOUR,
                        generated_at=now, model_version=version, predicted_aqi=value,
                    ))
                db.commit()
                logger.info("Published %s forecast for city %s", source, city_id)
            except IntegrityError:
                db.rollback()
                raise
