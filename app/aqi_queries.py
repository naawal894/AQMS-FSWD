
from sqlalchemy.orm import Session
from app.models import City, AQIReading


def reading_to_dict(reading):
    return {
        "aqi": reading.aqi,
        "recorded_at": reading.recorded_at.isoformat(),
        "source": reading.source
    }


# Get AQI history for one city
def get_city_history(db: Session, city_name, limit=100):
    if limit < 1 or limit > 1000:
        raise ValueError("Limit must be between 1 and 1000")

    city = db.query(City).filter(
        City.name.ilike(city_name)
    ).first()

    if city is None:
        raise ValueError("City not found")

    readings = db.query(AQIReading).filter(
        AQIReading.city_id == city.id
    ).order_by(
        AQIReading.recorded_at.desc()
    ).limit(limit).all()

    return {
        "city": city.name,
        "history": [
            reading_to_dict(r) for r in readings
        ]
    }


# Get map-ready latest AQI for all cities
def get_map_data(db: Session):
    cities = db.query(City).order_by(City.name).all()

    result = []

    for city in cities:
        latest = db.query(AQIReading).filter(
            AQIReading.city_id == city.id
        ).order_by(
            AQIReading.recorded_at.desc()
        ).first()

        result.append({
            "city": city.name,
            "latitude": city.latitude,
            "longitude": city.longitude,
            "latest_aqi": latest.aqi if latest else None,
            "recorded_at": (
                latest.recorded_at.isoformat()
                if latest else None
            )
        })

    return result


# Get historical data for comparing multiple cities
def compare_cities(db: Session, city_names, limit=100):
    if not city_names:
        raise ValueError("At least one city is required")

    if len(city_names) > 10:
        raise ValueError("Maximum 10 cities allowed")

    comparison = []

    for name in city_names:
        comparison.append(
            get_city_history(db, name, limit)
        )

    return {
        "cities_compared": len(comparison),
        "comparison": comparison
    }
