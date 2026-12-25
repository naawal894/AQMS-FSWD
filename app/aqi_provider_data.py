"""Shared storage for city-level AQI series without a single station identity."""

from datetime import timedelta

from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.database import SessionLocal
from app.models import AQIReading

CURRENT_MAX_AGE = timedelta(hours=3)
CAMS_SOURCE = "OPEN_METEO_CAMS"
HAWANAMA_SOURCE = "PAQI_HAWANAMA"


def store_city_readings(records: list[dict]) -> None:
    if not records:
        return
    with SessionLocal() as db:
        insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else postgres_insert
        statement = insert(AQIReading).values(records)
        db.execute(statement.on_conflict_do_update(
            index_elements=[AQIReading.city_id, AQIReading.recorded_at, AQIReading.source],
            index_where=AQIReading.station_id.is_(None),
            set_={"aqi": statement.excluded.aqi, "pm25": statement.excluded.pm25,
                  "fetched_at": statement.excluded.fetched_at},
            where=statement.excluded.fetched_at >= AQIReading.fetched_at,
        ))
        db.commit()
