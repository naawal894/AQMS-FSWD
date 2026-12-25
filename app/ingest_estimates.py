"""Store current CAMS estimates separately from station observations."""

import logging
from datetime import datetime, timezone
from os import getenv

import httpx
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.database import SessionLocal
from app.aqi_provider_data import CAMS_SOURCE, CURRENT_MAX_AGE, store_city_readings
from app.models import AQIReading, City
from app.waqi_storage import safe_number

BASE_URL = "https://air-quality-api.open-meteo.com"
BATCH_SIZE = 25
logger = logging.getLogger(__name__)


def parse_estimate(payload: object, city: City, fetched_at: datetime) -> dict | None:
    if not isinstance(payload, dict) or not isinstance(payload.get("current"), dict):
        return None
    # Open-Meteo returns the selected grid cell, whose coordinates can differ
    # from the request. Reject out-of-order or otherwise mismatched responses.
    latitude = safe_number(payload.get("latitude"))
    longitude = safe_number(payload.get("longitude"))
    if latitude is None or longitude is None or (
        abs(latitude - city.latitude) > 0.6 or abs(longitude - city.longitude) > 0.6
    ):
        return None
    current = payload["current"]
    aqi = safe_number(current.get("us_aqi"))
    if aqi is None or payload.get("utc_offset_seconds") != 0:
        return None
    try:
        valid_at = datetime.fromisoformat(current["time"])
        valid_at = valid_at.replace(tzinfo=timezone.utc) if valid_at.tzinfo is None else valid_at
    except (KeyError, TypeError, ValueError):
        return None
    if not fetched_at - CURRENT_MAX_AGE <= valid_at <= fetched_at:
        return None
    return {
        "city_id": city.id, "source": CAMS_SOURCE, "recorded_at": valid_at,
        "fetched_at": fetched_at, "aqi": aqi,
    }


def ingest_estimates(*, transport: httpx.BaseTransport | None = None) -> int:
    """Return the number of cities without a usable value in this poll."""
    if getenv("AQMS_MODEL_ESTIMATES", "true").strip().lower() in {"0", "false", "no"}:
        return 0
    with SessionLocal() as db:
        cities = db.scalars(select(City).where(
            City.latitude.is_not(None), City.longitude.is_not(None),
            City.latitude.between(23, 38), City.longitude.between(60, 78),
        ).order_by(City.id)).all()
    if not cities:
        return 0

    records = []
    with httpx.Client(base_url=BASE_URL, timeout=10, transport=transport) as client:
        for start in range(0, len(cities), BATCH_SIZE):
            batch = cities[start:start + BATCH_SIZE]
            try:
                response = client.get("/v1/air-quality", params={
                    "latitude": ",".join(str(city.latitude) for city in batch),
                    "longitude": ",".join(str(city.longitude) for city in batch),
                    "current": "us_aqi", "domains": "cams_global", "timezone": "GMT",
                })
                if response.status_code == 429:
                    logger.warning("CAMS rate limit reached; ending this poll")
                    break
                response.raise_for_status()
                results = response.json()
            except (httpx.HTTPError, ValueError):
                logger.warning("CAMS model estimate batch could not be fetched")
                continue

            if isinstance(results, dict) and len(batch) == 1:
                results = [results]
            if not isinstance(results, list) or len(results) != len(batch):
                logger.warning("CAMS response does not match the requested batch")
                continue
            fetched_at = datetime.now(timezone.utc)
            for index, (city, result) in enumerate(zip(batch, results, strict=True)):
                if not isinstance(result, dict) or result.get("location_id", index) != index:
                    continue
                if (record := parse_estimate(result, city, fetched_at)) is not None:
                    records.append(record)
    store_city_readings(records)
    logger.info("Stored current CAMS estimates for %d of %d cities", len(records), len(cities))
    return len(cities) - len(records)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        failures = ingest_estimates()
    except SQLAlchemyError:
        logger.error("Could not store CAMS estimates")
        raise SystemExit(1) from None
    raise SystemExit(int(failures > 0))
