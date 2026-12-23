"""Publish forecasts trained and evaluated on verified hourly station observations."""

import logging
from datetime import datetime, timedelta, timezone

import numpy as np
from sklearn.linear_model import Ridge
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.database import SessionLocal
from app.forecasting import make_features
from app.models import AQIReading, City, Forecast, ForecastRun

logger = logging.getLogger(__name__)
VERSION = "ridge-verified-hourly-v1"
HOUR = timedelta(hours=1)


def predict(history, dates, horizon):
    features = [make_features(history[:index], dates[index].hour) for index in range(24, len(history))]
    model = Ridge(alpha=1.0).fit(features, history[24:])
    values = list(history)
    for step in range(1, horizon + 1):
        at = dates[-1] + step * HOUR
        estimate = model.predict([make_features(values, at.hour)])[0]
        values.append(max(0.0, float(estimate)))
    return values[-horizon:]


def publish_forecasts():
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        stations = db.execute(select(City.id, City.waqi_station_id).where(
            City.waqi_station_id.is_not(None)
        )).all()
    for city_id, station_id in stations:
        with SessionLocal() as db:
            observations = db.execute(select(AQIReading.recorded_at, AQIReading.aqi).where(
                AQIReading.city_id == city_id,
                AQIReading.source == "WAQI",
                AQIReading.station_id == station_id,
                AQIReading.recorded_at.between(now - timedelta(days=60), now),
            ).order_by(AQIReading.recorded_at)).all()
            hourly = {}
            for timestamp, aqi in observations:
                timestamp = timestamp.astimezone(timezone.utc) if timestamp.tzinfo else timestamp.replace(tzinfo=timezone.utc)
                if np.isfinite(aqi) and aqi >= 0:
                    hourly[timestamp.replace(minute=0, second=0, microsecond=0)] = aqi
            if not hourly:
                continue
            most_recent = max(hourly)
            if now - most_recent > timedelta(hours=3):
                continue
            dates = [most_recent]
            while dates[-1] - HOUR in hourly:
                dates.append(dates[-1] - HOUR)
            dates.reverse()
            values = [hourly[date] for date in dates]
            # Three non-overlapping 48-hour holdouts after the initial training window.
            if len(values) < 96 + 3 * 48:
                continue
            exists = db.scalar(select(ForecastRun.id).where(
                ForecastRun.city_id == city_id, ForecastRun.station_id == station_id,
                ForecastRun.last_observed_at == most_recent, ForecastRun.version == VERSION,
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
            evaluation = {"origins": len(actuals), "method": "chronological recursive holdout",
                          "training_data_start": dates[0].isoformat()}
            for horizon in (24, 48):
                errors = residuals[:, :horizon]
                persistence = baseline_errors[:, :horizon]
                evaluation[str(horizon)] = {
                    "mae": float(np.mean(np.abs(errors))),
                    "rmse": float(np.sqrt(np.mean(errors ** 2))),
                    "persistence_mae": float(np.mean(np.abs(persistence))),
                }
            run = ForecastRun(city_id=city_id, station_id=station_id, last_observed_at=most_recent,
                              issued_at=now, version=VERSION, evaluation=evaluation)
            try:
                db.add(run)
                db.flush()
                for step, value in enumerate(predict(values, dates, 48), start=1):
                    db.add(Forecast(city_id=city_id, run_id=run.id, forecast_for=most_recent + step * HOUR,
                                    generated_at=now, model_version=VERSION, predicted_aqi=value))
                db.commit()
                logger.info("Published verified forecast for city %s", city_id)
            except IntegrityError:
                db.rollback()
                raise
