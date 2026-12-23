
from datetime import datetime, timezone
from sqlalchemy.orm import Session

from app.models import AQIReading
from app.cache_fallback import get_cached_aqi
from app.waqi_storage import save_waqi_payload


def handle_waqi_response(
    db: Session,
    city_name: str,
    payload=None,
    request_failed=False
):

    # If WAQI request failed, use saved data
    if request_failed or payload is None:
        return get_cached_aqi(db, city_name)

    # Try saving the actual WAQI response
    try:
        result = save_waqi_payload(
            db, city_name, payload
        )

    except ValueError as error:
        if str(error) == "City not found":
            raise

        return get_cached_aqi(db, city_name)

    # Same observation already exists
    if result["status"] == "duplicate":
        return get_cached_aqi(db, city_name)

    # Read newly saved observation
    reading = db.get(
        AQIReading, result["reading_id"]
    )

    recorded_at = reading.recorded_at

    if recorded_at.tzinfo is None:
        recorded_at = recorded_at.replace(
            tzinfo=timezone.utc
        )

    age_hours = max(
        0,
        (
            datetime.now(timezone.utc) -
            recorded_at
        ).total_seconds() / 3600
    )

    return {
        "city": result["city"],
        "status": "saved",
        "aqi": reading.aqi,
        "recorded_at": recorded_at.isoformat(),
        "source": reading.source,
        "pm25": reading.pm25,
        "pm10": reading.pm10,
        "is_cached": False,
        "is_stale": age_hours > 3,
        "age_hours": round(age_hours, 2),
        "message": "WAQI observation saved"
    }
