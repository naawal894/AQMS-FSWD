"""Ingest PAQI Hawanama's ground-monitor city averages."""

import logging
from datetime import datetime, timezone
from os import getenv

import httpx
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.aqi_provider_data import CURRENT_MAX_AGE, HAWANAMA_SOURCE, store_city_readings
from app.database import SessionLocal
from app.models import City, Province, Region
from app.waqi_storage import safe_number

BASE_URL = "https://hawanama-152782825429.asia-south1.run.app"
logger = logging.getLogger(__name__)
CITY_FEEDS = {
    ("Abbottabad", "Khyber Pakhtunkhwa"): ("abbottabad", "Khyber Pakhtunkhwa"),
    ("Attock", "Punjab"): ("attock-city", "Punjab"),
    ("Faisalabad", "Punjab"): ("faisalabad", "Punjab"),
    ("Islamabad", "Islamabad Capital Territory"): ("islamabad", "Islamabad"),
    ("Karachi", "Sindh"): ("karachi", "Sindh"),
    ("Lahore", "Punjab"): ("lahore", "Punjab"),
    ("Mansehra", "Khyber Pakhtunkhwa"): ("mansehra", "Khyber Pakhtunkhwa"),
    ("Rawalpindi", "Punjab"): ("rawalpindi", "Punjab"),
}


def parse_observation(city_id: int, item: dict, fetched_at: datetime) -> dict | None:
    aqi = safe_number(item.get("avg_aqi"))
    count = item.get("station_count")
    if aqi is None or type(count) is not int or count < 1:
        return None
    try:
        observed_at = datetime.fromisoformat(item["last_update"])
    except (KeyError, TypeError, ValueError):
        return None
    if observed_at.tzinfo is None or not fetched_at - CURRENT_MAX_AGE <= observed_at <= fetched_at:
        return None
    return {
        "city_id": city_id, "source": HAWANAMA_SOURCE, "aqi": aqi,
        "pm25": safe_number(item.get("avg_pm25")),  # Concentration in µg/m³
        "recorded_at": observed_at.astimezone(timezone.utc), "fetched_at": fetched_at,
    }


def ingest_hawanama(*, transport: httpx.BaseTransport | None = None) -> int:
    """Return the number of configured cities without a current observation."""
    if getenv("AQMS_HAWANAMA", "true").strip().lower() in {"0", "false", "no"}:
        return 0
    with SessionLocal() as db:
        cities = db.execute(select(City.id, City.name, Province.name).join(
            Region, City.region_id == Region.id
        ).join(Province, Region.province_id == Province.id)).all()
    targets = {CITY_FEEDS[name, province]: city_id for city_id, name, province in cities
               if (name, province) in CITY_FEEDS}
    if not targets:
        return 0
    try:
        with httpx.Client(base_url=BASE_URL, timeout=12, transport=transport) as client:
            response = client.get("/api/v1/cities")
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError):
        logger.warning("PAQI Hawanama city readings could not be fetched")
        return len(targets)
    items = payload.get("cities") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        logger.warning("PAQI Hawanama returned an invalid city list")
        return len(targets)

    fetched_at = datetime.now(timezone.utc)
    records = {}
    for item in items:
        if not isinstance(item, dict) or item.get("country") != "Pakistan":
            continue
        slug, state = item.get("slug"), item.get("state")
        if not isinstance(slug, str) or not isinstance(state, str):
            continue
        city_id = targets.get((slug, state))
        if city_id is None:
            continue
        record = parse_observation(city_id, item, fetched_at)
        if record and (city_id not in records or record["recorded_at"] > records[city_id]["recorded_at"]):
            records[city_id] = record
    store_city_readings(list(records.values()))
    logger.info("Stored current PAQI Hawanama observations for %d of %d cities", len(records), len(targets))
    return len(targets) - len(records)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        unavailable = ingest_hawanama()
    except SQLAlchemyError:
        logger.error("Could not store PAQI Hawanama observations")
        raise SystemExit(1) from None
    raise SystemExit(int(unavailable > 0))
