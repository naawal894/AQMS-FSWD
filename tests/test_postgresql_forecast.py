
from datetime import datetime, timedelta, timezone

from app.database import engine, SessionLocal
from app.models import City, AQIReading, Forecast
from app.forecast_storage import save_forecast


def test_postgresql_forecast_integration(isolated_test_city):


    with SessionLocal() as db:

        city = db.query(City).filter_by(
            name=isolated_test_city
        ).one()

        city_id = city.id

        # Create 140 continuous hourly readings
        start = datetime(
            2040, 1, 1, tzinfo=timezone.utc
        )

        for hour in range(140):
            db.add(AQIReading(
                city_id=city_id,
                recorded_at=start + timedelta(hours=hour),
                aqi=100 + (hour % 24),
                source="FORECAST_INTEGRATION_TEST"
            ))

        db.commit()

        # Test 24-hour forecasting
        result24, count24 = save_forecast(
            db, isolated_test_city, 24
        )

        assert count24 == 24
        assert len(result24["forecast"]) == 24

        # Test 48-hour forecasting
        result48, count48 = save_forecast(
            db, isolated_test_city, 48
        )

        assert count48 == 48
        assert len(result48["forecast"]) == 48

        # Verify saved PostgreSQL records
        forecasts = db.query(Forecast).filter_by(
            city_id=city_id,
            model_version="ridge-baseline-v1"
        )

        assert forecasts.count() == 48

        # Repeated forecasts should not create duplicates
        save_forecast(db, isolated_test_city, 48)

        assert forecasts.count() == 48

    # Verify persistence across sessions
    with SessionLocal() as db:

        saved = db.query(Forecast).filter_by(
            city_id=city_id,
            model_version="ridge-baseline-v1"
        ).all()

        assert len(saved) == 48
        assert all(f.predicted_aqi >= 0 for f in saved)

    print("POSTGRESQL FORECAST INTEGRATION PASSED")
