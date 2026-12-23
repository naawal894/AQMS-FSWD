
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import City, AQIReading


def get_cached_aqi(
    db: Session,
    city_name: str,
    stale_after_hours: float = 3
):
    if stale_after_hours <= 0:
        raise ValueError(
            "Stale threshold must be positive"
        )

    city = db.query(City).filter(
        City.name.ilike(city_name.strip())
    ).first()

    if city is None:
        raise ValueError("City not found")

    now = datetime.now(timezone.utc)

    # Use only saved WAQI observations.
    # Do not label third-party or test data as WAQI.
    query = db.query(AQIReading).filter(
        AQIReading.city_id == city.id,
        AQIReading.source == "WAQI",
        AQIReading.recorded_at <= now,
    )
    if city.waqi_station_id is not None:
        query = query.filter(AQIReading.station_id == city.waqi_station_id)
    reading = query.order_by(AQIReading.recorded_at.desc(), AQIReading.id.desc()).first()

    if reading is None:
        return {
            "city": city.name,
            "status": "unavailable",
            "aqi": None,
            "recorded_at": None,
            "is_cached": False,
            "is_stale": None,
            "message": "No saved WAQI data available"
        }

    recorded_at = reading.recorded_at

    if recorded_at.tzinfo is None:
        recorded_at = recorded_at.replace(
            tzinfo=timezone.utc
        )

    age_hours = max(
        0,
        (now - recorded_at).total_seconds() / 3600
    )

    return {
        "city": city.name,
        "status": "cached",
        "aqi": reading.aqi,
        "recorded_at": recorded_at.isoformat(),
        "source": reading.source,
        "pm25": reading.pm25,
        "pm10": reading.pm10,
        "is_cached": True,
        "is_stale": age_hours > stale_after_hours,
        "age_hours": round(age_hours, 2),
        "message": (
            "Live WAQI data unavailable. "
            "Showing last saved observation."
        )
    }
