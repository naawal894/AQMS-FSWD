"""Poll verified stations and process deduplicated SMTP alert attempts."""

from argparse import ArgumentParser
from pathlib import Path
from datetime import datetime, timedelta, timezone
from os import getenv
import logging
import time

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app import operations
from app.database import SessionLocal
from app.forecast_job import publish_forecasts
from app.ingest_estimates import backfill_cams_history, ingest_estimates
from app.ingest_hawanama import ingest_hawanama
from app.ingest_waqi import WAQIConfigurationError, ingest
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


def run_cycle(*, alerts: bool):
    """Retry failed stages next cycle without blocking independent providers or training."""
    stages = [
        ("Hawanama", ingest_hawanama),
        ("CAMS history", backfill_cams_history),
        ("CAMS current", ingest_estimates),
        ("WAQI", ingest),
        ("Ridge", publish_forecasts),
    ]
    if alerts:
        stages.append(("alerts", process_alerts))
    results = {}
    for name, stage in stages:
        option = {"Hawanama": "AQMS_HAWANAMA", "CAMS current": "AQMS_MODEL_ESTIMATES",
                  "CAMS history": "AQMS_MODEL_ESTIMATES"}.get(name)
        if option and getenv(option, "true").strip().lower() in {"0", "false", "no"}:
            results[name] = "disabled"
            continue
        try:
            missing = stage()
            results[name] = "partial" if missing else "ok"
            if name in ("WAQI", "Hawanama", "CAMS history", "CAMS current"):
                operations.shared(lambda r: r.set("history-version", str(time.time_ns())))
            if missing:
                logger.warning("%s incomplete for %s locations", name, missing)
        except WAQIConfigurationError:
            results[name] = "unconfigured"
            logger.warning("WAQI token or station configuration unavailable")
        except Exception as exc:
            results[name] = "failed"
            # Provider errors can contain credential-bearing URLs.
            logger.warning("%s stage failed (%s). Will retry next cycle.", name, type(exc).__name__)
    return results


def main() -> None:
    parser = ArgumentParser()
    parser.add_argument("--no-alerts", action="store_true")
    parser.add_argument("--check", action="store_true", help="Check the local worker loop heartbeat")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    interval = int(getenv("AQMS_WORKER_INTERVAL_SECONDS", "").strip() or "900")
    if interval < 60:
        raise RuntimeError("Set AQMS_WORKER_INTERVAL_SECONDS to at least 60")
    heartbeat = getenv("AQMS_WORKER_HEARTBEAT")
    if args.check:
        if not heartbeat or not Path(heartbeat).is_file():
            raise SystemExit(1)
        raise SystemExit(int(time.time() - Path(heartbeat).stat().st_mtime > interval + 600))
    while True:
        if heartbeat:
            Path(heartbeat).touch()
        results = run_cycle(alerts=not args.no_alerts)
        operations.worker_cycle(interval, results)
        time.sleep(interval)


if __name__ == "__main__":
    main()
