"""Poll verified stations and process deduplicated SMTP alert attempts."""

from datetime import datetime, timedelta, timezone
from os import getenv
import logging
import time

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.database import SessionLocal
from app.forecast_job import publish_forecasts
from app.ingest_estimates import backfill_cams_history, ingest_estimates
from app.ingest_hawanama import ingest_hawanama
from app.ingest_waqi import ingest
from app.mail import deliver
from app.models import AlertHistory, AlertRule, AQIReading, City, User

logger = logging.getLogger(__name__)


def send_notification(email: str, city: str, reading: AQIReading, threshold: float) -> str:
    return deliver(email, "AQMS threshold alert",
        f"{city}: observed AQI {reading.aqi:g} exceeded your threshold of {threshold:g}.\n"
        f"Observed at {reading.recorded_at.isoformat()} from {reading.source}.\n"
    )


def process_alerts() -> None:
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        db.execute(update(AlertHistory).where(
            AlertHistory.status == "sending", AlertHistory.attempted_at < now - timedelta(minutes=10)
        ).values(status="unknown"))
        db.commit()
        latest = select(AQIReading.id, func.row_number().over(
            partition_by=AQIReading.city_id, order_by=AQIReading.recorded_at.desc()
        ).label("position")).join(City, City.id == AQIReading.city_id).where(
            AQIReading.source == "WAQI",
            AQIReading.station_id == City.waqi_station_id,
            AQIReading.fetched_at.is_not(None),
            City.waqi_poll_status == "ok",
            City.waqi_polled_at.between(now - timedelta(hours=3), now),
            AQIReading.recorded_at.between(now - timedelta(hours=3), now),
        ).subquery()
        candidates = db.execute(select(AlertRule.id, AQIReading.id).join(
            AQIReading, AQIReading.city_id == AlertRule.city_id
        ).join(latest, latest.c.id == AQIReading.id).join(User, User.id == AlertRule.user_id).where(
            latest.c.position == 1,
            AlertRule.is_active.is_(True),
            User.is_active.is_(True),
            User.email_verified_at.is_not(None),
            AQIReading.aqi > AlertRule.threshold_aqi,
        )).all()

    for rule_id, reading_id in candidates:
        with SessionLocal() as db:
            rule, reading = db.get(AlertRule, rule_id), db.get(AQIReading, reading_id)
            if rule is None or reading is None or not rule.is_active or reading.aqi <= rule.threshold_aqi:
                continue
            user, city = db.get(User, rule.user_id), db.get(City, reading.city_id)
            if user is None or city is None or not user.is_active or user.email_verified_at is None or rule.city_id != city.id:
                continue
            if city.waqi_poll_status != "ok" or city.waqi_station_id != reading.station_id:
                continue
            existing = db.scalar(select(AlertHistory.id).where(
                AlertHistory.rule_id == rule_id, AlertHistory.reading_id == reading_id
            ))
            if existing is not None:
                continue
            attempt = AlertHistory(
                rule_id=rule_id, reading_id=reading_id, aqi_value=reading.aqi,
                attempted_at=datetime.now(timezone.utc), status="sending",
            )
            db.add(attempt)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                continue
            status = send_notification(user.email, city.name, reading, rule.threshold_aqi)
            attempt.status = status
            if status == "sent":
                attempt.sent_at = datetime.now(timezone.utc)
            db.commit()


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    raw_interval = getenv("AQMS_WORKER_INTERVAL_SECONDS", "").strip() or "900"
    interval = int(raw_interval)
    if interval < 60:
        raise RuntimeError("AQMS_WORKER_INTERVAL_SECONDS must be at least 60")
    while True:
        try:
            ingest_hawanama()
        except SQLAlchemyError:
            logger.warning("PAQI Hawanama observation storage unavailable")
        try:
            failures = backfill_cams_history()
            if failures:
                logger.warning("CAMS history backfill incomplete for %s cities", failures)
        except SQLAlchemyError:
            logger.warning("CAMS history backfill storage unavailable")
        try:
            failures = ingest_estimates()
            if failures:
                logger.warning("CAMS estimates unavailable for %s cities", failures)
        except SQLAlchemyError:
            logger.warning("Model estimate storage unavailable")
        try:
            failures = ingest()
            if failures:
                logger.warning("WAQI ingestion reported %s failed station requests", failures)
        except (RuntimeError, SQLAlchemyError):
            logger.warning("Station ingestion unavailable")
        try:
            process_alerts()
        except SQLAlchemyError:
            logger.warning("Alert processing unavailable")
        try:
            publish_forecasts()
        except SQLAlchemyError:
            logger.warning("Forecast publishing unavailable")
        time.sleep(interval)


if __name__ == "__main__":
    main()
