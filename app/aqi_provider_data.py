"""Shared storage for city-level AQI series without a single station identity."""

from datetime import datetime, timedelta, timezone

from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.database import SessionLocal
from app.models import AQIReading

CURRENT_MAX_AGE = timedelta(hours=3)
CAMS_SOURCE = "OPEN_METEO_CAMS"
HAWANAMA_SOURCE = "PAQI_HAWANAMA"
FORECAST_HISTORY_HOURS = 96 + 3 * 48  # Initial training window and three evaluation holdouts.


def hourly_tail(timestamps):
    """Return consecutive UTC hours ending at the most recent available bucket."""
    hours = {
        (t.astimezone(timezone.utc) if t.tzinfo else t.replace(tzinfo=timezone.utc))
        .replace(minute=0, second=0, microsecond=0)
        for t in timestamps
    }
    if not hours:
        return []
    tail = [max(hours)]
    while tail[-1] - timedelta(hours=1) in hours:
        tail.append(tail[-1] - timedelta(hours=1))
    return tail[::-1]


def store_city_readings(records: list[dict]) -> None:
    if not records:
        return
    deduped: dict[tuple[int, object, str], dict] = {}
    for record in records:
        key = (record["city_id"], record["recorded_at"], record["source"])
        existing = deduped.get(key)
        if existing is None or record["fetched_at"] >= existing["fetched_at"]:
            deduped[key] = record
    rows = list(deduped.values())
    with SessionLocal() as db:
        insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else postgres_insert
        for start in range(0, len(rows), 500):
            chunk = rows[start:start + 500]
            statement = insert(AQIReading).values(chunk)
            db.execute(statement.on_conflict_do_update(
                index_elements=[AQIReading.city_id, AQIReading.recorded_at, AQIReading.source],
                index_where=AQIReading.station_id.is_(None),
                set_={"aqi": statement.excluded.aqi, "pm25": statement.excluded.pm25,
                      "fetched_at": statement.excluded.fetched_at},
                where=statement.excluded.fetched_at >= AQIReading.fetched_at,
            ))
        db.commit()
