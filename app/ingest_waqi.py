"""Fetch configured WAQI stations. Run periodically from one worker."""

from argparse import ArgumentParser
import logging
from datetime import datetime, timedelta, timezone
from os import getenv

import httpx
from sqlalchemy import select, update

from app.database import SessionLocal
from app.models import City
from app.waqi_storage import save_waqi_payload

logger = logging.getLogger(__name__)


class _PrivateWAQIRequests(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # The WAQI API requires the token in the query string. HTTPX's
        # default request log includes the URL, so omit these entries.
        return "https://api.waqi.info/" not in record.getMessage()


logging.getLogger("httpx").addFilter(_PrivateWAQIRequests())


class WAQIConfigurationError(RuntimeError):
    pass


def record_poll(city_id: int, station_id: str, status: str) -> None:
    with SessionLocal() as db:
        db.execute(update(City).where(City.id == city_id, City.waqi_station_id == station_id).values(
            waqi_polled_at=datetime.now(timezone.utc), waqi_poll_status=status
        ))
        db.commit()


def ingest(city_id: int | None = None) -> int:
    api_token = getenv("WAQI_API_TOKEN", "").strip()
    if not api_token or api_token == "demo":
        raise WAQIConfigurationError("Configure a WAQI provider token")

    with SessionLocal() as db:
        station_query = select(City.id, City.waqi_station_id).where(City.waqi_station_id.is_not(None))
        if city_id is not None:
            station_query = station_query.where(City.id == city_id)
        stations = db.execute(station_query.order_by(City.id)).all()
    if not stations:
        raise WAQIConfigurationError("No verified WAQI station ID is configured for the requested scope")

    failures = 0
    with httpx.Client(base_url="https://api.waqi.info", timeout=10) as client:
        for city_id, station in stations:
            try:
                if not station.isascii() or not station.isdecimal():
                    raise ValueError("Invalid numeric station ID")
                response = client.get(f"/feed/@{station}/", params={"token": api_token})
                if response.status_code == 429:
                    record_poll(city_id, station, "unavailable")
                    logger.warning("WAQI quota reached; ending this poll")
                    return failures + 1
                response.raise_for_status()
                payload = response.json()
                data = payload.get("data") if isinstance(payload, dict) else None
                if not isinstance(data, dict) or str(data.get("idx")) != station:
                    raise ValueError("Unexpected station")
                observed = datetime.fromisoformat(data.get("time", {}).get("iso", ""))
                if observed.tzinfo is None or observed > datetime.now(timezone.utc) + timedelta(minutes=5):
                    raise ValueError("Invalid provider timestamp")
                with SessionLocal() as db:
                    result = save_waqi_payload(db, city_id, payload, station_id=station)
                record_poll(city_id, station, "ok")
                logger.info("City %s observation %s", city_id, result["status"])
            except (httpx.HTTPError, ValueError, TypeError, AttributeError):
                failures += 1
                record_poll(city_id, station, "unavailable")
                logger.warning("WAQI observation unavailable for city %s", city_id)
    return failures


if __name__ == "__main__":
    parser = ArgumentParser(description="Fetch and verify configured WAQI station observations")
    parser.add_argument("--city-id", type=int, help="Check only the configured station for this city")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    try:
        failures = ingest(args.city_id)
    except WAQIConfigurationError as error:
        parser.exit(1, f"{error}\n")
    raise SystemExit(int(failures > 0))
