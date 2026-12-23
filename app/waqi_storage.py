
from datetime import datetime, timezone
import math

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.models import City, AQIReading


def safe_number(value, required=False):
    try:
        if value is None or isinstance(value, bool):
            raise ValueError("Missing number")

        number = float(value)

        if not math.isfinite(number) or number < 0:
            raise ValueError("Invalid number")

        return number

    except (TypeError, ValueError):
        if required:
            raise ValueError("Invalid WAQI AQI value")
        return None


def save_waqi_payload(db: Session, city_name: str | int, payload, *, station_id: str | None = None):

    # Accept only a successful WAQI response
    if not isinstance(payload, dict):
        raise ValueError("Invalid WAQI response")

    if payload.get("status") != "ok":
        raise ValueError("WAQI request unsuccessful")

    data = payload.get("data")

    if not isinstance(data, dict):
        raise ValueError("WAQI data missing")

    # Validate AQI value
    aqi = safe_number(data.get("aqi"), required=True)

    # Read actual observation timestamp
    time_data = data.get("time") or {}

    if not isinstance(time_data, dict):
        raise ValueError("Invalid timestamp")

    iso_time = time_data.get("iso")

    if not isinstance(iso_time, str):
        raise ValueError("WAQI timestamp missing")

    try:
        recorded_at = datetime.fromisoformat(
            iso_time.replace("Z", "+00:00")
        )
    except ValueError:
        raise ValueError("Invalid WAQI timestamp")

    if recorded_at.tzinfo is None:
        raise ValueError(
            "WAQI timestamp must include timezone"
        )

    recorded_at = recorded_at.astimezone(
        timezone.utc
    )

    # Find city in database
    city = (
        db.get(City, city_name)
        if isinstance(city_name, int)
        else db.query(City).filter(City.name.ilike(city_name.strip())).first()
    )

    if city is None:
        raise ValueError("City not found")

    identity = db.query(AQIReading).filter_by(
        city_id=city.id,
        recorded_at=recorded_at,
        source="WAQI",
        station_id=station_id,
    )
    existing = identity.first()

    if existing:
        return {
            "status": "duplicate",
            "reading_id": existing.id
        }

    iaqi = data.get("iaqi") or {}

    if not isinstance(iaqi, dict):
        iaqi = {}

    def pollutant(name):
        item = iaqi.get(name)

        if not isinstance(item, dict):
            return None

        return safe_number(item.get("v"))

    # Save actual payload values only
    reading = AQIReading(
        city_id=city.id,
        recorded_at=recorded_at,
        fetched_at=datetime.now(timezone.utc) if station_id else None,
        station_id=station_id,
        dominant_pollutant=(
            data["dominentpol"] if isinstance(data.get("dominentpol"), str)
            and len(data["dominentpol"]) <= 32 else None
        ),
        aqi=aqi,
        pm25=pollutant("pm25"),
        pm10=pollutant("pm10"),
        no2=pollutant("no2"),
        co=pollutant("co"),
        source="WAQI"
    )

    try:
        db.add(reading)
        db.commit()
        db.refresh(reading)
    except IntegrityError:
        db.rollback()
        existing = identity.first()
        if existing is None:
            raise
        return {"status": "duplicate", "reading_id": existing.id}
    except Exception:
        db.rollback()
        raise

    return {
        "status": "saved",
        "reading_id": reading.id,
        "city": city.name,
        "aqi": reading.aqi,
        "recorded_at": recorded_at.isoformat(),
        "source": "WAQI"
    }
