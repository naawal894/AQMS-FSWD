"""Publish forecasts trained and evaluated on continuous hourly observations."""

import logging
from datetime import datetime, timedelta, timezone

import numpy as np
from sklearn.linear_model import Ridge
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.aqi_provider_data import CAMS_SOURCE, HAWANAMA_SOURCE, FORECAST_HISTORY_HOURS, hourly_tail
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
    dates = hourly_tail(hourly)
    values = [hourly[date] for date in dates]
    # Require at least three non-overlapping 48-hour holdouts after the initial training window.
    if len(values) < FORECAST_HISTORY_HOURS:
        return None
    return dates, values, most_recent


def publish_forecasts():
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        cities = db.execute(select(City.id, City.waqi_station_id).order_by(City.id)).all()
    for city_id, waqi_station_id in cities:
        try:
            publish_city(city_id, waqi_station_id, now)
        except (ValueError, OverflowError, FloatingPointError, np.linalg.LinAlgError, IntegrityError) as exc:
            logger.warning("Skipped city %s (%s)", city_id, type(exc).__name__)


def measured_overlap(db, city_id, station_id, dates, estimates, horizon):
    """Compare CAMS-trained holdouts with coincident, independent station data."""
    for source in ("WAQI", HAWANAMA_SOURCE):
        if source == "WAQI" and not station_id:
            continue
        rows = db.execute(select(AQIReading.recorded_at, AQIReading.aqi).where(
            AQIReading.city_id == city_id, AQIReading.source == source,
            AQIReading.station_id == (station_id if source == "WAQI" else None),
            AQIReading.recorded_at >= dates[0], AQIReading.recorded_at < dates[-1] + HOUR,
        ).order_by(AQIReading.recorded_at))
        measured = {}
        for stamp, value in rows:
            stamp = stamp.astimezone(timezone.utc) if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)
            if np.isfinite(value) and value >= 0:
                measured[stamp.replace(minute=0, second=0, microsecond=0)] = value
        errors = [abs(window[i] - measured[dates[j * 48 + i]])
                  for j, window in enumerate(estimates) for i in range(horizon)
                  if dates[j * 48 + i] in measured]
        if len(errors) >= 12:
            return {"source": source, "samples": len(errors), "mae": float(np.mean(errors))}
    return None


def publish_city(city_id, waqi_station_id, now):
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
            return
        source, version, run_station_id, dates, values, most_recent = chosen
        exists = db.scalar(select(ForecastRun.id).where(
            ForecastRun.city_id == city_id, ForecastRun.station_id == run_station_id,
            ForecastRun.last_observed_at == most_recent, ForecastRun.version == version,
        ))
        if exists is not None:
            return
        estimates, baselines, actuals = [], [], []
        windows = min(7, (len(values) - 96) // 48)
        for origin in range(len(values) - windows * 48, len(values), 48):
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
        predictions = predict(values, dates, 48)
        if not np.isfinite(predictions).all() or not np.isfinite(residuals).all():
            raise ValueError("Non-finite forecast")
        for horizon in (24, 48):
            metrics = evaluation[str(horizon)]
            if source == CAMS_SOURCE:
                metrics["measured_check"] = measured_overlap(
                    db, city_id, waqi_station_id, dates[-windows * 48:], estimates, horizon
                )
            metrics["outside_training_range"] = (
                min(predictions[:horizon]) < min(values) or max(predictions[:horizon]) > max(values)
            )
        run = ForecastRun(
            city_id=city_id, station_id=run_station_id, last_observed_at=most_recent,
            issued_at=now, version=version, evaluation=evaluation,
        )
        try:
            db.add(run)
            db.flush()
            for step, value in enumerate(predictions, start=1):
                db.add(Forecast(
                    city_id=city_id, run_id=run.id, forecast_for=most_recent + step * HOUR,
                    generated_at=now, model_version=version, predicted_aqi=value,
                ))
            db.commit()
            logger.info("Published %s forecast for city %s", source, city_id)
        except IntegrityError:
            db.rollback()
            raise
